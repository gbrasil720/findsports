/*
 * Falha passageira × definitiva (WEB-460): a mesma regra no painel do bar
 * (web) e no app, que importam daqui. Puro: nada de servidor entra no bundle.
 *
 * - Passageira: sem rede, timeout, 5xx (Worker, Hyperdrive, Stripe ou
 *   geocoding fora do ar). A segunda tentativa pode dar certo.
 * - Definitiva: recusa da regra (`FORBIDDEN`, `PRECONDITION_FAILED`,
 *   validação, 404) e 429. Repetir só repete a recusa, e no 429 ainda gasta
 *   a cota (`incrementWindow` conta a tentativa recusada).
 */

type ErrorRecord = Record<string, unknown>

const TRANSIENT_CODES = new Set([
  'BAD_GATEWAY',
  'GATEWAY_TIMEOUT',
  'INTERNAL_SERVER_ERROR',
  'NETWORK_ERROR',
  'SERVICE_UNAVAILABLE',
  'TIMEOUT',
  'TIMEOUT_ERROR',
  'FETCH_ERROR',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT'
])

function asRecord(value: unknown): ErrorRecord | null {
  return typeof value === 'object' && value !== null
    ? (value as ErrorRecord)
    : null
}

function getErrorValues(error: unknown): unknown[] {
  const record = asRecord(error)
  return [
    error,
    record?.error,
    record?.data,
    asRecord(record?.shape)?.data,
    asRecord(record?.cause)?.data,
    // O tRPC guarda a resposta HTTP em `meta.response`: é o único lugar com o
    // status quando o corpo não é JSON (a página de 502 da borda).
    asRecord(record?.meta)?.response
  ].filter(Boolean)
}

export function getErrorText(error: unknown): string {
  for (const value of getErrorValues(error)) {
    if (typeof value === 'string' && value) return value
    if (value instanceof Error && value.message) return value.message
    const record = asRecord(value)
    if (typeof record?.message === 'string') return record.message
    if (typeof record?.error === 'string') return record.error
  }
  return ''
}

export function getErrorCode(error: unknown): string | undefined {
  for (const value of getErrorValues(error)) {
    const record = asRecord(value)
    if (typeof record?.code === 'string') return record.code.toUpperCase()
  }
  return undefined
}

export function getErrorStatus(error: unknown): number | undefined {
  for (const value of getErrorValues(error)) {
    const record = asRecord(value)
    for (const key of ['status', 'statusCode', 'httpStatus']) {
      const status = record?.[key]
      if (typeof status === 'number') return status
    }
  }
  return undefined
}

export function isTransientError(error: unknown): boolean {
  const status = getErrorStatus(error)
  if (status !== undefined)
    return status === 0 || status === 408 || status >= 500
  const code = getErrorCode(error)
  if (code && TRANSIENT_CODES.has(code)) return true
  // Sem status, sem código: a requisição nem chegou ("Failed to fetch" no
  // Chrome, "Load failed" no Safari, "Network request failed" no React
  // Native), ou a resposta não veio da API (a página de 502 da Cloudflare,
  // que o cliente do tRPC tenta ler como JSON).
  return /conexão|connection|econn|failed to fetch|fetch failed|load failed|network|offline|\brede\b|server error|temporar|timed out|timeout|not valid json|json parse|unexpected token|unrecognized token|unable to transform response/i.test(
    getErrorText(error)
  )
}

/** Tentativas além da primeira, nas consultas e nas mutations seguras. */
export const MAX_RETRIES = 3

/**
 * `retry` do React Query: só a falha passageira, até `MAX_RETRIES`. A que
 * estourou o tempo já custou a espera inteira (15 s no app): uma vez mais, e a
 * tela diz que falhou.
 */
export function retryTransient(failures: number, error: unknown): boolean {
  const max = /timed out/i.test(getErrorText(error)) ? 1 : MAX_RETRIES
  return failures < max && isTransientError(error)
}

/** Espera crescente entre as tentativas: 1 s, 2 s, 4 s (teto de 8 s). */
export function retryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000)
}

/**
 * Mutations que o cliente pode repetir sozinho depois de uma falha
 * passageira: mandar a mesma entrada duas vezes deixa o mesmo estado que uma
 * vez só, sem recusa nem efeito em dobro (levantamento do WEB-460: upsert,
 * insert que ignora o repetido, delete, `SET` simples). As outras ficam de
 * fora e voltam ao botão "Tentar de novo", com o que a pessoa digitou:
 *
 * - `pub.updateMe`: telefone trocado com "aceita WhatsApp" marcado grava
 *   `false` na primeira vez e `true` na segunda.
 * - `pub.createEvent` cria outro jogo; `pub.deleteEvent` responde
 *   `NOT_FOUND`; `pub.openSubscriptionCancel` abre outra sessão no Stripe.
 * - `friends.respondCall` e `ai.confirm` recusam a segunda resposta;
 *   `onboarding.*` responde `CONFLICT` (menos `saveProgress`, que só grava
 *   o passo).
 * - `friends.joinByInvite` e `friends.matchContacts` contam no limite de
 *   tentativas (o segundo, um por hash).
 * - `reservationValidation.lookup` e `logLate` contam no limite de tentativas
 *   (e `logLate` grava outro uso); `feedback.send` manda outro e-mail;
 *   `ai.action` e `recommendations.reset` gravam outra linha.
 */
export const IDEMPOTENT_MUTATIONS = [
  'pub.updateHouseOffer',
  'pub.updateCodeConfirmation',
  'pub.updateOpeningHours',
  'pub.updateMenuInfo',
  'pub.updateEvent',
  'pub.changeTrialPlan',
  'pub.updateInvoiceDetails',
  'pub.dismissProfileAlert',
  'onboarding.saveProgress',
  'attendance.set',
  'attendance.report',
  'attendance.removeReport',
  'ratings.submit',
  'ratings.remove',
  'postGame.answer',
  'postGame.undo',
  'friends.request',
  'friends.respond',
  'friends.remove',
  'friends.updateUsername',
  'friends.updatePrivacy',
  'pubs.favorite',
  'pubs.unfavorite',
  'pubs.updateMyPreferences',
  'pubs.updateMyTeams',
  'pubs.updateMyCity',
  'areaAlerts.turnOn',
  'areaAlerts.turnOff',
  'recommendations.recordImpressions',
  'recommendations.recordOpen',
  'recommendations.dismiss',
  'recommendations.refill',
  'recommendations.like',
  'recommendations.undo',
  'recommendations.setAlert',
  'recommendations.remind',
  'reservationValidation.registerArrival',
  'reservationValidation.undoArrival',
  'ai.feedback'
] as const

/**
 * As chaves das mutations seguras como o tRPC as monta (`[['pub',
 * 'updateMenuInfo']]`), para `queryClient.setMutationDefaults`.
 */
export const idempotentMutationKeys = () =>
  IDEMPOTENT_MUTATIONS.map((path) => [path.split('.')])

/**
 * O que o botão de uma ação conta (WEB-460): "Salvando…", "Esperando a
 * rede…" (mutation parada sem rede), "Tentando de novo…" (a nova tentativa
 * sozinha), "Tentar de novo" (as tentativas acabaram numa falha passageira) e
 * "Salvo" por um instante. Recusa do servidor não muda o botão: a mensagem
 * dela diz o que fazer.
 */
export type ActionPhase =
  | 'idle'
  | 'sending'
  | 'waiting'
  | 'retrying'
  | 'failed'
  | 'done'

type MutationState = {
  isPending: boolean
  isPaused: boolean
  isError: boolean
  failureCount: number
  error: unknown
}

export function actionPhase(
  mutations: MutationState[],
  {
    busy = false,
    done = false,
    failed
  }: {
    /** A ação está no ar entre uma mutation e outra (várias em sequência). */
    busy?: boolean
    /** Acabou de dar certo. */
    done?: boolean
    /** A última tentativa falhou de forma passageira (quando a tela guarda). */
    failed?: boolean
  } = {}
): ActionPhase {
  const live = mutations.filter((m) => m.isPending)
  if (live.some((m) => m.isPaused)) return 'waiting'
  if (live.some((m) => m.failureCount > 0)) return 'retrying'
  if (busy || live.length) return 'sending'
  if (failed ?? mutations.some((m) => m.isError && isTransientError(m.error)))
    return 'failed'
  return done ? 'done' : 'idle'
}
