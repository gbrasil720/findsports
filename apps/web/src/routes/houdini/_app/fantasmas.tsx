import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay
} from '@findsports_oficial/db/event-window'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'

import { useEnterOwner } from '@/components/houdini/bar-tricks'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { holdOnServer } from '@/lib/houdini-loader'
import { toWhatsAppNumber } from '@/lib/whatsapp-link'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/fantasmas')({
  head: () => ({ meta: [{ title: 'Fantasmas · Houdini' }] }),
  validateSearch: (search: Record<string, unknown>): { bar?: string } =>
    typeof search.bar === 'string' ? { bar: search.bar } : {},
  loader: ({ context }) =>
    holdOnServer(
      context.queryClient.prefetchQuery(
        context.trpc.houdini.fantasmas.queryOptions()
      )
    ),
  component: FantasmasPage
})

type Ghost = inferRouterOutputs<AppRouter>['houdini']['fantasmas'][number]
type Ficha = inferRouterOutputs<AppRouter>['houdini']['fantasma']

const DAY = 86_400_000

/** Dias de calendário em Brasília entre o jogo e hoje. */
function daysAgo(date: string) {
  return Math.round(
    (Date.parse(brasiliaDay(Date.now())) - Date.parse(brasiliaDay(date))) / DAY
  )
}

function shortAgo(date: string | null) {
  if (!date) return ''
  const n = daysAgo(date)
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `${n} d`
}

function longAgo(date: string) {
  const n = daysAgo(date)
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const pct = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '—'

const gameDay = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
  timeZone: BRASILIA_TIME_ZONE
})

/** "6 jogos em que foi e não registrou · 2 jogos sem validar". */
function reasons(g: Ghost) {
  const parts: string[] = []
  if (g.unregisteredGames) {
    parts.push(
      plural(
        g.unregisteredGames,
        'jogo em que foi e não registrou',
        'jogos em que foi e não registrou'
      )
    )
  }
  if (g.silentGames === 1 && !g.unregisteredGames) {
    parts.push(`1 jogo com ${g.silentCodes} códigos e nenhum validado`)
  } else if (g.silentGames) {
    parts.push(plural(g.silentGames, 'jogo sem validar', 'jogos sem validar'))
  }
  return parts.join(' · ')
}

// As quatro leituras do cruzamento (WEB-128). Só a do bar que não registra
// pinta de vermelho: é o sinal.
const READINGS = [
  {
    key: 'unregistered',
    label: 'Bar não registra',
    detail: 'torcedor foi, bar não'
  },
  {
    key: 'bothRegistered',
    label: 'Presença confiável',
    detail: 'os dois confirmam'
  },
  { key: 'noShow', label: 'No-show', detail: 'nenhum dos dois' },
  {
    key: 'burned',
    label: 'Código queimado',
    detail: 'bar validou, torcedor não foi'
  }
] as const

/**
 * Bares que emitem o código e não registram no balcão: os dois alertas de
 * antes numa lista só, e a ficha ao lado (ou por cima, no celular) com os
 * números para comparar e o que fazer.
 */
function FantasmasPage() {
  const trpc = useTRPC()
  const { bar: picked } = Route.useSearch()
  const list = useQuery({
    ...trpc.houdini.fantasmas.queryOptions(),
    staleTime: 30_000
  })
  const selected = picked ?? list.data?.[0]?.barId

  return (
    <div className="hd-page hd-gh" data-open={picked ? 'true' : 'false'}>
      <div className="hd-gh-head">
        <PageHead
          title="Fantasmas"
          summary="Bares Elite que emitem o código e não registram no balcão. Só entram jogos com o prazo de validação encerrado."
        />
      </div>

      {list.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            Não foi possível ler os Fantasmas.
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void list.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !list.data ? (
        <div className="hd-gh-cols">
          <div className="hd-skeleton" style={{ height: 200 }} />
          <div className="hd-skeleton hd-gh-ficha" style={{ height: 420 }} />
        </div>
      ) : list.data.length === 0 && !picked ? (
        <p className="hd-empty is-dashed">
          Nenhum fantasma por aqui. Os bares estão registrando os códigos.
        </p>
      ) : (
        <div className="hd-gh-cols">
          <div className="hd-gh-list">
            {list.data.length ? (
              <ul className="hd-list">
                {list.data.map((g) => (
                  <li
                    key={g.barId}
                    aria-current={g.barId === selected ? 'true' : undefined}
                  >
                    <Link
                      to="/houdini/fantasmas"
                      search={{ bar: g.barId }}
                      replace
                      className="hd-gh-row"
                    >
                      <span className="top">
                        <span className="name">
                          <b>{g.barName}</b>
                          {g.neighborhood ? (
                            <span className="place">
                              <span className="sep"> · </span>
                              {g.neighborhood}
                            </span>
                          ) : null}
                        </span>
                        <span className="ago">{shortAgo(g.lastSignalAt)}</span>
                      </span>
                      <span className="why">{reasons(g)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="hd-small hd-gh-rule">
              Entra com vários jogos em que o torcedor disse que foi e o bar não
              registrou, ou com um jogo de vários códigos e nenhum validado. O
              cruzamento aponta padrão, não prova.
            </p>
          </div>
          {selected ? (
            <FichaFantasma
              key={selected}
              barId={selected}
              ghost={list.data.find((g) => g.barId === selected)}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}

function FichaFantasma({
  barId,
  ghost
}: {
  barId: string
  ghost: Ghost | undefined
}) {
  const trpc = useTRPC()
  const ficha = useQuery({
    ...trpc.houdini.fantasma.queryOptions({ barId }),
    staleTime: 30_000
  })

  return (
    <section className="hd-gh-ficha" aria-label="Ficha do bar">
      <Link to="/houdini/fantasmas" className="hd-gh-back">
        <Icon name="prev" size={18} />
        Fantasmas
      </Link>
      {ficha.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            Não foi possível ler a ficha deste bar.
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void ficha.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !ficha.data ? (
        <>
          <div className="hd-skeleton" style={{ height: 48 }} />
          <div className="hd-skeleton" style={{ height: 84 }} />
          <div className="hd-skeleton" style={{ height: 220 }} />
        </>
      ) : (
        <FichaBody data={ficha.data} ghost={ghost} />
      )}
    </section>
  )
}

function FichaBody({ data, ghost }: { data: Ficha; ghost: Ghost | undefined }) {
  const { bar, codes, elite, readings, silentGames } = data
  const answers = READINGS.reduce((n, r) => n + readings[r.key], 0)
  const { entering, enter } = useEnterOwner({ ownerId: bar.ownerId ?? '' })
  const wa =
    bar.phone && bar.phoneAcceptsWhatsapp ? toWhatsAppNumber(bar.phone) : null
  const sub = [
    bar.currentPlan ? PLAN_NAMES[bar.currentPlan] : 'sem plano',
    `${bar.neighborhood}, ${bar.city}`,
    ghost?.lastSignalAt ? `último sinal ${longAgo(ghost.lastSignalAt)}` : null
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <header className="hd-gh-fhd">
        <div>
          <h2>{bar.name}</h2>
          <p>{sub}</p>
        </div>
        <Link
          to="/houdini/bares/$barId"
          params={{ barId: bar.id }}
          className="hd-link-quiet"
        >
          Abrir ficha do bar
        </Link>
      </header>

      <dl className="hd-stats hd-gh-stats">
        <div className="hd-stat">
          <dt className="lbl">Códigos em {data.days} dias</dt>
          <dd className="num">{codes.codes}</dd>
        </div>
        <div className="hd-stat">
          <dt className="lbl">Validados</dt>
          <dd className="num">
            <span className="n">{codes.validated} </span>
            <span className="pct">{pct(codes.validated, codes.codes)}</span>
          </dd>
        </div>
        <div className="hd-stat">
          <dt className="lbl">Média dos Elite</dt>
          <dd className="num">{pct(elite.validated, elite.codes)}</dd>
        </div>
      </dl>

      <section className="hd-gh-sec" aria-labelledby="gh-readings">
        <h3 id="gh-readings">
          O que os torcedores responderam
          <span className="wide"> depois do jogo</span>
        </h3>
        <p className="hd-small">
          {answers
            ? `${plural(answers, 'resposta', 'respostas')} sobre códigos deste bar, desde o primeiro jogo`
            : 'Nenhuma resposta sobre códigos deste bar ainda.'}
        </p>
        {answers ? (
          <ul
            className="hd-gh-bars"
            role="img"
            aria-label={READINGS.map(
              (r) => `${r.label}: ${readings[r.key]}`
            ).join(', ')}
          >
            {READINGS.map((r) => (
              <li
                key={r.key}
                data-signal={r.key === 'unregistered' || undefined}
              >
                <span className="lbl">
                  <b>{r.label}</b>
                  <span className="detail">{r.detail}</span>
                </span>
                <span className="track" aria-hidden="true">
                  <span
                    style={{ width: `${(readings[r.key] / answers) * 100}%` }}
                  />
                </span>
                <span className="n">{readings[r.key]}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="hd-gh-sec" aria-labelledby="gh-silent">
        <h3 id="gh-silent">Jogos com códigos e nenhum validado</h3>
        {silentGames.length ? (
          <table className="hd-gh-games">
            <thead>
              <tr>
                <th scope="col">Jogo</th>
                <th scope="col">Dia</th>
                <th scope="col">Nenhum validado</th>
              </tr>
            </thead>
            <tbody>
              {silentGames.map((g) => (
                <tr key={g.eventId}>
                  <td>
                    {g.game}
                    <span className="day-inline">
                      {' · '}
                      {gameDay.format(new Date(g.startsAt)).replace('.', '')}
                    </span>
                  </td>
                  <td className="day">
                    {gameDay.format(new Date(g.startsAt)).replace('.', '')}
                  </td>
                  <td className="hd-mono">{g.codes} códigos</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hd-small" style={{ margin: 0 }}>
            Nenhum jogo assim. Em todo jogo com vários códigos o bar validou
            algum.
          </p>
        )}
      </section>

      <div className="hd-gh-act">
        <p className="hd-small">
          O cruzamento aponta padrão, não prova. Antes de qualquer coisa, vale
          ver o painel como o dono vê.
        </p>
        <div className="btns">
          {bar.ownerId ? (
            <button
              type="button"
              className="hd-btn hd-btn-primary is-lg"
              disabled={entering}
              onClick={enter}
            >
              {entering ? 'Entrando…' : 'Entrar na pele'}
            </button>
          ) : null}
          {wa ? (
            <a
              className="hd-btn is-lg"
              href={`https://wa.me/${wa}`}
              target="_blank"
              rel="noreferrer"
            >
              <span className="wide">Chamar no WhatsApp</span>
              <span className="narrow">WhatsApp</span>
            </a>
          ) : null}
        </div>
      </div>
    </>
  )
}
