import { getErrorStatus } from '@findsports_oficial/api/lib/transient-error'

/*
 * O papel da conta (torcedor ou bar) quando o servidor não responde
 * (WEB-538). Puro: o teste roda sem o cliente do better-auth.
 *
 * O papel só vem do servidor, na sessão. Na conta sem dados
 * (`accountWithoutData`, `lib/stored-session.ts`) não há sessão: vale o
 * papel da última sessão boa, guardado no aparelho. Sem papel guardado
 * (instalação de antes da regra que nunca leu a sessão depois de atualizar)
 * o app não chuta: nenhuma tela de torcedor nem de bar, só a abertura com o
 * "Sinal caiu" até a sessão chegar.
 */

export type AccountKind = 'fan' | 'pub'

const isKind = (role: unknown): role is AccountKind =>
  role === 'fan' || role === 'pub'

/**
 * Admin usa o app como torcedor e abre todas as telas (dono, 07/12/2026).
 * O servidor faz o mesmo (`actsAsFan`).
 */
export const appRole = (role: unknown) => (role === 'admin' ? 'fan' : role)

/** Torcedor, bar, ou nenhum dos dois (visitante, ou papel desconhecido). */
export function accountKind(
  sessionRole: unknown,
  storedRole: string | null,
  withoutData: boolean
): AccountKind | null {
  const role = appRole(sessionRole)
  if (isKind(role)) return role
  return withoutData && isKind(storedRole) ? storedRole : null
}

type SessionState = {
  data: { user?: { role?: unknown } } | null
  error: unknown
  isPending: boolean
  isRefetching?: boolean
}

/**
 * O que gravar no aparelho a cada mudança da sessão: o papel (sessão boa),
 * `null` para apagar (o servidor tirou da conta: 401, ou 200 sem sessão) ou
 * `undefined` para deixar como está (lendo, ou falha sem resposta).
 */
export function roleToStore(
  state: SessionState
): AccountKind | null | undefined {
  if (state.data) {
    const role = appRole(state.data.user?.role)
    return isKind(role) ? role : null
  }
  if (state.isPending || state.isRefetching) return undefined
  if (!state.error || getErrorStatus(state.error) === 401) return null
  return undefined
}

// Telas do dono do bar, fora do grupo `(bar)`.
const OWNER = new Set([
  '(bar)',
  'validar-codigo',
  'quem-vai',
  'comanda',
  'desempenho',
  'meu-espaco',
  'fotos-do-bar',
  'plano',
  'configuracoes-bar',
  'cadastro-bar',
  'jogo-no-ar',
  'completar-perfil',
  'rotina',
  'plano-do-teste',
  'perfil-completo',
  'novo-jogo'
])

// Telas dos dois papéis (a página do bar, a conta, o que é avulso) e as de
// entrar. O resto é do torcedor: tela nova cai lá sem ninguém lembrar.
const SHARED = new Set([
  'bar',
  'foto',
  'fotos',
  'configuracoes',
  'senha',
  'duas-etapas',
  'aparelhos',
  'legal',
  '+not-found',
  'dev',
  'manutencao',
  'entrar',
  'sign-in',
  'sign-up',
  'profile',
  'verify-email',
  'forgot-password',
  'reset-sent',
  'two-factor',
  'verified'
])

/**
 * A conta abriu (link direto, recarga, notificação) uma tela que não é do
 * papel dela? Volta à abertura, que leva à área certa (com a sessão) ou mostra
 * o "Sinal caiu" até ela chegar (conta sem dados). Visitante vê as telas do
 * torcedor, como sempre. `segment` é o primeiro de `useSegments()`.
 */
export function leavesRoute(
  kind: AccountKind | null,
  withoutData: boolean,
  segment: string | undefined,
  admin = false
): boolean {
  if (admin) return false
  if (!segment || SHARED.has(segment)) return false
  if (!kind && !withoutData) return false
  return (OWNER.has(segment) ? 'pub' : 'fan') !== kind
}

// Telas que só existem com conta, fora da pilha do Você. As da conta
// (Configurações e o que abre dela) também são do bar: aqui só o visitante sai.
const ACCOUNT = new Set([
  'conquista',
  'amigo',
  'amigos-busca',
  'contatos',
  'avisos',
  'nivel',
  'pos-jogo',
  'meu-codigo',
  'bares-pra-voce',
  'por-que',
  'busca-ia',
  'configuracoes',
  'aparelhos',
  'senha',
  'duas-etapas',
  'entrar-na-pele'
])

/**
 * A tela só existe com conta? Toda tela da pilha do Você (menos o menu, que
 * tem o cartão "Sua conta guarda tudo"), a aba Seus bares (pela barra, ela já
 * abre a folha de entrar; por link, carregava sem fim) e as de `ACCOUNT`. O código do balcão
 * também, menos quando ele está guardado no aparelho (`codeOnDevice`): sem
 * resposta do servidor e com o cookie vencido, ele ainda abre no balcão
 * (WEB-466). `segments` é o de `useSegments()`.
 */
export function needsAccount(
  segments: readonly string[],
  codeOnDevice = false
): boolean {
  const [root = '', tab, screen] = segments
  if (root === '(fan)')
    return (tab === 'voce' && Boolean(screen)) || tab === 'favoritos'
  if (root === 'codigo') return !codeOnDevice
  return ACCOUNT.has(root)
}

/**
 * Navegador DEV (só em `__DEV__`, `dev`): o dublê da busca com IA
 * (`busca-ia?dubla=`) e os estados de Bares pra você (`?estado=`) abrem sem
 * conta, para conferir o desenho. Em produção `dev` é falso e nada muda.
 */
export function devScreenOpen(
  root: string | undefined,
  params: { dubla?: string; estado?: string },
  dev: boolean
): boolean {
  if (!dev) return false
  if (root === 'busca-ia') return Boolean(params.dubla)
  return root === 'bares-pra-voce' && Boolean(params.estado)
}
