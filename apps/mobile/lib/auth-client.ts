import {
  expoClient,
  getSetCookie,
  storageAdapter
} from '@better-auth/expo/client'
import {
  adminClient,
  inferAdditionalFields,
  twoFactorClient
} from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'
import Constants from 'expo-constants'
import * as SecureStore from 'expo-secure-store'
import { useRef } from 'react'
import { roleToStore } from './account-role'
import { forgetOpenConversation, setAiRecentsAccount } from './ai-recents'
import { settleAuth } from './auth-attempt'
import { env } from './env'
import { queryClient } from './query-client'
import {
  accountWithoutData,
  authFetch,
  cacheOwner,
  isVisitor,
  restorable,
  sessionAccount,
  sessionStep,
  type sessionToKeep
} from './stored-session'

// O mesmo better-auth do web, em `<servidor>/api/auth`. No app não há cookie
// de navegador: o plugin do Expo guarda a sessão no SecureStore e a repassa
// em cada chamada (ver `lib/trpc.ts`).
const scheme = Constants.expoConfig?.scheme as string

let refusedListener = (_error: unknown) => {}
/** Quem ouve as recusas do better-auth: só a pele (`lib/skin.ts`). */
export const onAuthRefused = (listener: typeof refusedListener) => {
  refusedListener = listener
}

export const authClient = createAuthClient({
  baseURL: env.EXPO_PUBLIC_SERVER_URL,
  // Portal de Wi-Fi e servidor mudo viram falha de rede, em toda rota
  // (`authFetch`, em `lib/stored-session.ts`).
  fetchOptions: {
    customFetchImpl: authFetch(),
    onError: ({ error }) => refusedListener(error)
  },
  plugins: [
    expoClient({
      scheme,
      storagePrefix: scheme,
      storage: SecureStore
    }),
    // O papel vai no cadastro (`fan` ou `pub`, ver `allow-role-on-signup` no
    // servidor).
    inferAdditionalFields({
      user: {
        role: { type: 'string', required: false },
        onboardingCompleted: { type: 'boolean', required: false },
        // Raio da busca do Explorar, escolhido no onboarding.
        searchRadiusKm: { type: 'number', required: false }
      }
    }),
    twoFactorClient(),
    // Entrar na pele (`lib/skin.ts`).
    adminClient()
  ]
})

// Leitura da sessão que falhou sem o servidor responder (sem rede, 5xx): fica
// a guardada no aparelho, mesmo vencida, em vez de virar visitante. A regra e
// o porquê estão em `lib/stored-session.ts`; todas as telas leem por aqui, pelo
// `useSession` (`app/index.tsx`, a aba Você, `useFan`, `useWithAccount`).
// Pelo `storageAdapter`, como o plugin: sessão grande vai em pedaços.
const storage = storageAdapter(SecureStore)
const sessionKey = `${scheme}_session_data`
export const sessionAtom = authClient.$store.atoms.session
let restored: ReturnType<typeof sessionToKeep> = null
sessionAtom.listen((state) => {
  const step = sessionStep(state, storage.getItem(sessionKey), restored)
  restored = step.restored
  // O mesmo que o plugin grava ao sair (`clearSessionCache`).
  if (step.clearCache) storage.setItem(sessionKey, '{}')
  if (step.set !== undefined) sessionAtom.set({ ...state, data: step.set })
})

// O papel da última sessão boa (torcedor ou bar), para a conta sem dados
// saber de quem são as telas (WEB-538, `lib/account-role.ts`). Sai com a
// conta: 401, ou o servidor sem sessão.
const ROLE_KEY = 'onside.papel'
sessionAtom.subscribe((state) => {
  const role = roleToStore(state)
  if (role === undefined || role === SecureStore.getItem(ROLE_KEY)) return
  ;(role
    ? SecureStore.setItemAsync(ROLE_KEY, role)
    : SecureStore.deleteItemAsync(ROLE_KEY)
  ).catch(() => {})
})

// O que o aparelho guarda da conta sai com ela, inteiro, uma vez: sair,
// sessão revogada, conta excluída, outra conta pelo link do e-mail ou pelo
// 2FA (`cacheOwner`, em `lib/stored-session.ts`; lendo, numa queda e na conta
// sem dados, fica). Sem isso, quem pegasse o aparelho via as respostas da
// conta anterior (os bares salvos atrás do menu Você). O código guardado tem
// a própria saída (`useKeepTodayCode`), as conversas da IA ficam para a dona
// voltar (`lib/ai-recents.ts`), e o resto do aparelho (filtros, atalhos,
// cidade sem conta, buscas recentes, avisos lidos) é do aparelho, não da conta.
const goneListeners = new Set<() => void>()
/** Roda `listener` quando a conta sai do aparelho. Devolve o cancelamento. */
export function onAccountGone(listener: () => void) {
  goneListeners.add(listener)
  return () => {
    goneListeners.delete(listener)
  }
}
// Saiu de uso: o dono das conversas da IA vai no arquivo delas.
SecureStore.deleteItemAsync('onside.dono').catch(() => {})
let generation = 0
/**
 * Sobe cada vez que a conta sai do aparelho. Mutation otimista guarda a de
 * quando começou (`onMutate`) e só desfaz no `onError` se for a mesma: a
 * resposta que falha depois da saída não grava a conta anterior de volta.
 */
export const accountGeneration = () => generation
let cacheOf: string | null = null
sessionAtom.subscribe((state) => {
  setAiRecentsAccount(sessionAccount(state))
  const step = cacheOwner(state, cacheOf)
  cacheOf = step.owner
  if (!step.forget) return
  forgetOpenConversation()
  generation++
  // Antes de apagar: o mutation cache também guarda o que foi mandado.
  queryClient.getMutationCache().clear()
  // A tela à vista volta ao começo (sem dado) e busca de novo; o resto sai.
  queryClient.removeQueries({ type: 'inactive' })
  queryClient.resetQueries()
  for (const listener of goneListeners) listener()
})

/** O papel guardado da última sessão boa (`fan`, `pub`) ou `null`. */
export const readStoredRole = () => SecureStore.getItem(ROLE_KEY)

const cookieKey = `${scheme}_cookie`
/** Os cookies guardados pelo plugin, em JSON (`{ "<nome>": { value, expires } }`). */
export const readCookies = () => storage.getItem(cookieKey)
export const writeCookies = (raw: string) => storage.setItem(cookieKey, raw)

/**
 * Adota a sessão que volta pelo link do e-mail de confirmação. O link abre no
 * navegador; o servidor confirma, entra e redireciona para o app com o
 * `Set-Cookie` no parâmetro `cookie` (plugin `expo()`, rota `/verify-email`).
 * O cliente só faz isso sozinho no login social, então aqui é à mão, na mesma
 * chave e no mesmo formato que ele usa.
 */
export async function adoptSessionCookie(setCookie: string) {
  const key = `${scheme}_cookie`
  await storage.setItem(
    key,
    getSetCookie(setCookie, storage.getItem(key) ?? undefined)
  )
  authClient.$store.notify('$sessionSignal')
}

/**
 * Há sessão guardada no aparelho? Lido direto do SecureStore (síncrono): na
 * partida o `getCookie()` do cliente ainda pode estar vazio.
 */
export const hasStoredSession = () =>
  Boolean(SecureStore.getItem(`${scheme}_cookie`))

/**
 * A conta está no aparelho (cookie de sessão válido), mas a sessão não veio
 * porque o servidor não respondeu e não há dados guardados para mostrar. As
 * telas tratam como conta sem dados ("Sinal caiu"), nunca como visitante;
 * a regra está em `lib/stored-session.ts`. A biblioteca relê a sessão no
 * primeiro plano e com a rede de volta.
 */
export function useAccountWithoutData() {
  const state = authClient.useSession()
  const before = useRef(false)
  before.current = accountWithoutData(
    state,
    storage.getItem(`${scheme}_cookie`),
    before.current
  )
  return before.current
}

/** Não há conta no aparelho (`isVisitor`, `lib/stored-session.ts`). */
/**
 * Há sessão guardada que a primeira leitura, se falhar sem resposta, adota:
 * até ela terminar, o cookie vencido ainda não faz visitante.
 */
export const hasRestorableSession = () =>
  restorable(storage.getItem(sessionKey))

export const useVisitor = () =>
  isVisitor(authClient.useSession(), storage.getItem(`${scheme}_cookie`))

/**
 * Relê a sessão do banco. O servidor guarda a sessão num cookie por 60 s, e o
 * onboarding grava `onboardingCompleted` por fora do better-auth: sem
 * descartar o cache, o app continuaria vendo o onboarding como pendente. É o
 * `refreshSessionCache` do web.
 */
export async function refreshSession() {
  // Corpo `{}`: sem JSON o servidor recusa com 415.
  await authClient
    .$fetch('/expire-session-cache', { method: 'POST', body: {} })
    .catch(() => {})
  // Sem rede o cliente lança: quem chamou já gravou o que queria, e a
  // releitura do `useSession` (sinal abaixo, primeiro plano, rede de volta)
  // traz a sessão nova quando o servidor responder.
  await authClient
    .getSession({ query: { disableCookieCache: true } })
    .catch(() => {})
  authClient.$store.notify('$sessionSignal')
  // Nome, foto e raio mudam por aqui, fora das mutations do tRPC: o cache
  // vence do mesmo jeito (ver `lib/query-client.ts`).
  queryClient.invalidateQueries({ refetchType: 'none' })
}

/**
 * Tira outros aparelhos da conta. Devolve o erro do primeiro que não saiu, ou
 * nulo: sem resposta ele continua conectado, e quem chamou precisa dizer.
 */
export async function revokeSessions(ids: string[]) {
  const results = await Promise.all(
    ids.map((id) =>
      settleAuth(
        authClient.$fetch('/revoke-session-by-id', {
          method: 'POST',
          body: { id }
        })
      )
    )
  )
  return results.find((result) => result.error)?.error ?? null
}
