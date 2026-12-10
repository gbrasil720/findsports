import { runInBackground } from '@findsports_oficial/auth/background'
import { and, db, eq, isNotNull, isNull, or } from '@findsports_oficial/db'
import { eventNotEndedSql } from '@findsports_oficial/db/event-window-sql'
import { gameTitle, matchSides } from '@findsports_oficial/db/game-title'
import {
  aiAction,
  aiProposal,
  aiRun,
  aiTranscript
} from '@findsports_oficial/db/schema/ai'
import { bar } from '@findsports_oficial/db/schema/platform'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { Context } from '../context'
import { fanProcedure, router } from '../index'
import {
  converse,
  MAX_HISTORY,
  MAX_MESSAGE_CHARS,
  PROPOSAL_RULE
} from '../lib/ai/chat'
import {
  contextCaller,
  dateOf,
  hour,
  lineBar,
  type PendingProposal,
  PROPOSAL_NAMES,
  runTool,
  type ToolState
} from '../lib/ai/chat-tools'
import {
  type ChatEvent,
  type ConfirmFailure,
  type Emit,
  eventQueue,
  type Proposal
} from '../lib/ai/events'
import { assignVariant, chatAllowance } from '../lib/ai/limits'
import { CHAT_MODELS, type ChatVariant } from '../lib/ai/models'
import {
  applyOverride,
  OVERRIDE_VARIANTS,
  readOverride
} from '../lib/ai/overrides'
import {
  AiBlockedError,
  type AiCall,
  AiStoppedError,
  aiGate,
  runAi,
  stopRun,
  wasStopped
} from '../lib/ai/run'
import {
  readTasteHistory,
  type Tastes,
  tastesContext,
  tastesLine
} from '../lib/ai/tastes'
import {
  recordsTranscript,
  saveTranscript,
  type ToolTrace
} from '../lib/ai/transcript'
import { getAppConfig } from '../lib/app-config'
import { setAttendance } from '../lib/attendance'
import { createFriendCall } from '../lib/friend-calls'
import { byMatchOrder } from '../lib/game-participants'
import { recommendationsRouter } from './recommendations'

/*
 * Busca com IA do app (tela 2h, WEB-400), só para torcedor. A busca normal
 * nunca depende daqui: chat indisponível ou no limite, o Explorar e a busca
 * seguem como sempre.
 */

/** Nome do teste A/B do chat: entra no hash do sorteio. */
export const CHAT_EXPERIMENT = 'chat-2026-10'

/** O braço sorteado primeiro e o outro como reserva. */
function chatModels(variant: ChatVariant): [string, string] {
  const other: ChatVariant = variant === 'a' ? 'b' : 'a'
  return [CHAT_MODELS[variant], CHAT_MODELS[other]]
}

const turn = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(2000)
})

type Limit = { kind: 'limit'; scope: 'day' | 'month'; resumesAt: string }
type Unavailable = { kind: 'unavailable' }

async function readGate(userId: string, now: Date) {
  // Exceção do Houdini: IA desligada para a pessoa no chat, "indisponível".
  // Os dois juntos: a tela do Jules espera esta leitura para abrir.
  const [override, gate] = await Promise.all([
    readOverride(userId, 'chat', now),
    aiGate(userId, now)
  ])
  if (override?.rule === 'off')
    return { blocked: { kind: 'unavailable' } satisfies Unavailable }
  if (!gate.ok) {
    // Trava da própria pessoa: a tela diz quando volta. O resto (chave
    // desligada, sem Gateway, teto do mês de todo mundo) é "indisponível".
    if (gate.usage && gate.reason !== 'budget') {
      const allowance = chatAllowance(gate.usage, now, gate.limits)
      if (!allowance.ok)
        return {
          blocked: {
            kind: 'limit',
            scope: allowance.scope,
            resumesAt: allowance.resumesAt.toISOString()
          } satisfies Limit
        }
    }
    return { blocked: { kind: 'unavailable' } satisfies Unavailable }
  }
  const allowance = chatAllowance(gate.usage, now, gate.limits)
  if (!allowance.ok)
    return {
      blocked: {
        kind: 'limit',
        scope: allowance.scope,
        resumesAt: allowance.resumesAt.toISOString()
      } satisfies Limit
    }
  return { blocked: null, gate, allowance, override }
}

const originInput = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180)
  })
  .nullable()
  .default(null)

const converseInput = z.object({
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  history: z
    .array(turn)
    .max(MAX_HISTORY * 2)
    .default([]),
  origin: originInput,
  placeLabel: z.string().trim().max(80).nullable().default(null),
  radiusKm: z.number().int().min(1).max(50).optional(),
  day: z.enum(['today', 'tomorrow']).nullable().default(null),
  useTastes: z.boolean().default(false),
  redo: z.boolean().optional()
})

type FanContext = Context & {
  session: NonNullable<Context['session']>
}

/**
 * "Meus gostos": esportes, times e raio do perfil, e o que a pessoa já fez
 * na Onside (`lib/ai/tastes.ts`), como dado para o modelo.
 */
async function readTastes(ctx: FanContext, now: Date): Promise<Tastes> {
  const caller = contextCaller(ctx)
  const [sports, teams, history] = await Promise.all([
    caller.getMyPreferences(),
    caller.getMyTeams(),
    readTasteHistory(ctx.session.user.id, now)
  ])
  return {
    sports: sports.map((s) => s.sport.name),
    teams: teams.map((t) => t.name),
    radiusKm: ctx.session.user.searchRadiusKm ?? null,
    ...history
  }
}

const GOING_LABEL = 'Marcar “Vou assistir aqui”'

/** A proposta como o app a recebe (24d). */
export function toProposal(id: string, p: PendingProposal): Proposal {
  return {
    id,
    bar: p.bar,
    game: p.game,
    actions: [
      ...(p.offersGoing
        ? [
            {
              kind: 'going' as const,
              label: p.issuesCode
                ? `${GOING_LABEL} e gerar seu código`
                : GOING_LABEL,
              on: true
            }
          ]
        : []),
      ...(p.friend
        ? [
            {
              kind: 'call' as const,
              friendId: p.friend.id,
              label: `Chamar ${p.friend.name}`,
              on: true
            }
          ]
        : []),
      // Aparece em Avisos 3 h antes; com push (WEB-416) avisa nessa hora.
      {
        kind: 'remind' as const,
        label: 'Me lembrar 3 h antes',
        on: p.remind
      }
    ]
  }
}

/** O "Me lembrar 3 h antes" da proposta (24d). */
const AI_REMIND_BEFORE_MINUTES = 180
/**
 * Uma mensagem do chat contada em eventos (R24): cada passo sai quando
 * acontece. As propostas viram `ai_proposal` depois de a linha do `ai_run`
 * existir, e só então saem para a tela: o "Confirmar" sempre acha a proposta.
 */
async function talk(
  ctx: FanContext,
  input: z.infer<typeof converseInput>,
  send: Emit
) {
  // Conta de teste: a conversa inteira fica em `ai_transcript` (30 dias),
  // para conferir comportamento e aparência. As outras seguem sem texto.
  const recording = await recordsTranscript(ctx.session.user)
  const events: ChatEvent[] = []
  const tools: ToolTrace[] = []
  const emit: Emit = recording
    ? (event) => {
        events.push(event)
        send(event)
      }
    : send
  let failure: string | null = null
  try {
    await talkTurn(ctx, input, emit, (trace) => {
      if (recording) tools.push(trace)
    })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
    throw error
  } finally {
    const run = events.find((e) => e.type === 'run')
    if (recording && run?.type === 'run')
      await saveTranscript({
        runId: run.runId,
        userId: ctx.session.user.id,
        request: failure ? { ...input, failure } : input,
        events,
        tools
      })
  }
}

async function talkTurn(
  ctx: FanContext,
  input: z.infer<typeof converseInput>,
  emit: Emit,
  trace: (t: ToolTrace) => void
) {
  const started = performance.now()
  const now = new Date()
  const userId = ctx.session.user.id
  const emitBlocked = (blocked: Limit | Unavailable) =>
    emit(
      blocked.kind === 'limit'
        ? {
            type: 'blocked',
            reason: 'limit',
            scope: blocked.scope,
            resumesAt: blocked.resumesAt
          }
        : { type: 'blocked', reason: 'unavailable' }
    )
  const result = await readGate(userId, now)
  if (result.blocked) {
    emitBlocked(result.blocked)
    return
  }

  const weights = await getAppConfig('ai.variant_weights')
  // Braço fixo pelo Houdini ganha do sorteio (o `off` já saiu no `readGate`).
  const variant =
    applyOverride(
      result.override,
      assignVariant(userId, CHAT_EXPERIMENT, weights.chat),
      OVERRIDE_VARIANTS.chat
    ) ?? 'a'
  const models = chatModels(variant)
  const tastes = input.useTastes ? await readTastes(ctx, now) : null
  const radiusKm = input.radiusKm ?? tastes?.radiusKm ?? 3
  const state: ToolState = {
    bars: new Map(),
    opened: new Map(),
    lastSearch: null,
    proposals: [],
    shown: []
  }
  const toolCtx = {
    caller: contextCaller(ctx),
    message: input.message,
    asked: [
      ...input.history.filter((t) => t.role === 'user').map((t) => t.content),
      input.message
    ].join('\n'),
    origin: input.origin,
    radiusKm,
    now,
    userId,
    day: input.day,
    placeLabel: input.placeLabel,
    emit,
    tastes
  }
  const context = [
    PROPOSAL_RULE,
    ...(input.placeLabel
      ? [
          // Texto do app dentro das aspas do prompt: sem as próprias aspas.
          `A busca parte de «${input.placeLabel.replace(/[«»]/g, '')}», raio de ${radiusKm} km.`
        ]
      : []),
    ...(input.day
      ? [
          `O torcedor escolheu o dia ${input.day === 'today' ? 'hoje' : 'amanhã'} (${dateOf(input.day, now)}): use essa data na busca, a menos que ele peça outro dia.`
        ]
      : []),
    ...(tastes ? [tastesContext(tastes)].filter((l) => l !== null) : [])
  ]

  const outcome = await runAi(
    { userId, feature: 'chat', variant, assignedModel: models[0] },
    result.gate.deps,
    async (call, runId) => {
      emit({ type: 'run', runId })
      // Parar (`ai.stop`) corta a próxima chamada ao modelo; a que já saiu é
      // cobrada e entra no gasto do `ai_run`.
      const stoppable: AiCall = async (...args) => {
        if (await wasStopped(runId)) throw new AiStoppedError()
        return call(...args)
      }
      const turnResult = await converse(input.message, input.history, {
        call: stoppable,
        models,
        runTool: async (name, args, callId) => {
          const result = await runTool(name, args, toolCtx, state, callId)
          trace({ name, args, result })
          return result
        },
        state,
        now,
        hasOrigin: input.origin !== null,
        context,
        temperature: input.redo ? 0.7 : undefined,
        emit
      })
      return {
        value: turnResult.reply,
        status: turnResult.status,
        servedModel: turnResult.servedModel,
        useful: true
      }
    }
  ).catch(async (error) => {
    // A reserva atômica recusou (outra mensagem simultânea levou o que
    // sobrava, ou ainda está em andamento): a tela recebe a mesma trava.
    if (!(error instanceof AiBlockedError)) throw error
    const again = await readGate(userId, new Date())
    emitBlocked(again.blocked ?? { kind: 'unavailable' })
    return null
  })
  if (!outcome) return
  // Parada depois da última chamada: ninguém lê, nada de proposta nem `done`.
  if (outcome.status === 'stopped') return
  const reply = outcome.value
  if (reply.invented.length)
    console.warn(
      JSON.stringify({
        msg: 'ai.converse.invented_bar',
        runId: outcome.runId,
        ids: reply.invented
      })
    )
  for (const p of state.proposals) {
    const [row] = await db
      .insert(aiProposal)
      .values({
        runId: outcome.runId,
        userId,
        barId: p.bar.id,
        eventId: p.game.id,
        offersGoing: p.offersGoing,
        friendId: p.friend?.id ?? null
      })
      .returning({ id: aiProposal.id })
    if (row) emit({ type: 'proposal', proposal: toProposal(row.id, p) })
  }
  emit({
    type: 'done',
    runId: outcome.runId,
    status: outcome.status,
    thoughtMs: Math.round(performance.now() - started),
    searches: reply.toolCalls.filter((n) => !PROPOSAL_NAMES.has(n)).length,
    chips: reply.search?.chips ?? [],
    sources: reply.bars.map((b) => ({
      barId: b.id,
      name: b.name,
      photoUrl: b.photo_url ?? null,
      why: state.opened.has(b.id) ? 'Página do bar · agenda' : 'Agenda do bar'
    })),
    suggestions: reply.suggestions,
    ...(tastes
      ? {
          tastes:
            tastesLine(
              tastes,
              reply.bars.map(lineBar),
              (state.dismissedOut ?? [])
                .filter((d) => !reply.bars.some((b) => b.id === d.id))
                .map((d) => d.name),
              toolCtx.asked
            ) ?? undefined
        }
      : {}),
    remainingToday: result.allowance.remainingToday - 1
  })
}

const CALL_FAILURES: Record<'not_friends' | 'duplicate' | 'past_game', string> =
  {
    not_friends: 'Vocês não são amigos na Onside.',
    duplicate: 'Você já chamou essa pessoa.',
    past_game: 'Já começou.'
  }

/**
 * A falha de uma ação para a tela: a frase de uma recusa (`TRPCError`, que já
 * é escrita para o torcedor) ou texto fixo. Mensagem interna não sai.
 */
function failed(error: unknown): ConfirmFailure {
  if (error instanceof TRPCError)
    return { ok: false, code: 'refused', reason: error.message }
  console.error(
    JSON.stringify({
      msg: 'ai.confirm.failed',
      error: error instanceof Error ? error.message : String(error)
    })
  )
  return { ok: false, code: 'failed', reason: 'Não deu certo agora.' }
}

/**
 * Bar e jogo da proposta, só com o que a tela do "Confirmar" mostra (24e).
 * Mesma regra de `pubs.getById`: bar fora do ar é "não encontrado" (salvo
 * para o dono), e o jogo só vem enquanto está no perfil.
 */
async function readProposalBar(
  barId: string,
  eventId: string,
  userId: string,
  now: Date
) {
  const found = await db.query.bar.findFirst({
    where: and(
      eq(bar.id, barId),
      or(eq(bar.isActive, true), eq(bar.userId, userId))
    ),
    columns: { name: true, neighborhood: true },
    with: {
      events: {
        where: (game) =>
          and(
            eq(game.id, eventId),
            isNotNull(game.publishedAt),
            eventNotEndedSql(game, now)
          ),
        columns: {
          startsAt: true,
          championship: true,
          participantFreeText: true
        },
        with: {
          participants: {
            columns: {},
            with: { team: { columns: { name: true } } },
            orderBy: byMatchOrder
          }
        }
      }
    }
  })
  if (!found)
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Bar não encontrado.' })
  return found
}

async function ownRun(runId: string, userId: string) {
  const [row] = await db
    .select({ runId: aiRun.runId })
    .from(aiRun)
    .where(and(eq(aiRun.runId, runId), eq(aiRun.userId, userId)))
  if (!row)
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Resposta não encontrada.'
    })
}

export const aiRouter = router({
  /** Se o chat abre agora e, no limite, quando volta. */
  status: fanProcedure.query(async ({ ctx }) => {
    const result = await readGate(ctx.session.user.id, new Date())
    if (result.blocked) return result.blocked
    return {
      kind: 'ready' as const,
      remainingToday: result.allowance.remainingToday,
      remainingMonth: result.allowance.remainingMonth
    }
  }),

  /**
   * A conversa da Rodada 24: os eventos chegam um a um pelo
   * `httpBatchStreamLink` (`ChatEvent`, `lib/ai/events.ts`).
   */
  converse: fanProcedure.input(converseInput).mutation(async function* ({
    ctx,
    input
  }): AsyncGenerator<ChatEvent> {
    const queue = eventQueue<ChatEvent>()
    const work = talk(ctx, input, queue.push)
      .catch((error) => {
        // Parada pelo torcedor: o app já não lê, não há o que avisar.
        if (error instanceof AiStoppedError) return
        console.error(
          JSON.stringify({
            msg: 'ai.converse.failed',
            error: error instanceof Error ? error.message : String(error)
          })
        )
        queue.push({ type: 'blocked', reason: 'unavailable' })
      })
      .finally(queue.close)
    // O app pode desconectar no meio (sair da tela, perder a rede). No
    // Worker, o que fica fora do `waitUntil` é cancelado junto, e o modelo já
    // cobrou: o trabalho vai até o fim e grava o `ai_run`, só não tem mais
    // quem leia. Desconectar não é parar: parar é o `ai.stop`, explícito.
    runInBackground(work)
    yield* queue.drain()
    await work
  }),

  /**
   * A conversa gravada de uma rodada (contas de teste, `lib/ai/transcript.ts`),
   * para o app a repassar na tela (`busca-ia?replay=`, só em desenvolvimento).
   * Só de quem a fez, ou de admin com 2FA, como no Houdini.
   */
  replay: fanProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const me = ctx.session.user
      const row = await db.query.aiTranscript.findFirst({
        where: eq(aiTranscript.runId, input.runId)
      })
      const admin = me.role === 'admin' && me.twoFactorEnabled === true
      if (!row || (row.userId !== me.id && !admin))
        throw new TRPCError({ code: 'NOT_FOUND' })
      const request = row.request as { message?: unknown }
      return {
        message: typeof request.message === 'string' ? request.message : '',
        events: row.events as ChatEvent[]
      }
    }),

  /**
   * O "parar" da 24b (WEB-430): a próxima chamada ao modelo não sai, e a
   * mensagem não desconta do limite. A chamada já feita é cobrada da Onside
   * (o gasto fica no `ai_run`). Resposta já pronta não é parada: `stopped`
   * diz se parou.
   */
  stop: fanProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => ({
      stopped: await stopRun(input.runId, ctx.session.user.id)
    })),

  /**
   * "Confirmar" de uma proposta (24d → 24e). Vale uma vez e só para quem a
   * recebeu; cada ação feita grava `ai_action`. Ação que falha não desfaz as
   * outras: a resposta diz o que deu certo.
   */
  confirm: fanProcedure
    .input(
      z.object({
        runId: z.string().uuid(),
        proposalId: z.string().uuid(),
        actions: z.object({
          going: z.boolean(),
          call: z.boolean(),
          remind: z.boolean()
        })
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id
      const now = new Date()
      const [p] = await db
        .update(aiProposal)
        .set({ usedAt: now })
        .where(
          and(
            eq(aiProposal.id, input.proposalId),
            eq(aiProposal.runId, input.runId),
            eq(aiProposal.userId, userId),
            isNull(aiProposal.usedAt)
          )
        )
        .returning()
      if (!p)
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Proposta não encontrada ou já confirmada.'
        })
      // A métrica não desfaz uma ação feita: falha ao gravar só vai ao log.
      const record = (kind: 'going' | 'call' | 'remind') =>
        db
          .insert(aiAction)
          .values({ runId: p.runId, kind, barId: p.barId })
          .catch((error) =>
            console.error(
              JSON.stringify({
                msg: 'ai.confirm.record_failed',
                kind,
                error: error instanceof Error ? error.message : String(error)
              })
            )
          )

      let going = null
      if (input.actions.going && p.offersGoing) {
        try {
          // O que a tela mostra é lido antes de marcar: depois do `set`, a
          // presença está feita e a resposta não pode virar falha.
          const b = await readProposalBar(p.barId, p.eventId, userId, now)
          const game = b.events[0]
          const marked = await setAttendance({
            userId,
            eventId: p.eventId,
            attending: true,
            now
          })
          await record('going')
          going = {
            ok: true as const,
            code: marked.code,
            eventTitle: game ? gameTitle(game) : '',
            // Os dois lados do confronto, um por linha no ticket; vazio fora
            // de confronto (o ticket mostra o título).
            participants: (game && matchSides(game)) || [],
            startsAt: game ? new Date(game.startsAt).toISOString() : '',
            barName: b.name,
            neighborhood: b.neighborhood ?? null
          }
        } catch (error) {
          going = failed(error)
        }
      }

      let call = null
      if (input.actions.call && p.friendId) {
        try {
          const sent = await createFriendCall({
            fromUserId: userId,
            toUserId: p.friendId,
            eventId: p.eventId,
            barId: p.barId
          })
          if (sent.ok) await record('call')
          call = sent.ok
            ? { ok: true as const, friendName: sent.friendName }
            : ({
                ok: false,
                code: sent.reason,
                reason: CALL_FAILURES[sent.reason]
              } satisfies ConfirmFailure)
        } catch (error) {
          call = failed(error)
        }
      }

      let remind = null
      if (input.actions.remind) {
        try {
          await recommendationsRouter.createCaller(ctx).remind({
            eventId: p.eventId,
            on: true,
            beforeMinutes: AI_REMIND_BEFORE_MINUTES
          })
          await record('remind')
          remind = { ok: true as const }
        } catch (error) {
          remind = failed(error)
        }
      }

      return { going, call, remind, at: hour(now) }
    }),

  /** Polegar para cima ou para baixo numa resposta; `null` desfaz. */
  feedback: fanProcedure
    .input(
      z.object({
        runId: z.string().uuid(),
        value: z.union([z.literal(1), z.literal(-1), z.null()])
      })
    )
    .mutation(async ({ ctx, input }) => {
      await ownRun(input.runId, ctx.session.user.id)
      await db
        .update(aiRun)
        .set({ feedback: input.value })
        .where(eq(aiRun.runId, input.runId))
      return { ok: true }
    }),

  /** O que a pessoa fez depois da resposta (métrica principal do teste). */
  action: fanProcedure
    .input(
      z.object({
        runId: z.string().uuid(),
        kind: z.enum(['open_bar', 'going', 'route', 'phone', 'whatsapp']),
        barId: z.string().uuid().optional()
      })
    )
    .mutation(async ({ ctx, input }) => {
      await ownRun(input.runId, ctx.session.user.id)
      await db.insert(aiAction).values({
        runId: input.runId,
        kind: input.kind,
        barId: input.barId ?? null
      })
      return { ok: true }
    })
})
