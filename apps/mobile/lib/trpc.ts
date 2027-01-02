import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  createTRPCClient,
  httpBatchLink,
  httpBatchStreamLink,
  splitLink
} from '@trpc/client'
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query'
import { fetch as streamFetch } from 'expo/fetch'
import { authClient } from './auth-client'
import { env } from './env'
import { fetchWithin } from './fetch-within'
import { queryClient } from './query-client'
import { AUTH_TIMEOUT_MS } from './stored-session'

export { queryClient }

// Só o TIPO do router atravessa a fronteira (`import type`): nenhum código de
// servidor entra no bundle do app.
const url = `${env.EXPO_PUBLIC_SERVER_URL}/api/trpc`
// A sessão do app vive no SecureStore, não em cookie do sistema: o cliente do
// better-auth devolve o cabeçalho pronto.
// `x-onside-client`: o servidor só põe o app no teste A × C do recomendador
// (`packages/api/src/lib/client-app.ts`); o web fica no controle.
const headers = () => {
  const cookie = authClient.getCookie()
  return {
    'x-onside-client': 'app',
    ...(cookie ? { Cookie: cookie } : {})
  }
}

const readFetch = fetchWithin(fetch, AUTH_TIMEOUT_MS)

export const trpcClient = createTRPCClient<AppRouter>({
  links: [
    splitLink({
      // O chat da IA (R24) chega em eventos, um a um: o `fetch` do React
      // Native só entrega o corpo no fim, o de `expo/fetch` lê em fluxo.
      condition: (op) => op.path === 'ai.converse',
      true: httpBatchStreamLink({
        url,
        fetch: (input, options) =>
          streamFetch(String(input), { ...options, credentials: 'omit' }),
        headers
      }),
      // Leitura sem resposta desiste no teto das telas de conta. Mutation não:
      // parar de esperar não desfaz o que o servidor já gravou, e a pessoa
      // mandaria de novo.
      false: httpBatchLink({
        url,
        fetch: (input, options) =>
          (options?.method === 'GET' ? readFetch : fetch)(input, {
            ...options,
            credentials: 'omit'
          }),
        headers
      })
    })
  ]
})

export const trpc = createTRPCOptionsProxy<AppRouter>({
  client: trpcClient,
  queryClient
})

// Muda pouco e só pela própria pessoa (cuja mutation vence o cache, ver
// `lib/query-client.ts`) ou pela equipe: 5 min sem buscar de novo.
for (const rare of [
  trpc.pubs.getSports,
  trpc.pubs.getTeamsBySport,
  trpc.pubs.getMyCity,
  trpc.pubs.getMyPreferences,
  trpc.pubs.getMyTeams,
  trpc.friends.me,
  trpc.appConfig.getPublic
])
  queryClient.setQueryDefaults(rare.queryKey(), { staleTime: 5 * 60_000 })
