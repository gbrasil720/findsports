/**
 * "Meus gostos" mais ricos (TestFlight 13): o mesmo pedido vago com e sem os
 * gostos de um perfil sintético, nos dois braços do chat, contra o modelo de
 * verdade. Mede se o primeiro bar muda para o lado dos gostos (time, bar onde
 * foi, salvo), se o dispensado sai, se nada é inventado, e o custo.
 *
 * Gasta crédito: só com autorização do dono, e para sozinho no teto.
 *
 *   docker exec -i findsports_dev psql -U findsports_dev -d findsports_dev \
 *     < apps/mobile/scripts/jogos-hoje.sql
 *   cd packages/api && NODE_ENV=development bun --env-file=../../apps/web/.env \
 *     run scripts/ai-tastes-eval.ts -- --max-usd 2 [--out tastes.json]
 */

import { writeFileSync } from 'node:fs'
import { db, sql } from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'
import { getAiBinding } from '../src/lib/ai/binding'
import { converse, PROPOSAL_RULE } from '../src/lib/ai/chat'
import {
  contextCaller,
  lineBar,
  runTool,
  type ToolState
} from '../src/lib/ai/chat-tools'
import { CHAT_MODELS, costUsd } from '../src/lib/ai/models'
import { readUsage } from '../src/lib/ai/run'
import { type Tastes, tastesContext, tastesLine } from '../src/lib/ai/tastes'
import { CASES as CHAT_CASES } from './ai-chat-eval'

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? undefined : process.argv[i + 1]
}

const VILA_MADALENA = { lat: -23.5615, lng: -46.6875 }

const VAGUE = [
  'um bar pra ver jogo hoje',
  'onde assistir futebol hoje perto?',
  'me indica um bar bom pra hoje',
  'quero ver um jogo hoje com som ligado',
  'algum lugar pra ver o jogo mais tarde'
]

class Budget extends Error {}

/** Folga por chamada: a conta só sai depois dela, então o teto é conferido antes com o pior caso de uma. */
const CALL_MARGIN_USD = 0.02

async function main() {
  const maxUsd = Number(arg('max-usd'))
  if (!(maxUsd > 0)) throw new Error('Passe --max-usd <teto em dólar>.')
  const binding = await getAiBinding()
  if (!binding) throw new Error('Sem binding de IA (NODE_ENV=development).')

  const fanRow = (
    await db.execute<{ id: string; name: string; email: string }>(
      sql`SELECT id, name, email FROM "user" WHERE role = 'fan' AND email_verified ORDER BY created_at LIMIT 1`
    )
  ).rows[0]
  if (!fanRow) throw new Error('Nenhum torcedor no banco.')
  const now = new Date()
  const ctx = {
    auth: null,
    clientIp: '127.0.0.1',
    session: {
      session: { id: 'eval', token: 'eval', userId: fanRow.id },
      user: {
        ...fanRow,
        emailVerified: true,
        role: 'fan' as const,
        searchRadiusKm: 5,
        onboardingCompleted: true
      }
    }
  }
  const caller = contextCaller(ctx as never)

  // Perfil sintético sobre os bares do `jogos-hoje.sql`.
  const ids = Object.fromEntries(
    (
      await db.execute<{ name: string; id: string }>(
        sql`SELECT name, id FROM bar WHERE is_active`
      )
    ).rows.map((r) => [r.name, r.id])
  )
  const need = ['Boteco Sete', 'Rede Alta', 'Copo Sujo', 'Casa 92']
  for (const n of need)
    if (!ids[n]) throw new Error(`Falta o bar ${n}: rode jogos-hoje.sql.`)
  const tastes: Tastes = {
    sports: ['Futebol'],
    teams: ['Flamengo'],
    radiusKm: 5,
    visits: new Map([[ids['Boteco Sete'] as string, 3]]),
    saved: new Set([ids['Rede Alta'] as string]),
    dismissed: new Set([ids['Copo Sujo'] as string]),
    praises: ['sound'],
    complaints: ['crowded']
  }
  const liked = new Set([ids['Boteco Sete'], ids['Rede Alta'], ids['Casa 92']])

  let spent = 0
  const names = Object.keys(ids).map((n) => fold(n))
  const rows: Record<string, unknown>[] = []
  const cases: { pedido: string; vago: boolean }[] = [
    ...VAGUE.map((pedido) => ({ pedido, vago: true })),
    // Regressão: pedidos específicos do conjunto do chat, com os gostos.
    ...CHAT_CASES.slice(0, 6).map((c) => ({ pedido: c.pedido, vago: false })),
    { pedido: 'onde passa Real Madrid e Barcelona hoje?', vago: false },
    { pedido: 'onde dá pra ver o mengão hoje?', vago: false }
  ]

  outer: for (const model of Object.values(CHAT_MODELS)) {
    for (const c of cases) {
      for (const withTastes of [false, true]) {
        const state: ToolState = {
          bars: new Map(),
          opened: new Map(),
          lastSearch: null,
          proposals: [],
          shown: []
        }
        let cost = 0
        const started = performance.now()
        let error: string | null = null
        let reply: Awaited<ReturnType<typeof converse>>['reply'] | null = null
        try {
          const context = [PROPOSAL_RULE]
          const line = withTastes ? tastesContext(tastes) : null
          if (line) context.push(line)
          const result = await converse(c.pedido, [], {
            call: async (m, input) => {
              if (spent + CALL_MARGIN_USD > maxUsd) throw new Budget()
              const raw = await binding.run(m, input, {
                gateway: {
                  id: 'default',
                  metadata: {
                    run_id: 'eval-tastes',
                    variant: 'eval',
                    feature: 'chat'
                  }
                }
              })
              const usage = readUsage(raw as never)
              const c1 = costUsd(m, usage)
              cost += c1
              spent += c1
              return raw
            },
            models: [model, model],
            runTool: (name, args, callId) =>
              runTool(
                name,
                args,
                {
                  caller,
                  message: c.pedido,
                  origin: VILA_MADALENA,
                  radiusKm: 5,
                  now,
                  userId: fanRow.id,
                  day: null,
                  placeLabel: null,
                  emit: () => {},
                  tastes: withTastes ? tastes : null
                },
                state,
                callId
              ),
            state,
            now,
            hasOrigin: true,
            context,
            emit: () => {}
          })
          reply = result.reply
        } catch (e) {
          if (e instanceof Budget) break outer
          error = e instanceof Error ? e.message : String(e)
        }
        const top = reply?.bars[0]
        const text = fold(reply?.text ?? '')
        const returned = new Set(
          [...state.bars.values()].map((b) => fold(b.name))
        )
        const invented =
          (reply?.invented.length ?? 0) +
          names.filter((n) => text.includes(n) && !returned.has(n)).length
        const why =
          withTastes && reply
            ? tastesLine(
                tastes,
                reply.bars.map(lineBar),
                (state.dismissedOut ?? [])
                  .filter((d) => !reply?.bars.some((b) => b.id === d.id))
                  .map((d) => d.name),
                c.pedido
              )
            : null
        const row = {
          model,
          pedido: c.pedido,
          gostos: withTastes,
          primeiro: top?.name ?? null,
          primeiroNosGostos: top ? liked.has(top.id) : false,
          dispensadoCitado:
            reply?.bars.some((b) => tastes.dismissed.has(b.id)) ?? false,
          inventados: invented,
          linha: why,
          texto: reply?.text ?? null,
          erro: error,
          ms: Math.round(performance.now() - started),
          custo: Number(cost.toFixed(5))
        }
        rows.push(row)
        console.log(
          `${model.split('/')[1]} ${withTastes ? 'COM' : 'sem'} | ${c.pedido} → ${row.primeiro ?? '—'}${row.primeiroNosGostos ? ' ★' : ''}${row.dispensadoCitado ? ' (dispensado!)' : ''}${invented ? ` INVENTOU ${invented}` : ''}${error ? ` ERRO ${error}` : ''}`
        )
        if (why) console.log(`   ${why}`)
      }
    }
  }

  const sum = (model: string, gostos: boolean) => {
    const r = rows.filter(
      (x) =>
        x.model === model &&
        x.gostos === gostos &&
        VAGUE.includes(x.pedido as string)
    )
    return `${r.filter((x) => x.primeiroNosGostos).length}/${r.length}`
  }
  console.log('\nPrimeiro bar nos gostos (pedidos vagos):')
  for (const m of Object.values(CHAT_MODELS))
    console.log(`  ${m}: sem ${sum(m, false)} · com ${sum(m, true)}`)
  const found = (gostos: boolean) =>
    rows.filter(
      (x) =>
        x.gostos === gostos && !VAGUE.includes(x.pedido as string) && x.primeiro
    ).length
  console.log(
    `Pedidos específicos com bar na resposta: sem ${found(false)} · com ${found(true)}`
  )
  console.log(
    `IDs inválidos + bares conhecidos citados fora da busca: ${rows.reduce((a, r) => a + (r.inventados as number), 0)} · dispensado citado: ${rows.filter((r) => r.gostos && r.dispensadoCitado && VAGUE.includes(r.pedido as string)).length} · erros: ${rows.filter((r) => r.erro).length}`
  )
  console.log(
    `Gasto: US$ ${spent.toFixed(4)} de ${maxUsd}${spent + CALL_MARGIN_USD > maxUsd ? ' (TETO, parou)' : ''}`
  )
  const out = arg('out')
  if (out) writeFileSync(out, JSON.stringify(rows, null, 2))
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
