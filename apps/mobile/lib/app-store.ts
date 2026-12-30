import { requireOptionalNativeModule } from 'expo'
import { Linking, Platform } from 'react-native'
import { onAccountGone } from './auth-client'
import type { Plan } from './owner'

/*
 * A compra do plano pela App Store (WEB-475), pelo Superwall: o paywall é
 * `superwall/paywalls/fim-do-teste`, e a assinatura chega ao servidor pelo
 * webhook dele (`packages/auth/src/app-store-webhook.ts`), nunca pelo app.
 *
 * O SDK só sobe quando o dono abre o plano com o bar fora do ar: torcedor e bar
 * no teste nunca falam com o Superwall. Só no iPhone, e só em build: no Expo Go
 * o módulo não existe e a tela nativa fica no lugar.
 */

/** O gatilho da campanha no Superwall. */
const PLACEMENT = 'plan_ended'
/** Chave pública do app iOS no Superwall: vai no bundle, não é segredo. */
const API_KEY = 'pk_9Sj4neTgPM7rIWlQ1oc-T'
/** O SDK só responde depois de baixar a configuração: sem rede, não espera. */
const START_TIMEOUT_MS = 10_000

export const SELLS_IN_APP =
  Platform.OS === 'ios' && requireOptionalNativeModule('SuperwallExpo') !== null

export type PaywallParams = {
  bar_name: string
  reason: 'trial_ended' | 'ended' | 'no_trial'
  indicated_plan: Plan
  /** O que a pessoa marcou na tela nativa: o paywall abre nele. */
  picked_plan?: Plan
  founder: boolean
}

/**
 * `bought`: a Apple confirmou (compra, ou assinatura que esta conta da Apple já
 * tem), falta o webhook. `closed`: fechou sem comprar. `unavailable`: o paywall
 * não abriu.
 */
export type PaywallOutcome = 'bought' | 'closed' | 'unavailable'

type Compat = typeof import('expo-superwall/compat')
type Store = { sdk: Compat; superwall: Compat['default']['shared'] }
let started: Promise<Store> | null = null
/** Sobe a cada conta que sai do aparelho. */
let accounts = 0

function start() {
  // `import()`, não `require`: o pacote só publica a entrada `import`.
  started ??= import('expo-superwall/compat').then(async (sdk) => ({
    sdk,
    superwall: await sdk.default.configure({ apiKey: API_KEY })
  }))
  // Falha não fica guardada: a próxima tentativa começa de novo.
  started.catch(() => {
    started = null
  })
  return started
}

/**
 * Abre o paywall. O dono vai identificado pelo id do bar: é um UUID, vira o
 * `appAccountToken` da Apple e volta no webhook, que acha o bar por ele.
 */
export async function openPaywall(
  barId: string,
  params: PaywallParams
): Promise<PaywallOutcome> {
  if (!SELLS_IN_APP) return 'unavailable'
  const account = accounts
  try {
    const { sdk, superwall } = await Promise.race([
      start(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), START_TIMEOUT_MS)
      )
    ])
    // A conta saiu durante a espera: a compra iria para o bar dela.
    if (account !== accounts) return 'unavailable'
    await superwall.identify({ userId: barId })
    if (account !== accounts) {
      await superwall.reset()
      return 'unavailable'
    }
    const outcome = await new Promise<PaywallOutcome>((resolve, reject) => {
      const handler = new sdk.PaywallPresentationHandler()
      handler.onDismiss((info, result) =>
        resolve(
          result.type !== 'declined'
            ? 'bought'
            : // Só o X da pessoa é recusa. Página que não carregou também chega
              // como `declined`, com outro motivo.
              info.closeReason === sdk.PaywallCloseReason.ManualClose
              ? 'closed'
              : 'unavailable'
        )
      )
      handler.onError(() => resolve('unavailable'))
      handler.onSkip(() => resolve('unavailable'))
      superwall
        .register({ placement: PLACEMENT, params, handler })
        .catch(reject)
    })
    if (outcome !== 'unavailable') return outcome
    // Quem já assina não vê o paywall: o servidor é que ainda não sabe.
    const status = await superwall.getSubscriptionStatus()
    return status.status === 'ACTIVE' ? 'bought' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

/** As assinaturas da pessoa na App Store: é lá que se troca e se cancela. */
export const openStoreSubscriptions = () =>
  Linking.openURL('https://apps.apple.com/account/subscriptions').catch(
    () => {}
  )

// A conta saiu: a próxima compra não pode ir para o bar anterior.
onAccountGone(() => {
  accounts += 1
  started?.then(({ superwall }) => superwall.reset()).catch(() => {})
})
