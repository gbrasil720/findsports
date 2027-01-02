import { db, eq } from '@findsports_oficial/db'
import { stripeSubscription } from '@findsports_oficial/db/schema/auth'
import { bar } from '@findsports_oficial/db/schema/platform'
import { APIError } from 'better-auth/api'
import type Stripe from 'stripe'
import {
  AbacatePayError,
  cancelSubscription as cancelPixSubscription
} from './abacatepay'
import { liveStripeSubscriptionId } from './account-deletion-policy'
import { onAppStore, renewsOnAppStore } from './billing-access'
import { QUICK_REQUEST } from './stripe-checkout'
import { logBillingError } from './stripe-sync'

/**
 * Antes de apagar a conta: encerra na hora, no Stripe, a assinatura que ainda
 * existe lá (WEB-336). Cancelamento já agendado e assinatura pausada caem no
 * mesmo caminho. Sem proração nem fatura final, que é o padrão do `cancel`: o
 * período pago não é devolvido. O reembolso dos 7 dias da primeira
 * contratação é pedido ao suporte, que acha o caso pela linha de log daqui.
 *
 * Stripe recusando ou sem responder, lança, e a conta fica: não pode sobrar
 * assinatura cobrando sem dono.
 */
export async function endLiveSubscriptionOf(userId: string, client: Stripe) {
  const accountBar = await db.query.bar.findFirst({
    where: eq(bar.userId, userId),
    with: { subscription: true }
  })
  // App Store (WEB-521): só a pessoa cancela, no iPhone. Excluir a conta
  // deixaria a Apple cobrando por um bar que não existe mais.
  if (renewsOnAppStore(accountBar?.subscription)) {
    throw new APIError('CONFLICT', {
      message:
        'Antes de excluir a conta, cancele a assinatura no iPhone, em Ajustes › seu nome › Assinaturas. Depois, volte e exclua.',
      code: 'APP_STORE_SUBSCRIPTION'
    })
  }
  // Já cancelada na Apple: não há o que encerrar, e o id não é do Stripe.
  if (onAppStore(accountBar?.subscription)) return
  const subscriptionId = liveStripeSubscriptionId(
    accountBar?.subscription ?? null
  )
  if (!subscriptionId) return

  if (accountBar?.subscription?.provider === 'abacatepay') {
    // Pix Automático: cancelar na AbacatePay desfaz a autorização no banco.
    // Já cancelada lá responde "not active", e aí não há o que encerrar.
    try {
      await cancelPixSubscription(subscriptionId)
    } catch (error) {
      if (
        !(error instanceof AbacatePayError && /not active/i.test(error.message))
      ) {
        logBillingError('account_deletion_pix_cancel_failed', {
          userId,
          subscriptionId,
          message: error instanceof Error ? error.message : String(error)
        })
        throw new APIError('SERVICE_UNAVAILABLE', {
          message:
            'Não foi possível encerrar a assinatura agora. Tente de novo em alguns minutos.'
        })
      }
    }
    return
  }

  try {
    // Lida antes: se o Stripe já a encerrou (aviso que ainda não chegou, ou
    // nova tentativa depois de uma exclusão que parou no meio), não há o que
    // cancelar, e cancelar de novo seria recusado.
    const current = await client.subscriptions.retrieve(
      subscriptionId,
      {},
      QUICK_REQUEST
    )
    if (current.status === 'canceled') return
    await client.subscriptions.cancel(subscriptionId, {}, QUICK_REQUEST)
    console.info(
      JSON.stringify({
        level: 'info',
        event: 'account_deletion_subscription_ended',
        userId,
        customerId:
          typeof current.customer === 'string'
            ? current.customer
            : current.customer.id,
        subscriptionId
      })
    )
  } catch (error) {
    // O Stripe respondeu que a assinatura não existe (apagada no painel, ou
    // id de outra conta do Stripe): não há o que encerrar nem o que cobrar.
    // Travar aqui deixaria o dono sem nunca conseguir excluir a conta.
    if ((error as { code?: string }).code === 'resource_missing') {
      console.info(
        JSON.stringify({
          level: 'info',
          event: 'account_deletion_subscription_missing',
          userId,
          subscriptionId
        })
      )
      return
    }
    logBillingError('account_deletion_subscription_cancel_failed', {
      userId,
      subscriptionId,
      message: error instanceof Error ? error.message : String(error)
    })
    throw new APIError('SERVICE_UNAVAILABLE', {
      message:
        'Não foi possível encerrar a assinatura agora, e a conta não foi excluída. Tente de novo em instantes.',
      code: 'SUBSCRIPTION_CANCEL_FAILED'
    })
  }
}

/**
 * Depois de apagar a conta: a linha que o plugin do Stripe guarda da
 * assinatura sai junto. `stripe_subscription` não tem FK para `user`, e
 * ficaria com o id do dono e o do cliente do Stripe de quem foi apagado.
 */
export async function deleteStripeSubscriptionOf(userId: string) {
  await db
    .delete(stripeSubscription)
    .where(eq(stripeSubscription.referenceId, userId))
}
