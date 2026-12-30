import type { SubscriptionPlan } from '@findsports_oficial/db'
import { db, eq, or } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { bar, subscription } from '@findsports_oficial/db/schema/platform'
import { env, getPublicAppUrl } from '@findsports_oficial/env/server'
import { FOUNDER_DISCOUNT_REAIS } from './stripe-plan'
import { firstPaidSince, logBillingError } from './stripe-sync'

/*
 * Assinatura pela App Store (WEB-475): o app compra pelo Superwall, e o
 * webhook V2 dele conta a situação de cada assinatura. O app se identifica no
 * Superwall com o id do bar (`identify`), que volta em `app_user_id`.
 *
 * | Superwall (`subscription.state`) | Nosso                              |
 * | -------------------------------- | ---------------------------------- |
 * | `active`, `inGracePeriod`        | `active`                           |
 * | `active` sem renovação           | `active` até `cancel_at`           |
 * | `inBillingRetryPeriod`           | `past_due`, segue no ar            |
 * | `expired`, `revoked`             | `cancelled`, o bar sai do ar       |
 */

/** Ids iguais aos do App Store Connect: `pro_monthly`, `pro_founder_monthly`. */
const PRODUCT_ID = /^(starter|pro|elite)_(founder_)?monthly$/

export function planForProduct(
  productId: string
): { plan: SubscriptionPlan; founder: boolean } | null {
  const match = PRODUCT_ID.exec(productId)
  if (!match) return null
  return { plan: match[1] as SubscriptionPlan, founder: Boolean(match[2]) }
}

const STATUS_FOR = {
  active: 'active',
  inGracePeriod: 'active',
  inBillingRetryPeriod: 'past_due',
  expired: 'cancelled',
  revoked: 'cancelled'
} as const

/** O pedaço do aviso que a Onside lê (docs do Superwall, "Webhooks V2"). */
export type AppStoreEvent = {
  id: string
  type: string
  app_user_id: string | null
  subscription: {
    subscription_id: string
    sequence: number
    store: string
    environment: string
    product_id: string
    state: string
    will_renew: boolean
    offer_type: string | null
    starts_at: number
    expires_at: number | null
  } | null
  /** Só em `transferred`: a assinatura que mudou de dono. */
  transfer?: {
    subscription_id: string
    store: string
    environment: string
  } | null
}

const TOLERANCE_SECONDS = 5 * 60

/**
 * Assinatura do Svix, que entrega os avisos do Superwall: HMAC-SHA256 de
 * `id.timestamp.corpo` com o segredo em base64 depois de `whsec_`. O
 * cabeçalho pode trazer várias (`v1,<base64>`), na troca do segredo.
 */
export async function verifySvix(
  raw: string,
  headers: Headers,
  secret: string,
  now = Date.now()
): Promise<boolean> {
  const id = headers.get('svix-id')
  const timestamp = headers.get('svix-timestamp')
  const signatures = headers.get('svix-signature')
  if (!id || !timestamp || !signatures) return false
  const age = Math.abs(now / 1000 - Number(timestamp))
  if (!(age <= TOLERANCE_SECONDS)) return false
  const bytes = (base64: string) =>
    Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(secret.replace(/^whsec_/, '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  )
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${raw}`)
  for (const part of signatures.split(' ')) {
    if (!part.startsWith('v1,')) continue
    try {
      // `verify` compara em tempo constante.
      if (
        await crypto.subtle.verify('HMAC', key, bytes(part.slice(3)), signed)
      ) {
        return true
      }
    } catch {
      // Base64 inválido: não é assinatura nossa.
    }
  }
  return false
}

/**
 * Conta de teste no nosso domínio. Só ela: `+qa` em outro provedor qualquer
 * pessoa cria e confirma.
 */
const OUR_QA_EMAIL = /\+qa[^@]*@onside\.sh$/i

/**
 * Compra de teste (sandbox do TestFlight e da revisão da Apple) não vale em
 * `onside.sh`, senão qualquer testador ganharia um plano de graça. Exceção:
 * conta de teste nossa, que é a que a revisão da Apple usa.
 */
export function acceptsSandbox(email: string, appUrl = getPublicAppUrl()) {
  const production = /(^|\.)onside\.sh$/.test(new URL(appUrl).hostname)
  return !production || OUR_QA_EMAIL.test(email.trim())
}

/**
 * `transferred` pode vir sem a foto da assinatura: vale a que está gravada
 * no bar anterior. O número sobe um para o aviso repetido do bar anterior
 * não a levar de volta. Nada a levar (`done`): a transferência repetida, que
 * subiria o número outra vez e barraria a atualização seguinte, e a encerrada.
 */
async function storedSnapshot(
  transfer: NonNullable<AppStoreEvent['transfer']>,
  barId: string | null
): Promise<AppStoreEvent['subscription'] | 'done'> {
  const row = await db.query.subscription.findFirst({
    where: eq(subscription.externalSubscriptionId, transfer.subscription_id)
  })
  if (row?.provider !== 'app_store') return null
  if (row.barId === barId || row.status === 'cancelled') return 'done'
  return {
    subscription_id: transfer.subscription_id,
    sequence: (row.providerSequence ?? 0) + 1,
    store: transfer.store,
    environment: transfer.environment,
    product_id: `${row.plan}_${row.monthlyDiscountReais ? 'founder_' : ''}monthly`,
    state:
      row.status === 'active'
        ? 'active'
        : row.status === 'past_due'
          ? 'inBillingRetryPeriod'
          : 'expired',
    will_renew: !row.cancelAt,
    offer_type: null,
    starts_at: (row.paidSince ?? new Date()).getTime(),
    expires_at: row.currentPeriodEnd?.getTime() ?? null
  }
}

/**
 * Grava a situação da assinatura. Idempotente e imune à ordem: os avisos vêm
 * repetidos e fora de ordem, e só vale o de `sequence` maior ou igual ao
 * gravado. O que repetir não conserta (produto desconhecido, bar que não
 * existe) vai ao log e volta nulo. Falha de banco lança, e o Superwall reenvia.
 */
export async function applyAppStoreEvent(
  event: AppStoreEvent
): Promise<string | null> {
  const sub =
    event.subscription ??
    (event.transfer
      ? await storedSnapshot(event.transfer, event.app_user_id)
      : null)
  if (sub === 'done') return null
  if (!sub && event.transfer) {
    logBillingError('app_store_transfer_unknown', {
      eventId: event.id,
      subscriptionId: event.transfer.subscription_id,
      appUserId: event.app_user_id
    })
  }
  if (!sub || sub.store !== 'app-store') return null
  const refuse = (evt: string, details: Record<string, unknown> = {}) => {
    logBillingError(evt, {
      eventId: event.id,
      type: event.type,
      subscriptionId: sub.subscription_id,
      productId: sub.product_id,
      appUserId: event.app_user_id,
      ...details
    })
    return null
  }
  const product = planForProduct(sub.product_id)
  if (!product) return refuse('app_store_unknown_product')
  if (!Object.hasOwn(STATUS_FOR, sub.state)) {
    return refuse('app_store_unknown_state', { state: sub.state })
  }
  // Aviso repetido de uma cancelada que já venceu não religa o bar.
  const lapsed =
    sub.state === 'active' &&
    !sub.will_renew &&
    sub.expires_at !== null &&
    sub.expires_at <= Date.now()
  const status = lapsed
    ? 'cancelled'
    : STATUS_FOR[sub.state as keyof typeof STATUS_FOR]
  const barId = event.app_user_id
  if (!barId) return refuse('app_store_no_owner')

  return db.transaction(async (tx) => {
    // A linha do bar é a trava: dois avisos do mesmo bar entram em fila.
    const [owner] = await tx
      .select({ id: bar.id, email: user.email })
      .from(bar)
      .innerJoin(user, eq(user.id, bar.userId))
      .where(eq(bar.id, barId))
      .for('update', { of: bar })
    if (!owner) {
      // Conta excluída depois de cancelar: o fim do período chega sem dono.
      if (status === 'cancelled') return null
      return refuse('app_store_bar_not_found')
    }
    if (sub.environment !== 'live' && !acceptsSandbox(owner.email)) {
      console.warn(
        JSON.stringify({ evt: 'app_store_sandbox_ignored', eventId: event.id })
      )
      return null
    }

    const rows = await tx
      .select()
      .from(subscription)
      .where(
        or(
          eq(subscription.barId, owner.id),
          eq(subscription.externalSubscriptionId, sub.subscription_id)
        )
      )
      .for('update')
    const held = rows.find(
      (row) => row.externalSubscriptionId === sub.subscription_id
    )
    if (held?.providerSequence && sub.sequence < held.providerSequence) {
      return null
    }
    const existing = rows.find((row) => row.barId === owner.id)
    const isCurrent = existing?.externalSubscriptionId === sub.subscription_id
    // O app não vende com assinatura viva. Se passou, o bar está pagando
    // duas, e só ele cancela na Apple: fica a que já valia, e o log chama. A
    // pausada do Stripe (`inactive`) não cobra nem põe o bar no ar: não conta.
    const overLive =
      !isCurrent &&
      Boolean(existing?.externalSubscriptionId) &&
      existing?.status !== 'cancelled' &&
      existing?.status !== 'inactive'
    const lands = isCurrent || (status !== 'cancelled' && !overLive)
    // "Restaurar compras" em outra conta: a assinatura muda de bar, e o
    // anterior fica sem ela. Se o novo não a recebe, o id e o número ficam no
    // anterior, encerrada, para um aviso velho não a religar.
    if (held && held.barId !== owner.id) {
      await tx
        .update(subscription)
        .set({
          status: 'cancelled',
          cancelAt: null,
          monthlyDiscountReais: null,
          ...(lands
            ? {
                provider: null,
                externalSubscriptionId: null,
                providerSequence: null
              }
            : { providerSequence: sub.sequence })
        })
        .where(eq(subscription.barId, held.barId))
      await tx
        .update(bar)
        .set({ isActive: false })
        .where(eq(bar.id, held.barId))
    }

    if (!lands) {
      // Fim de uma assinatura que não é a do bar: não derruba nada.
      if (status === 'cancelled') return null
      return refuse('app_store_over_live_subscription', {
        barId: owner.id,
        provider: existing?.provider
      })
    }

    const expiresAt = sub.expires_at ? new Date(sub.expires_at) : null
    const values = {
      status,
      plan: product.plan,
      provider: 'app_store' as const,
      externalSubscriptionId: sub.subscription_id,
      providerSequence: sub.sequence,
      currentPeriodEnd: expiresAt,
      cancelAt:
        !lapsed && sub.state === 'active' && !sub.will_renew ? expiresAt : null,
      monthlyDiscountReais: product.founder ? FOUNDER_DISCOUNT_REAIS : 0,
      billingInterval: 'month' as const,
      pixAfterTrialAt: null
    }
    const paidSince =
      status === 'active' && sub.offer_type !== 'trial'
        ? new Date(sub.starts_at)
        : null
    await tx
      .insert(subscription)
      .values({ barId: owner.id, ...values, paidSince })
      .onConflictDoUpdate({
        target: subscription.barId,
        set: { ...values, paidSince: firstPaidSince }
      })
    await tx
      .update(bar)
      .set({ isActive: status !== 'cancelled' })
      .where(eq(bar.id, owner.id))
    return owner.id
  })
}

/** `POST /api/superwall/webhook`. Falha nossa é 500: o Superwall reenvia. */
export async function handleAppStoreWebhook(
  request: Request
): Promise<Response> {
  const secret = env.SUPERWALL_WEBHOOK_SECRET
  if (!secret) {
    logBillingError('app_store_webhook_disabled', {})
    return new Response('App Store desligada', { status: 503 })
  }
  const raw = await request.text()
  if (!(await verifySvix(raw, request.headers, secret))) {
    logBillingError('app_store_webhook_rejected', {})
    return new Response('Unauthorized', { status: 401 })
  }
  let event: AppStoreEvent
  try {
    event = JSON.parse(raw) as AppStoreEvent
  } catch {
    return new Response('Bad Request', { status: 400 })
  }
  try {
    await applyAppStoreEvent(event)
  } catch (error) {
    logBillingError('app_store_webhook_failed', {
      eventId: event.id,
      type: event.type,
      message: error instanceof Error ? error.message : String(error)
    })
    return new Response('Erro', { status: 500 })
  }
  return new Response('ok')
}
