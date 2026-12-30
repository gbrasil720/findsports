import { and, db, desc, eq, gte, lte, sql } from '@findsports_oficial/db'
import { CANCEL_REASONS } from '@findsports_oficial/db/cancel-reasons'
import { formatCnpj, normalizeCnpj } from '@findsports_oficial/db/cnpj'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  subscription,
  subscriptionCancelReason
} from '@findsports_oficial/db/schema/platform'
import type Stripe from 'stripe'
import { cancelSubscriptionIfActive } from './abacatepay'
import { onAppStore } from './billing-access'
import {
  discountEntriesOf,
  monthlyDiscountReaisFromStripe
} from './stripe-discount'
import {
  CARD_FROM_PIX_KEY,
  FOUNDER_ANNUAL_COUPON_ID,
  FOUNDER_COUPON_ID,
  planForLookupKey
} from './stripe-plan'

type LocalStatus = 'trialing' | 'active' | 'past_due' | 'inactive' | 'cancelled'

/**
 * Tradução da situação da assinatura no Stripe para `subscription_status`
 * (WEB-31). É a tabela inteira: situação que não está aqui não é gravada.
 *
 * | Stripe               | Nosso       | Por quê                                  |
 * | -------------------- | ----------- | ---------------------------------------- |
 * | `trialing`           | `trialing`  | teste grátis, com cartão guardado        |
 * | `active`             | `active`    | paga em dia, inclusive com cancelamento  |
 * |                      |             | marcado para o fim do período            |
 * | `past_due`           | `past_due`  | cobrança recusada, Stripe ainda retenta  |
 * | `unpaid`             | `past_due`  | retentativas esgotadas, sem cancelar     |
 * | `canceled`           | `cancelled` | acabou: o bar sai do ar (WEB-60)         |
 * | `paused`             | `inactive`  | teste que acabou sem meio de pagamento:  |
 * |                      |             | o bar sai do ar; a assinatura existe,    |
 * |                      |             | mas não gera fatura até ser retomada     |
 * | `incomplete`         | —           | primeiro pagamento ainda não concluído   |
 * | `incomplete_expired` | —           | checkout que nunca virou assinatura      |
 *
 * As duas últimas não escrevem nada: tirar o bar do ar ali derrubaria o trial
 * de cadastro de um bar que só tentou pagar e não conseguiu.
 *
 * `paused` não é o "pausar cobrança" do painel: esse mantém a assinatura
 * `active`. O Stripe só entra em `paused` quando o teste acaba sem meio de
 * pagamento, e o nosso checkout sempre guarda o cartão. A linha existe para a
 * assinatura criada por fora do app.
 */
export function localStatusFor(
  status: Stripe.Subscription.Status
): LocalStatus | null {
  switch (status) {
    case 'trialing':
      return 'trialing'
    case 'active':
      return 'active'
    case 'past_due':
    case 'unpaid':
      return 'past_due'
    case 'canceled':
      return 'cancelled'
    case 'paused':
      return 'inactive'
    default:
      return null
  }
}

/**
 * Assinatura a que o evento se refere, ou `null` para evento que não mexe em
 * assinatura. São os quatro que o Stripe manda no ciclo de vida: fim do
 * checkout, criação, mudança (plano, situação, renovação) e encerramento.
 */
export function subscriptionIdOf(event: Stripe.Event): string | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const sub = event.data.object.subscription
      return typeof sub === 'string' ? sub : (sub?.id ?? null)
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return event.data.object.id
    default:
      return null
  }
}

// Caso de cobrança que o webhook não aplica (WEB-194). Vai como uma linha
// JSON no log para dar para filtrar e reconciliar à mão.
export function logBillingError(
  event: string,
  details: Record<string, unknown>
) {
  console.error(JSON.stringify({ level: 'error', event, ...details }))
}

async function findBarOf(stripeSubscription: Stripe.Subscription) {
  // O checkout aberto pelo app grava o dono na assinatura; o cliente do
  // Stripe cobre a assinatura criada por fora (painel, portal).
  const customerId =
    typeof stripeSubscription.customer === 'string'
      ? stripeSubscription.customer
      : stripeSubscription.customer.id
  const userId = stripeSubscription.metadata?.userId
  const owner = userId
    ? await db.query.user.findFirst({ where: eq(user.id, userId) })
    : await db.query.user.findFirst({
        where: eq(user.stripeCustomerId, customerId)
      })
  if (!owner) return null
  return db.query.bar.findFirst({ where: eq(bar.userId, owner.id) })
}

/**
 * Quando a assinatura acaba por cancelamento agendado, ou `null` (WEB-335).
 * O portal marca de dois jeitos: no billing `flexible` grava `cancel_at` e
 * deixa `cancel_at_period_end` falso; no clássico liga a flag, e o fim é o do
 * período. Reativar zera os dois, e a coluna volta a `null`.
 */
function scheduledCancelOf(
  stripeSubscription: Pick<
    Stripe.Subscription,
    'cancel_at' | 'cancel_at_period_end'
  >,
  currentPeriodEnd: number
): Date | null {
  const at =
    stripeSubscription.cancel_at ??
    (stripeSubscription.cancel_at_period_end ? currentPeriodEnd : null)
  return at ? new Date(at * 1000) : null
}

/**
 * Grava no nosso banco o estado ATUAL de uma assinatura do Stripe.
 *
 * Recebe a assinatura como está no Stripe agora, não o corpo do evento: é o
 * que deixa o webhook idempotente e imune à ordem de entrega. Evento repetido
 * ou atrasado grava o mesmo estado de novo, nunca um estado antigo.
 *
 * Situação fora da tabela, preço desconhecido ou bar não encontrado não
 * gravam nada e não lançam: o reenvio do Stripe não conserta nenhum dos três,
 * quem resolve é a reconciliação a partir do log. Falha de banco lança, e aí
 * o Stripe reenvia.
 */
export async function applyStripeSubscription(
  stripeSubscription: Stripe.Subscription,
  client?: StripeBilling
): Promise<string | null> {
  const status = localStatusFor(stripeSubscription.status)
  if (!status) return null

  const item = stripeSubscription.items.data[0]
  const plan = planForLookupKey(item?.price.lookup_key)
  if (!item || !plan) {
    logBillingError('stripe_webhook_unknown_price', {
      subscriptionId: stripeSubscription.id,
      priceId: item?.price.id ?? null,
      lookupKey: item?.price.lookup_key ?? null
    })
    return null
  }

  const foundBar = await findBarOf(stripeSubscription)
  if (!foundBar) {
    logBillingError('stripe_webhook_bar_not_found', {
      subscriptionId: stripeSubscription.id,
      plan
    })
    return null
  }

  const existing = await db.query.subscription.findFirst({
    where: eq(subscription.barId, foundBar.id)
  })
  // Cancelada ou pausada: nos dois casos o bar sai do ar.
  const offAir = status === 'cancelled' || status === 'inactive'
  // Encerramento de uma assinatura que não é a do bar: o aviso atrasado da
  // antiga não pode derrubar a nova.
  if (
    offAir &&
    existing?.externalSubscriptionId &&
    existing.externalSubscriptionId !== stripeSubscription.id
  ) {
    return null
  }

  // Checkout do site aberto antes e pago depois da compra no iPhone: a da
  // App Store não dá para cancelar daqui, então quem sai é a do cartão.
  if (!offAir && existing && onAppStore(existing)) {
    logBillingError('stripe_card_over_app_store', {
      barId: foundBar.id,
      subscriptionId: stripeSubscription.id,
      // Cancelar não devolve o que já foi pago: o estorno é à mão.
      latestInvoice:
        typeof stripeSubscription.latest_invoice === 'object'
          ? stripeSubscription.latest_invoice?.id
          : stripeSubscription.latest_invoice
    })
    await client?.subscriptions.cancel(stripeSubscription.id)
    return null
  }

  // Do Pix para o cartão (WEB-536), nesta ordem: a diferença da subida paga,
  // o cupom de fundador, o Pix cancelado e só então a linha do Stripe. Sem a
  // diferença paga nada muda: a assinatura do cartão é cancelada e o bar
  // segue no Pix. Falha na AbacatePay lança, o Stripe reenvia, e a linha
  // segue com o Pix (bar no ar, plano pago) e o id para tentar de novo. Já
  // cancelado lá conta como feito: repetir não quebra. Vale para o primeiro
  // evento que chegar, porque depois dele a linha é do Stripe.
  if (
    !offAir &&
    existing?.provider === 'abacatepay' &&
    existing.externalSubscriptionId &&
    existing.status !== 'cancelled'
  ) {
    // Só a sessão do `startCardFromPix` troca o Pix pelo cartão: um checkout
    // do plugin aberto antes (no teste do cadastro) e concluído com o Pix já
    // pago levaria o plano sem a diferença e cancelaria o Pix.
    const fromPix = cameFromCardFromPix(stripeSubscription)
    if (!fromPix || !upgradePaid(stripeSubscription)) {
      logBillingError(fromPix ? 'pix_upgrade_unpaid' : 'pix_card_over_pix', {
        barId: foundBar.id,
        subscriptionId: stripeSubscription.id
      })
      await client?.subscriptions
        .cancel(stripeSubscription.id)
        .catch((error: unknown) =>
          logBillingError('pix_upgrade_unpaid_cancel_failed', {
            subscriptionId: stripeSubscription.id,
            message: error instanceof Error ? error.message : String(error)
          })
        )
      return null
    }
    if (client) {
      stripeSubscription = await applyUpgradeCoupon(stripeSubscription, client)
    }
    await cancelSubscriptionIfActive(existing.externalSubscriptionId)
    console.log(
      JSON.stringify({
        evt: 'pix_replaced_by_card',
        barId: foundBar.id,
        pixSubscriptionId: existing.externalSubscriptionId,
        subscriptionId: stripeSubscription.id
      })
    )
  }

  if (!offAir && client) {
    stripeSubscription = await fixFounderCouponInterval(
      stripeSubscription,
      client
    )
  }

  const values = {
    status,
    plan,
    provider: 'stripe' as const,
    externalSubscriptionId: stripeSubscription.id,
    currentPeriodEnd: new Date(item.current_period_end * 1000),
    cancelAt: scheduledCancelOf(stripeSubscription, item.current_period_end),
    monthlyDiscountReais: monthlyDiscountReaisFromStripe(stripeSubscription),
    // A tela lê o do cartão em `stripe_subscription`; aqui fica coerente.
    billingInterval:
      item.price.recurring?.interval === 'year'
        ? ('year' as const)
        : ('month' as const)
  }
  await withBarLocked(foundBar.id, async (tx) => {
    const written = await tx
      .insert(subscription)
      .values({
        barId: foundBar.id,
        ...values,
        paidSince: paidSinceOf(stripeSubscription)
      })
      .onConflictDoUpdate({
        target: subscription.barId,
        // Gravada uma vez: o primeiro pagamento não muda com evento repetido,
        // atrasado nem com uma assinatura nova do mesmo bar.
        set: { ...values, paidSince: firstPaidSince },
        setWhere: notOnAppStore
      })
      .returning({ barId: subscription.barId })
    if (written.length === 0) throw new Error(BOUGHT_MEANWHILE)
    await tx
      .update(bar)
      .set({ isActive: !offAir })
      .where(eq(bar.id, foundBar.id))
  })
  return foundBar.id
}

/**
 * A compra da App Store pode entrar entre a leitura e a gravação do aviso do
 * site. O `where` do upsert vê a linha como está na hora de gravar: com a
 * App Store em vigor nada é escrito, o aviso falha e o reenvio cancela a do
 * site pelo caminho de sempre.
 */
export const notOnAppStore = sql`(${subscription.provider} is distinct from 'app_store' or ${subscription.externalSubscriptionId} is null or ${subscription.status} = 'cancelled')`
export const BOUGHT_MEANWHILE =
  'O bar assinou pela App Store enquanto este aviso era aplicado.'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Assinatura e bar gravados juntos, com a linha do bar travada antes, como no
 * aviso da App Store: os dois entram em fila, e um fim atrasado não tira do ar
 * o bar que acabou de comprar.
 */
export function withBarLocked<T>(
  barId: string,
  write: (tx: Tx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: bar.id })
      .from(bar)
      .where(eq(bar.id, barId))
      .for('update')
    return write(tx)
  })
}

type StripeBilling = Pick<Stripe, 'subscriptions'>

/** `paid_since` já gravada fica; senão a do evento (nula se não pagou). */
export const firstPaidSince = sql`coalesce(${subscription.paidSince}, excluded.paid_since)`

/**
 * Quando a assinatura começou a pagar, ou `null` se ainda não pagou. `active`
 * no Stripe é a primeira fatura paga (sem ela fica `incomplete`, e o teste é
 * `trialing`), e a data sai da própria assinatura, não da hora do aviso: o
 * fim do teste (`trial_end`, o dia da primeira cobrança) ou, sem teste, o
 * começo (`start_date`, cobrado no checkout). Assim repetir o evento, ou
 * recebê-lo fora de ordem, dá a mesma data.
 */
export function paidSinceOf(
  stripeSubscription: Pick<
    Stripe.Subscription,
    'status' | 'trial_end' | 'start_date'
  >
): Date | null {
  if (stripeSubscription.status !== 'active') return null
  const at = stripeSubscription.trial_end ?? stripeSubscription.start_date
  // Sem as duas (não acontece no Stripe), vale a hora do primeiro aviso.
  return at ? new Date(at * 1000) : new Date()
}

/**
 * A assinatura nasceu da sessão do `startCardFromPix`: o marcador, ou a
 * diferença da subida (sessões abertas antes do marcador existir).
 */
function cameFromCardFromPix(stripeSubscription: Stripe.Subscription): boolean {
  return (
    stripeSubscription.metadata?.[CARD_FROM_PIX_KEY] === '1' ||
    Number(stripeSubscription.metadata?.pixUpgradeCents ?? 0) > 0
  )
}

/**
 * A diferença da subida do Pix para o cartão (WEB-536) foi paga: ela é um item
 * avulso da sessão de checkout (`startCardFromPix`), cobrado na hora pelo
 * próprio Stripe na primeira fatura. Pela tela do Stripe, cartão recusado não
 * cria assinatura; isto cobre a que nascesse sem a fatura paga.
 */
function upgradePaid(stripeSubscription: Stripe.Subscription): boolean {
  const cents = Number(stripeSubscription.metadata?.pixUpgradeCents ?? 0)
  if (!(cents > 0)) return true
  const invoice = stripeSubscription.latest_invoice
  return (
    typeof invoice === 'object' &&
    invoice !== null &&
    invoice.status === 'paid' &&
    invoice.amount_paid >= cents
  )
}

/**
 * O cupom de fundador que a subida pode levar: só o do servidor, do mesmo
 * intervalo da assinatura (o anual tira R$ 280 por fatura e numa mensal
 * zeraria o plano), e só numa sessão do `startCardFromPix` com diferença
 * (`pixUpgradeCents`), a única que grava `founderCoupon`. O `/subscription/
 * upgrade` recusa `metadata` no corpo (`index.ts`), e isto é a segunda trava.
 */
export function upgradeCouponFor(
  stripeSubscription: Pick<Stripe.Subscription, 'metadata' | 'items'>
): string | null {
  const coupon = stripeSubscription.metadata?.founderCoupon
  if (!coupon) return null
  if (!(Number(stripeSubscription.metadata?.pixUpgradeCents ?? 0) > 0)) {
    return null
  }
  const annual =
    stripeSubscription.items.data[0]?.price.recurring?.interval === 'year'
  return coupon === (annual ? FOUNDER_ANNUAL_COUPON_ID : FOUNDER_COUPON_ID)
    ? coupon
    : null
}

/**
 * Cupom de fundador da subida (WEB-536): a sessão com a diferença vai sem
 * cupom, que tiraria o desconto do item avulso, e o cupom entra aqui, antes da
 * primeira mensalidade. Já aplicado, não faz nada; cupom que deixou de valer
 * só vai ao log, e a assinatura segue a preço de tabela. Cupom que não passa
 * em `upgradeCouponFor` também só vai ao log.
 */
async function applyUpgradeCoupon(
  stripeSubscription: Stripe.Subscription,
  client: StripeBilling
): Promise<Stripe.Subscription> {
  const requested = stripeSubscription.metadata?.founderCoupon
  if (!requested || (stripeSubscription.discounts?.length ?? 0) > 0) {
    return stripeSubscription
  }
  const coupon = upgradeCouponFor(stripeSubscription)
  if (!coupon) {
    logBillingError('pix_upgrade_coupon_untrusted', {
      subscriptionId: stripeSubscription.id,
      coupon: requested
    })
    return stripeSubscription
  }
  try {
    return await client.subscriptions.update(
      stripeSubscription.id,
      { discounts: [{ coupon }], expand: ['discounts.source.coupon'] },
      { idempotencyKey: `pix-founder-${stripeSubscription.id}` }
    )
  } catch (error) {
    if ((error as { type?: string }).type !== 'StripeInvalidRequestError') {
      throw error
    }
    logBillingError('pix_upgrade_coupon_refused', {
      subscriptionId: stripeSubscription.id,
      coupon,
      message: error instanceof Error ? error.message : String(error)
    })
    return stripeSubscription
  }
}

/**
 * Cupom de fundador do intervalo do preço atual (dono, 15/11/2026: o desconto
 * de fundador vale em todos os planos, mensais e anuais). Troca de plano fora
 * do nosso hook (o portal do Stripe deixa o anual ir para um preço mensal)
 * levaria o `fundador_anual` (R$ 280 por fatura) para cada mês, ou o mensal
 * (R$ 28) para o ano: aqui só o cupom de fundador errado é trocado pelo do
 * intervalo certo, e os outros descontos ficam.
 *
 * - Já certo, não faz nada: evento repetido não muda nada.
 * - A chave de idempotência leva o desconto errado: dois avisos ao mesmo
 *   tempo não resgatam o cupom duas vezes, e uma troca nova (outro desconto)
 *   não reaproveita a resposta da anterior.
 * - Stripe recusa o cupom certo (esgotado, apagado): o errado sai assim
 *   mesmo, e o bar fica sem o desconto de fundador até o dono resolver
 *   (`stripe_founder_coupon_interval_refused` no log). O cupom do outro
 *   intervalo nunca fica. Se nem a remoção passar, lança e o Stripe reenvia.
 */
async function fixFounderCouponInterval(
  stripeSubscription: Stripe.Subscription,
  client: StripeBilling
): Promise<Stripe.Subscription> {
  const item = stripeSubscription.items.data[0]
  const annual = item?.price.recurring?.interval === 'year'
  const right = annual ? FOUNDER_ANNUAL_COUPON_ID : FOUNDER_COUPON_ID
  const wrong = annual ? FOUNDER_COUPON_ID : FOUNDER_ANNUAL_COUPON_ID
  const entries = discountEntriesOf(stripeSubscription)
  const wrongEntry = entries.find((entry) => entry.couponId === wrong)
  if (!wrongEntry) return stripeSubscription

  const kept = entries
    .filter((entry) => entry !== wrongEntry && entry.id)
    .map((entry) => ({ discount: entry.id as string }))
  const hasRight = entries.some((entry) => entry.couponId === right)
  const key = `fix-coupon:${stripeSubscription.id}:${item?.price.id}:${wrongEntry.id}`
  const update = (
    discounts: Stripe.SubscriptionUpdateParams.Discount[],
    suffix: string
  ) =>
    client.subscriptions.update(
      stripeSubscription.id,
      { discounts, expand: ['discounts.source.coupon'] },
      { idempotencyKey: `${key}${suffix}` }
    )
  const fixed = (subscription: Stripe.Subscription, to: string | null) => {
    console.log(
      JSON.stringify({
        evt: 'stripe_founder_coupon_interval_fixed',
        subscriptionId: stripeSubscription.id,
        from: wrong,
        to
      })
    )
    return subscription
  }

  if (hasRight) return fixed(await update(kept, ''), right)
  try {
    return fixed(await update([...kept, { coupon: right }], ''), right)
  } catch (error) {
    if ((error as { type?: string }).type !== 'StripeInvalidRequestError') {
      throw error
    }
    logBillingError('stripe_founder_coupon_interval_refused', {
      subscriptionId: stripeSubscription.id,
      from: wrong,
      to: right,
      message: error instanceof Error ? error.message : String(error)
    })
    return fixed(await update(kept, ':drop'), null)
  }
}

/** O motivo vale para o cancelamento pedido até um dia depois de escolhido. */
const CANCEL_REASON_WINDOW_MS = 24 * 3_600_000
/** Folga para o relógio do Stripe e o do banco. */
const CLOCK_SLACK_MS = 60_000

/**
 * "Por que está cancelando?" (WEB-445) chega ao Stripe só quando o
 * cancelamento se confirma: o motivo é gravado ao abrir o portal, e quem
 * desiste lá não cancelou. Com a assinatura agendada para acabar (ou
 * encerrada), o último motivo do bar escolhido no dia que antecede o pedido
 * (`canceled_at`) vai para `cancellation_details`.
 *
 * Não sobrescreve: se o portal já trouxe motivo ou comentário (ou se já
 * mandamos), não faz nada, e por isso evento repetido não muda nada. Recusa
 * do Stripe só vai para o log, como os nomes do cliente.
 */
async function sendCancelReason(
  stripeSubscription: Stripe.Subscription,
  barId: string,
  client: Stripe
) {
  const cancelling =
    stripeSubscription.status === 'canceled' ||
    stripeSubscription.cancel_at !== null ||
    stripeSubscription.cancel_at_period_end
  const details = stripeSubscription.cancellation_details
  if (!cancelling || details?.feedback || details?.comment) return

  const requestedAt = stripeSubscription.canceled_at
    ? stripeSubscription.canceled_at * 1000
    : Date.now()
  const [chosen] = await db
    .select({ reason: subscriptionCancelReason.reason })
    .from(subscriptionCancelReason)
    .where(
      and(
        eq(subscriptionCancelReason.barId, barId),
        gte(
          subscriptionCancelReason.createdAt,
          new Date(requestedAt - CANCEL_REASON_WINDOW_MS)
        ),
        lte(
          subscriptionCancelReason.createdAt,
          new Date(requestedAt + CLOCK_SLACK_MS)
        )
      )
    )
    .orderBy(desc(subscriptionCancelReason.createdAt))
    .limit(1)
  if (!chosen) return

  const reason = CANCEL_REASONS.find((r) => r.id === chosen.reason)
  await client.subscriptions
    .update(stripeSubscription.id, {
      cancellation_details: {
        feedback: reason?.stripeFeedback ?? 'other',
        comment: `Motivo escolhido no app: ${reason?.label ?? chosen.reason}`
      }
    })
    .catch((error: unknown) =>
      logBillingError('stripe_cancel_reason_failed', {
        subscriptionId: stripeSubscription.id,
        message: error instanceof Error ? error.message : String(error)
      })
    )
}

/**
 * Nome de quem paga e nome da empresa no cliente do Stripe (WEB-328): sempre
 * os do cadastro, o dono e o bar (ou a razão social, quando o bar a informou:
 * ver `customerDetailsFor`). É o que sai em recibo, fatura e portal. Os dois
 * campos próprios aceitam até 150 caracteres.
 */
export function customerNamesFor(ownerName: string, company: string) {
  return {
    name: ownerName,
    individual_name: ownerName.slice(0, 150),
    business_name: company.slice(0, 150)
  }
}

/** "Dados da nota" do bar (WEB-444), como estão nas colunas de `bar`. */
export type InvoiceDetails = {
  legalName: string | null
  cnpj: string | null
  invoiceEmail: string | null
}

/**
 * Nomes e e-mail do cliente com os dados da nota (WEB-444): a razão social
 * vira a empresa, no lugar do nome do bar, e o e-mail para notas vira o do
 * cliente, que é para onde o Stripe manda fatura e recibo. Sem e-mail para
 * notas vai `fallbackEmail` (o de acesso, quando o dono apagou o campo) ou
 * nada, e o cliente fica com o e-mail que tem.
 */
export function customerDetailsFor(
  ownerName: string,
  ownerBar: { name: string } & Partial<InvoiceDetails>,
  fallbackEmail?: string
) {
  const email = ownerBar.invoiceEmail ?? fallbackEmail
  return {
    ...customerNamesFor(ownerName, ownerBar.legalName ?? ownerBar.name),
    ...(email ? { email } : {})
  }
}

/**
 * O CNPJ do bar como o único `br_cnpj` do cliente (WEB-444), que o Stripe
 * imprime nas faturas. `null` tira o que houver. Outros documentos (um CPF
 * digitado no checkout) ficam. Repetir não muda nada: o que já está certo
 * não é apagado nem criado de novo.
 */
export async function syncCustomerCnpj(
  client: Pick<Stripe, 'customers'>,
  customerId: string,
  cnpj: string | null,
  request?: Stripe.RequestOptions
) {
  const { data } = await client.customers.listTaxIds(
    customerId,
    { limit: 100 },
    request
  )
  const current = data.filter((taxId) => taxId.type === 'br_cnpj')
  for (const taxId of current) {
    if (normalizeCnpj(taxId.value) !== cnpj) {
      await client.customers.deleteTaxId(customerId, taxId.id, {}, request)
    }
  }
  if (cnpj && !current.some((taxId) => normalizeCnpj(taxId.value) === cnpj)) {
    await client.customers.createTaxId(
      customerId,
      { type: 'br_cnpj', value: formatCnpj(cnpj) },
      request
    )
  }
}

/**
 * Fim do checkout: nome e empresa do cliente voltam a ser os do cadastro
 * (WEB-328). A sessão vai com `customer_update.name: 'auto'` (ver
 * `stripe-checkout.ts`), então o Stripe pode ter gravado ali o nome do cartão
 * ou a razão social digitada junto do CNPJ. Os dados da nota que o bar
 * informou no painel (WEB-444) voltam junto: e-mail e CNPJ só quando
 * preenchidos, para não apagar o CNPJ que o dono digitou no checkout.
 *
 * Recusa do Stripe só vai para o log: a assinatura já está gravada, e webhook
 * respondendo erro por causa de um nome não conserta nada.
 */
async function restoreCustomerNames(
  session: Stripe.Checkout.Session,
  client: Stripe
) {
  const customerId =
    typeof session.customer === 'string'
      ? session.customer
      : session.customer?.id
  if (!customerId) return
  const owner = await db.query.user.findFirst({
    where: eq(user.stripeCustomerId, customerId)
  })
  if (!owner) return
  const ownerBar = await db.query.bar.findFirst({
    where: eq(bar.userId, owner.id)
  })
  if (!ownerBar) return
  try {
    await client.customers.update(
      customerId,
      customerDetailsFor(owner.name, ownerBar)
    )
    if (ownerBar.cnpj) {
      await syncCustomerCnpj(client, customerId, ownerBar.cnpj)
    }
  } catch (error) {
    logBillingError('stripe_customer_names_failed', {
      customerId,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

/** O que o plugin entrega em `onEvent`: todo evento já com a assinatura conferida. */
export async function syncStripeEvent(event: Stripe.Event, client: Stripe) {
  const subscriptionId = subscriptionIdOf(event)
  if (!subscriptionId) return
  const current = await client.subscriptions.retrieve(subscriptionId, {
    expand: ['discounts.source.coupon', 'latest_invoice']
  })
  const barId = await applyStripeSubscription(current, client)
  if (barId) await sendCancelReason(current, barId, client)
  if (event.type === 'checkout.session.completed') {
    await restoreCustomerNames(event.data.object, client)
  }
}
