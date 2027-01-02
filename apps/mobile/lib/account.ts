import { useGlobalSearchParams, useRouter, useSegments } from 'expo-router'
import { useEffect } from 'react'
import { Alert } from 'react-native'
import {
  accountKind,
  devScreenOpen,
  leavesRoute,
  needsAccount
} from './account-role'
import {
  authClient,
  hasRestorableSession,
  readStoredRole,
  useAccountWithoutData,
  useVisitor
} from './auth-client'
import { readTodayCode } from './maintenance'
import { type Acao, savePending } from './pending-action'
import { startOver } from './start-over'
import { isSignedOut } from './stored-session'

/**
 * Ver sem conta, agir com conta (rodadas 1 e 2 do redesign, como o web do
 * torcedor): o app abre no Explorar para quem não entrou. As consultas só do
 * torcedor esperam por `useFan()`; o que grava passa por `useWithAccount()`.
 */
export function useFan() {
  return useAccountKind() === 'fan'
}

/**
 * Torcedor, bar ou nenhum. Com a sessão, o papel dela; na conta no aparelho
 * sem resposta do servidor (WEB-538), o da última sessão boa, guardado: o
 * torcedor segue como conta (as leituras rodam e caem no erro de cada tela,
 * nada chama para entrar) e o bar não vira torcedor. Regra em
 * `lib/account-role.ts`.
 */
export function useAccountKind() {
  const role = authClient.useSession().data?.user.role
  const withoutData = useAccountWithoutData()
  return accountKind(role, withoutData ? readStoredRole() : null, withoutData)
}

/**
 * A conta abriu uma tela que não é do papel dela (link direto, recarga): volta
 * à abertura, que leva à área certa, ou mostra o "Sinal caiu" na conta sem
 * dados até a sessão chegar. Sem conta, a tela que só existe com ela
 * (Conquistas, Avisos, a medalha) leva ao menu Você, com "Sua conta guarda
 * tudo", em vez do erro do servidor. Montado uma vez, na raiz.
 */
export function useOfflineRouteGuard() {
  const kind = useAccountKind()
  const withoutData = useAccountWithoutData()
  const segments: string[] = useSegments()
  const router = useRouter()
  const { eventId, dubla, estado } = useGlobalSearchParams<{
    eventId?: string
    dubla?: string
    estado?: string
  }>()
  const session = authClient.useSession()
  const admin = session.data?.user.role === 'admin'
  const leave = leavesRoute(kind, withoutData, segments[0], admin)
  useEffect(() => {
    if (leave) startOver('/')
  }, [leave])
  const visitor = useVisitor()
  // O código guardado vale até o servidor dizer que não há sessão: aí ele é
  // apagado (`useKeepTodayCode`, a mesma condição), e a pessoa é visitante
  // como as outras.
  const codeOnDevice =
    visitor &&
    !isSignedOut(session) &&
    segments[0] === 'codigo' &&
    readTodayCode(undefined)?.eventId === eventId
  // A rota entra na dependência: de uma tela só com conta para outra (sair
  // da conta nas Configurações abertas por cima do pós-jogo), o guarda roda
  // de novo.
  // Partida com o cookie vencido e a sessão guardada: a primeira leitura que
  // falhar sem resposta a adota (WEB-538). Até ela terminar, a tela fica;
  // mandar ao menu antes perderia a tela que a conta volta a abrir.
  const restoring = session.isPending && hasRestorableSession()
  const toMenu =
    visitor &&
    !restoring &&
    needsAccount(segments, codeOnDevice) &&
    !devScreenOpen(segments[0], { dubla, estado }, __DEV__)
      ? segments.join('/')
      : ''
  useEffect(() => {
    if (!toMenu) return
    // Seus bares e a agenda são abas irmãs do Você: troca de aba, não volta
    // na pilha.
    if (toMenu === '(fan)/favoritos' || toMenu === '(fan)/agenda')
      router.navigate('/voce')
    else router.dismissTo('/voce')
  }, [toMenu, router])
}

/**
 * Roda a ação com conta de torcedor; sem ela, abre a folha de entrar com o
 * contexto (o bar, o jogo, o que pedia conta) e guarda a ação, que sai feita
 * quando a conta existir (`lib/pending-action.ts`). Conta de bar vê por que não
 * dá, como no web.
 */
export function useWithAccount() {
  const kind = useAccountKind()
  const offline = useAccountWithoutData()
  const router = useRouter()
  return (action: () => void, acao: Acao = { kind: 'conta', what: '' }) => {
    // A conta está no aparelho, só o servidor não respondeu (WEB-538): pedir
    // para entrar diria que ela saiu.
    if (offline)
      return Alert.alert(
        'Sem conexão',
        'Sua conta continua aqui. Tente de novo quando a rede voltar.'
      )
    if (kind === 'fan') return action()
    // O dono do bar já entrou: a folha de entrar diria o contrário.
    if (kind === 'pub')
      return Alert.alert(
        'Conta de bar',
        'Só conta de torcedor marca presença, salva bares e liga avisos.'
      )
    savePending(acao)
    router.push({
      pathname: '/entrar',
      params: {
        acao: acao.kind,
        ...('barId' in acao ? { bar: acao.barId } : {}),
        ...('eventId' in acao ? { jogo: acao.eventId } : {}),
        ...(acao.kind === 'conta' && acao.what ? { item: acao.what } : {})
      }
    })
  }
}
