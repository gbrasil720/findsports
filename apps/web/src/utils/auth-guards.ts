import { isTransientError } from '@findsports_oficial/api/lib/transient-error'
import type { auth } from '@findsports_oficial/auth'
import { impersonationModeFrom } from '@findsports_oficial/auth/impersonation-mode'
import { redirect } from '@tanstack/react-router'
import {
  acaoPulaOnboarding,
  contaNovaPodeVer,
  temAcao
} from '../components/torcedor/acao'
import { getCallbackUrl } from './callback-url'

export type AuthSession = ReturnType<typeof toClientSession>

/**
 * A tela "no ar" do fim do cadastro do bar (WEB-501): a única `/onboarding/*`
 * aberta a quem já concluiu. O resto do onboarding manda o bar pronto embora.
 */
export const PUB_LIVE_PATH = '/onboarding/pub/no-ar'

const AUTHENTICATED_PREFIXES = [
  '/admin',
  '/plan',
  // `start_url` do PWA: abrir o ícone da tela inicial sem sessão tem que cair
  // no login, e não numa tela em branco.
  '/app',
  // O onboarding de torcedor chama `pubs.getSports` e `onboarding.completeFan`,
  // ambos protegidos — visitante precisa criar sessão antes de entrar.
  '/onboarding/fan'
] as const

/**
 * Ver sem login, agir com login (dono, 05/11/2026): o Explorar do torcedor
 * (`/dashboard`) abre para visitante; as telas de baixo dele (Meus jogos,
 * Seus bares, perfil, preferências) são da conta.
 */
export const FAN_EXPLORE_PATH = '/dashboard'

export function requiresAuthentication(pathname: string) {
  if (pathname.startsWith(`${FAN_EXPLORE_PATH}/`)) return true
  return AUTHENTICATED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

export function applyAuthGuards(
  session: AuthSession,
  pathname: string,
  search: Record<string, unknown> = {},
  href = pathname,
  origin?: string
) {
  // Unknown URLs stay public so the 404 page can render for visitors.
  // /onboarding/pub stays public — o rascunho pré-cadastro depende do fluxo
  // de verificação de e-mail, que precisa funcionar antes da sessão existir.
  // WEB-210: `href` relativo (caminho + query) volta como destino do login;
  // `getCallbackUrl` só aceita mesma origem. WEB-473: `origin` é a do router
  // (no SSR, a da requisição), como no `useCallbackUrl` do WEB-472; sem ela o
  // servidor recusava o `callbackUrl` absoluto de mesma origem.
  // WEB-383: o Houdini tem portão próprio (`lib/houdini-gate`), que vale
  // também para sessão impersonada de conta sem onboarding.
  if (pathname === '/houdini' || pathname.startsWith('/houdini/')) return

  if (!session && requiresAuthentication(pathname)) {
    throw redirect({ to: '/login', search: { callbackUrl: href } })
  }

  if (!session) return

  // O callback precisa finalizar o login e, para bares, consumir o rascunho
  // do onboarding antes que o guard encaminhe para a rota seguinte.
  if (pathname.startsWith('/verify-email')) return

  // WEB-53: recuperação de senha tem que abrir mesmo com cookie de sessão no
  // navegador — é justamente o caso de quem esqueceu a senha numa aba antiga,
  // ou de quem clica no link do e-mail logado em outra conta. Sem isto, o
  // guard abaixo mandaria essa pessoa para o onboarding e o link do e-mail
  // seria consumido sem redefinir nada.
  if (
    pathname.startsWith('/forgot-password') ||
    pathname.startsWith('/reset-password')
  ) {
    return
  }

  if (!session.user.onboardingCompleted) {
    const onboardingRoute =
      session.user.role === 'pub' ? '/onboarding/pub' : '/onboarding/fan'

    if (!pathname.startsWith(onboardingRoute)) {
      const entrada = pathname === '/login' || pathname === '/signup'
      const destino = entrada ? getCallbackUrl(href, origin) : href
      // Conta nova por uma ação (`?acao=`, `components/torcedor/acao.ts`): a
      // ação é concluída primeiro e as preferências vêm depois, no card e na
      // tela curta (`/dashboard/bem-vindo`).
      if (session.user.role !== 'pub') {
        if (entrada && acaoPulaOnboarding(destino))
          throw redirect({ to: destino })
        if (!entrada && contaNovaPodeVer(pathname, href)) return
      }
      // A do app ("Me avise") atravessa o onboarding e volta concluída.
      throw redirect({
        to: onboardingRoute,
        ...(session.user.role !== 'pub' && temAcao(destino)
          ? { search: { callbackUrl: destino } }
          : {})
      })
    }
    return
  }

  if (pathname.startsWith('/onboarding') && pathname !== PUB_LIVE_PATH) {
    throw redirect({
      to: session.user.role === 'pub' ? '/plan' : '/dashboard'
    })
  }

  // WEB-278: quem já tem sessão não vê o formulário de login nem o de
  // cadastro; segue para o destino que a URL levava. `/dashboard` é o padrão
  // de `getCallbackUrl`, e o guard abaixo leva o bar à casa dele.
  if (pathname === '/login' || pathname === '/signup') {
    throw redirect({ to: getCallbackUrl(href, origin) })
  }

  // Landing é exclusiva para visitantes — sessão pronta vai para a superfície do papel.
  // Admin permanece na landing.
  // `String()`: o router faz JSON.parse da query, e `/?public=1` digitado
  // chega como número; só o link interno (`search={{ public: '1' }}`) é string.
  if (pathname === '/' && String(search.public) !== '1') {
    if (session.user.role === 'fan') {
      throw redirect({ to: '/dashboard' })
    }
    if (session.user.role === 'pub') {
      throw redirect({ to: '/admin' })
    }
  }

  // Fan tentando acessar área do bar
  if (session.user.role === 'fan' && pathname.startsWith('/admin')) {
    throw redirect({ to: '/dashboard' })
  }

  // Bar tentando acessar área do fan
  if (session.user.role === 'pub' && pathname.startsWith('/dashboard')) {
    throw redirect({ to: '/admin' })
  }

  // Admin navega pelo app como qualquer conta: a busca do /dashboard é a casa
  // dele aqui. O Houdini só abre quando pedido (link, `callbackUrl`); mandar
  // para lá a cada rota deixava o admin sem home nem dashboard.

  // /plan é exclusivo para pub — fan vai pro dashboard, não autenticado vai pro sign-in
  if (pathname.startsWith('/plan') && session.user.role !== 'pub') {
    throw redirect({ to: '/dashboard' })
  }
}

export type SessionLocation = {
  pathname: string
  searchStr: string
  hash: string
}

/**
 * Se a sessão conferida em `previous` ainda vale para `next` sem nova ida ao
 * servidor. Só a troca de hash — as abas do /admin — reaproveita (WEB-140):
 * com path e query iguais o guard decide igual, e sign-out e login sempre
 * trocam o path. A mesma URL de novo (`router.invalidate`, clique repetido)
 * confere outra vez.
 */
export function isHashOnlyChange(
  previous: SessionLocation,
  next: SessionLocation
) {
  return (
    previous.pathname === next.pathname &&
    previous.searchStr === next.searchStr &&
    previous.hash !== next.hash
  )
}

/** Quanto a sessão de admin conferida vale entre as telas do Houdini. */
export const HOUDINI_SESSION_REUSE_MS = 60_000

/**
 * Troca de tela dentro do Houdini sem ir ao servidor pela sessão: só a de
 * admin com 2FA, fora da pele de alguém, conferida há menos de 60 s, o mesmo
 * prazo do cache do cookie no servidor. A mesma URL de novo
 * (`router.invalidate` depois de ligar o 2FA) confere outra vez. Ela só
 * decide a casca: todo dado passa pelo `adminProcedure`.
 */
export function reusesHoudiniSession(
  last:
    | { location: SessionLocation; session: AuthSession; at?: number }
    | undefined,
  next: SessionLocation,
  now = Date.now()
) {
  const session = last?.session
  if (!last?.at || !session) return false
  if (now - last.at >= HOUDINI_SESSION_REUSE_MS) return false
  if (session.user.role !== 'admin' || session.user.twoFactorEnabled !== true)
    return false
  if (session.session.impersonatedBy) return false
  const inside = (path: string) =>
    path === '/houdini' || path.startsWith('/houdini/')
  if (!inside(last.location.pathname) || !inside(next.pathname)) return false
  return (
    last.location.pathname !== next.pathname ||
    last.location.searchStr !== next.searchStr
  )
}

/**
 * A sessão da navegação quando `getSession` falhou (WEB-470). Falha
 * passageira (sem rede, 5xx) fica com a última sessão conferida nesta aba,
 * em vez de levar a troca de tela para a página de erro. Ela só decide a
 * rota: os dados continuam pedindo o cookie ao servidor. Sem sessão
 * conferida (aba nova, depois de sair) ou com recusa do servidor, o erro
 * segue.
 */
export function sessionAfterFailure(
  error: unknown,
  last: { session: AuthSession } | undefined
): AuthSession {
  if (!last || !isTransientError(error)) throw error
  return last.session
}

/**
 * A sessão que sai do servidor. O `authMiddleware` devolve este contexto às
 * server functions e ao cliente — no SSR, serializado no HTML da página —, então só
 * passa o que o cliente usa. `token` é o valor do cookie httpOnly (WEB-149).
 */
export function toClientSession(
  session: Awaited<ReturnType<typeof auth.api.getSession>>,
  headers?: Headers
) {
  if (!session) return null
  const { id, userId, expiresAt, createdAt, updatedAt, impersonatedBy } =
    session.session
  return {
    user: session.user,
    session: {
      id,
      userId,
      expiresAt,
      createdAt,
      updatedAt,
      impersonatedBy,
      // WEB-390: o modo da pele, para a faixa; quem trava é o servidor.
      impersonationMode: impersonatedBy
        ? impersonationModeFrom(headers?.get('cookie'), id)
        : null
    }
  }
}
