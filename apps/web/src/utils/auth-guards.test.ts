import { describe, expect, test } from 'bun:test'
import {
  type AuthSession,
  applyAuthGuards,
  isHashOnlyChange,
  PUB_LIVE_PATH,
  requiresAuthentication,
  reusesHoudiniSession,
  sessionAfterFailure,
  toClientSession
} from './auth-guards'

function session(role: 'fan' | 'pub' | 'admin', onboardingCompleted = true) {
  return {
    session: {
      id: 's1',
      userId: 'u1',
      expiresAt: new Date('2030-01-01'),
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      impersonatedBy: null,
      impersonationMode: null
    },
    user: {
      id: 'u1',
      name: 'Torcedor',
      email: 'fan@example.com',
      emailVerified: true,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      role,
      onboardingCompleted,
      searchRadiusKm: 5,
      twoFactorEnabled: false,
      banned: false
    }
  } satisfies NonNullable<AuthSession>
}

describe('requiresAuthentication', () => {
  test('protects known app surfaces and their nested paths', () => {
    expect(requiresAuthentication('/dashboard/profile')).toBe(true)
    expect(requiresAuthentication('/dashboard/games')).toBe(true)
    expect(requiresAuthentication('/admin')).toBe(true)
    expect(requiresAuthentication('/admin/billing')).toBe(true)
    expect(requiresAuthentication('/admin/validate')).toBe(true)
    expect(requiresAuthentication('/plan')).toBe(true)
    expect(requiresAuthentication('/plan/confirmed')).toBe(true)
    expect(requiresAuthentication('/onboarding/fan')).toBe(true)
  })

  test('leaves marketing, auth, pubs, pub onboarding and unknown URLs public', () => {
    expect(requiresAuthentication('/')).toBe(false)
    // Explorar do torcedor: ver sem login (05/11/2026).
    expect(requiresAuthentication('/dashboard')).toBe(false)
    expect(requiresAuthentication('/login')).toBe(false)
    expect(requiresAuthentication('/signup')).toBe(false)
    expect(requiresAuthentication('/pub/abc')).toBe(false)
    // WEB-393: o painel antigo saiu; `/internal` é URL desconhecida, o 404.
    expect(requiresAuthentication('/internal')).toBe(false)
    expect(requiresAuthentication('/verify-email')).toBe(false)
    expect(requiresAuthentication('/forgot-password')).toBe(false)
    expect(requiresAuthentication('/reset-password')).toBe(false)
    expect(requiresAuthentication('/onboarding/pub')).toBe(false)
    expect(requiresAuthentication('/pagina-que-nao-existe')).toBe(false)
    expect(requiresAuthentication('/api/trpc/pubs.list')).toBe(false)
  })
})

describe('applyAuthGuards', () => {
  test('sends visitors on protected routes to login', () => {
    expect(() => applyAuthGuards(null, '/dashboard/games')).toThrow()
    expect(() => applyAuthGuards(null, '/admin')).toThrow()
    expect(() => applyAuthGuards(null, '/dashboard')).not.toThrow()
  })

  // WEB-210: o destino original volta como callbackUrl, com a query.
  test('carries the requested path and query to login as callbackUrl', () => {
    let thrown: unknown
    try {
      applyAuthGuards(null, '/admin', { tab: 'eventos' }, '/admin?tab=eventos')
    } catch (error) {
      thrown = error
    }
    expect(thrown).toMatchObject({
      options: { to: '/login', search: { callbackUrl: '/admin?tab=eventos' } }
    })
  })

  // WEB-278: sessão pronta não fica olhando o formulário de login.
  test('sends signed-in users away from login and signup', () => {
    // O último caso: sem onboarding, o destino continua sendo o onboarding.
    for (const [onboarded, href, to] of [
      [true, '/login', '/dashboard'],
      [true, '/signup', '/dashboard'],
      [true, '/login?callbackUrl=%2Fpub%2Fabc', '/pub/abc'],
      [false, '/login', '/onboarding/fan']
    ] as const) {
      let thrown: unknown
      try {
        applyAuthGuards(
          session('fan', onboarded),
          href.split('?')[0] ?? href,
          {},
          href
        )
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject({ options: { to } })
    }
    expect(() => applyAuthGuards(null, '/login')).not.toThrow()
  })

  test('torcedor sem onboarding com uma ação: ela primeiro, o onboarding depois', () => {
    const bar = '/bar/x-12345678?jogo=1&acao=vou.1'
    const thrownBy = (pathname: string, href: string) => {
      try {
        applyAuthGuards(session('fan', false), pathname, {}, href)
      } catch (error) {
        return error
      }
      return undefined
    }
    // Na página da ação, no card e nas preferências curtas fica.
    expect(thrownBy('/bar/x-12345678', bar)).toBeUndefined()
    expect(
      thrownBy('/dashboard/games', '/dashboard/games?novo=vouc')
    ).toBeUndefined()
    expect(
      thrownBy('/dashboard/bem-vindo', '/dashboard/bem-vindo?feito=fav')
    ).toBeUndefined()
    // Vindo do login ou do cadastro, vai direto à ação.
    expect(
      thrownBy('/login', `/login?callbackUrl=${encodeURIComponent(bar)}`)
    ).toMatchObject({ options: { to: bar } })
    // Sem a ação, o onboarding de 5 passos.
    expect(thrownBy('/dashboard/games', '/dashboard/games')).toMatchObject({
      options: { to: '/onboarding/fan' }
    })
    // Bar sem onboarding não usa nada disso.
    expect(() =>
      applyAuthGuards(session('pub', false), '/bar/x-12345678', {}, bar)
    ).toThrow()
  })

  test('torcedor sem onboarding leva a ação do app pelo onboarding', () => {
    const app = '/dashboard/profile?acao=app'
    for (const [pathname, href, callbackUrl] of [
      ['/dashboard/profile', app, app],
      ['/login', `/login?callbackUrl=${encodeURIComponent(app)}`, app],
      ['/dashboard', '/dashboard', undefined]
    ] as const) {
      let thrown: unknown
      try {
        applyAuthGuards(session('fan', false), pathname, {}, href)
      } catch (error) {
        thrown = error
      }
      expect(thrown).toMatchObject({ options: { to: '/onboarding/fan' } })
      expect(
        (thrown as { options: { search?: { callbackUrl?: string } } }).options
          .search?.callbackUrl
      ).toBe(callbackUrl)
    }
  })

  // WEB-473: no SSR não há `location`; a origem do router decide se o
  // `callbackUrl` absoluto é do próprio site.
  test('segue o callbackUrl absoluto de mesma origem com a origem do router', () => {
    const origin = 'https://onside.sh'
    const login = (callbackUrl: string, role: 'pub' | 'admin' = 'pub') => {
      try {
        applyAuthGuards(
          session(role),
          '/login',
          {},
          `/login?callbackUrl=${encodeURIComponent(callbackUrl)}`,
          origin
        )
      } catch (error) {
        return (error as { options?: { to?: string } }).options?.to
      }
      return undefined
    }
    expect(login('https://onside.sh/admin/jogos?x=1')).toBe('/admin/jogos?x=1')
    expect(login('https://outro.site/admin/jogos')).not.toContain('outro.site')
    expect(login('https://onside.sh/houdini', 'admin')).toBe('/houdini')
  })

  test('lets visitors stay on unknown URLs so the 404 can render', () => {
    expect(() => applyAuthGuards(null, '/pagina-que-nao-existe')).not.toThrow()
  })

  test('sends visitors from fan onboarding to login', () => {
    expect(() => applyAuthGuards(null, '/onboarding/fan')).toThrow()
  })

  test('keeps pub onboarding reachable without a session', () => {
    expect(() => applyAuthGuards(null, '/onboarding/pub')).not.toThrow()
  })

  test('mantém o torcedor logado no onboarding do fan enquanto não conclui', () => {
    expect(() =>
      applyAuthGuards(session('fan', false), '/onboarding/fan')
    ).not.toThrow()
  })

  test('encaminha o pub logado sem onboarding para o onboarding do pub', () => {
    try {
      applyAuthGuards(session('pub', false), '/onboarding/fan')
      throw new Error('pub deveria ser redirecionado')
    } catch (error) {
      expect((error as { options?: { to?: string } }).options?.to).toBe(
        '/onboarding/pub'
      )
    }
  })

  test('desvia da rota de onboarding quem já concluiu', () => {
    try {
      applyAuthGuards(session('fan'), '/onboarding/fan')
      throw new Error('fan pronto deveria sair do onboarding')
    } catch (error) {
      expect((error as { options?: { to?: string } }).options?.to).toBe(
        '/dashboard'
      )
    }
  })

  test('bar pronto sai do onboarding, menos da tela "no ar"', () => {
    expect(() => applyAuthGuards(session('pub'), '/onboarding/pub')).toThrow()
    expect(() => applyAuthGuards(session('pub'), PUB_LIVE_PATH)).not.toThrow()
  })

  test('sends unfinished fans to fan onboarding', () => {
    expect(() => applyAuthGuards(session('fan', false), '/dashboard')).toThrow()
  })

  test('keeps verification reachable before onboarding finishes', () => {
    expect(() =>
      applyAuthGuards(session('pub', false), '/verify-email')
    ).not.toThrow()
  })

  test('mantém a recuperação de senha aberta mesmo com sessão no navegador', () => {
    // Quem clica no link do e-mail pode ter cookie de outra conta, ou de uma
    // conta que ainda não passou pelo onboarding. Em qualquer um desses casos
    // a tela precisa abrir, senão o token é gasto sem redefinir.
    for (const pathname of ['/forgot-password', '/reset-password']) {
      expect(() =>
        applyAuthGuards(session('pub', false), pathname)
      ).not.toThrow()
      expect(() => applyAuthGuards(session('fan'), pathname)).not.toThrow()
      expect(() => applyAuthGuards(null, pathname)).not.toThrow()
    }
  })

  test('separa as superfícies de fan, bar e admin por papel', () => {
    expect(() => applyAuthGuards(session('fan'), '/admin')).toThrow()
    expect(() => applyAuthGuards(session('fan'), '/admin/validate')).toThrow()
    expect(() => applyAuthGuards(session('fan'), '/plan')).toThrow()
    // WEB-59: o recibo mora sob `/plan` justamente para herdar este corte.
    expect(() => applyAuthGuards(session('fan'), '/plan/confirmed')).toThrow()
    expect(() =>
      applyAuthGuards(session('pub'), '/plan/confirmed')
    ).not.toThrow()
    expect(() => applyAuthGuards(session('pub'), '/dashboard')).toThrow()
  })

  test('admin navega pelo app sem ser mandado ao Houdini', () => {
    for (const path of [
      '/',
      '/dashboard',
      '/dashboard/profile',
      '/dashboard/games',
      '/pub/bar-123'
    ]) {
      expect(() => applyAuthGuards(session('admin'), path), path).not.toThrow()
    }
  })

  test('admin no /plan vai para o /dashboard, não para o Houdini', () => {
    try {
      applyAuthGuards(session('admin'), '/plan')
      throw new Error('admin deveria ser redirecionado')
    } catch (error) {
      expect((error as { options?: { to?: string } }).options?.to).toBe(
        '/dashboard'
      )
    }
  })

  test('mantém o perfil público do bar acessível a qualquer papel', () => {
    expect(() => applyAuthGuards(session('fan'), '/pub/bar-123')).not.toThrow()
  })

  test('redireciona sessão pronta da landing para a superfície do papel', () => {
    try {
      applyAuthGuards(session('fan'), '/')
      throw new Error('fan deveria ser redirecionado')
    } catch (error) {
      expect((error as { options?: { to?: string } }).options?.to).toBe(
        '/dashboard'
      )
    }

    try {
      applyAuthGuards(session('pub'), '/')
      throw new Error('pub deveria ser redirecionado')
    } catch (error) {
      expect((error as { options?: { to?: string } }).options?.to).toBe(
        '/admin'
      )
    }
  })

  test('mantém a landing quando a intenção pública está explícita', () => {
    expect(() =>
      applyAuthGuards(session('fan'), '/', { public: '1' })
    ).not.toThrow()
    expect(() =>
      applyAuthGuards(session('pub'), '/', { public: '1' })
    ).not.toThrow()
    // `/?public=1` digitado: o router entrega o valor já como número.
    expect(() =>
      applyAuthGuards(session('fan'), '/', { public: 1 })
    ).not.toThrow()
  })

  test('o marcador público não ignora as guardas de acesso', () => {
    expect(() =>
      applyAuthGuards(session('fan', false), '/', { public: '1' })
    ).toThrow()
  })

  test('mantém admin pronto na landing', () => {
    expect(() => applyAuthGuards(session('admin'), '/')).not.toThrow()
  })

  test('mantém visitante na landing', () => {
    expect(() => applyAuthGuards(null, '/')).not.toThrow()
  })

  test('sem onboarding na landing vai para o onboarding do papel', () => {
    expect(() => applyAuthGuards(session('fan', false), '/')).toThrow()
  })
})

describe('Houdini (WEB-383)', () => {
  test('não é público nem protegido pelo guard da raiz: o portão decide', () => {
    expect(requiresAuthentication('/houdini')).toBe(false)
    expect(() => applyAuthGuards(null, '/houdini/pessoas')).not.toThrow()
    expect(() =>
      applyAuthGuards(session('fan', false), '/houdini')
    ).not.toThrow()
    expect(() =>
      applyAuthGuards(session('pub'), '/houdini/bares')
    ).not.toThrow()
  })
})

describe('isHashOnlyChange', () => {
  const admin = { pathname: '/admin', searchStr: '', hash: 'admin-grade' }

  test('só a troca de hash reaproveita a sessão', () => {
    expect(isHashOnlyChange(admin, { ...admin, hash: 'admin-espaco' })).toBe(
      true
    )
  })

  test('mesma URL, outro path ou outra query conferem de novo', () => {
    expect(isHashOnlyChange(admin, { ...admin })).toBe(false)
    expect(isHashOnlyChange(admin, { ...admin, pathname: '/login' })).toBe(
      false
    )
    expect(isHashOnlyChange(admin, { ...admin, searchStr: '?public=1' })).toBe(
      false
    )
  })
})

describe('reusesHoudiniSession', () => {
  const at = 1_000_000
  const twoFactor = (s: NonNullable<AuthSession>): AuthSession => ({
    ...s,
    user: { ...s.user, twoFactorEnabled: true }
  })
  const admin = twoFactor(session('admin'))
  const inicio = { pathname: '/houdini', searchStr: '', hash: '' }
  const numeros = { pathname: '/houdini/numeros', searchStr: '', hash: '' }
  const last = { location: inicio, session: admin, at }

  test('admin com 2FA troca de tela no Houdini sem ir ao servidor', () => {
    expect(reusesHoudiniSession(last, numeros, at + 59_999)).toBe(true)
    expect(
      reusesHoudiniSession(
        last,
        { ...inicio, searchStr: '?periodo=30' },
        at + 1000
      )
    ).toBe(true)
  })

  test('confere de novo depois de 60 s, na mesma URL e fora do Houdini', () => {
    expect(reusesHoudiniSession(last, numeros, at + 60_000)).toBe(false)
    expect(reusesHoudiniSession(last, { ...inicio }, at + 1000)).toBe(false)
    expect(
      reusesHoudiniSession(
        last,
        { pathname: '/houdinix', searchStr: '', hash: '' },
        at + 1000
      )
    ).toBe(false)
    expect(
      reusesHoudiniSession(
        { ...last, location: { pathname: '/admin', searchStr: '', hash: '' } },
        numeros,
        at + 1000
      )
    ).toBe(false)
  })

  test('sem hora, sem sessão, sem 2FA, outro papel ou na pele: confere', () => {
    expect(reusesHoudiniSession({ ...last, at: undefined }, numeros, at)).toBe(
      false
    )
    expect(reusesHoudiniSession({ ...last, session: null }, numeros, at)).toBe(
      false
    )
    expect(
      reusesHoudiniSession(
        { ...last, session: session('admin') },
        numeros,
        at + 1
      )
    ).toBe(false)
    const fan = twoFactor(session('fan'))
    expect(
      reusesHoudiniSession({ ...last, session: fan }, numeros, at + 1)
    ).toBe(false)
    const base = session('admin')
    const pele = twoFactor({
      ...base,
      session: { ...base.session, impersonatedBy: 'outro' }
    })
    expect(
      reusesHoudiniSession({ ...last, session: pele }, numeros, at + 1)
    ).toBe(false)
  })
})

describe('sessionAfterFailure', () => {
  const last = { session: session('pub') }
  const semRede = new TypeError('Failed to fetch')

  test('sem rede, a troca de tela fica com a última sessão conferida', () => {
    expect(sessionAfterFailure(semRede, last)).toBe(last.session)
    expect(sessionAfterFailure({ status: 503 }, last)).toBe(last.session)
  })

  test('saiu da conta ou foi a primeira conferência: o erro segue', () => {
    expect(() => sessionAfterFailure(semRede, undefined)).toThrow(semRede)
  })

  test('recusa do servidor não usa a sessão guardada', () => {
    const recusa = { status: 401, message: 'Unauthorized' }
    expect(() => sessionAfterFailure(recusa, last)).toThrow()
  })
})

type BetterAuthSession = Parameters<typeof toClientSession>[0]

describe('toClientSession', () => {
  test('o token do cookie httpOnly não sai do servidor', () => {
    const fromBetterAuth = {
      user: { id: 'u1', role: 'pub' },
      session: {
        id: 's1',
        userId: 'u1',
        token: 'cookie-httponly',
        ipAddress: '203.0.113.7',
        userAgent: 'Mozilla/5.0',
        expiresAt: new Date('2030-01-01'),
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-01'),
        impersonatedBy: 'admin-1'
      }
    } as unknown as BetterAuthSession

    const client = toClientSession(fromBetterAuth)

    expect(JSON.stringify(client)).not.toContain('cookie-httponly')
    expect(client?.session).toEqual({
      id: 's1',
      userId: 'u1',
      expiresAt: new Date('2030-01-01'),
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      impersonatedBy: 'admin-1',
      impersonationMode: 'look'
    })
    expect(client?.user).toBe(fromBetterAuth?.user)
    expect(
      toClientSession(
        fromBetterAuth,
        new Headers({ cookie: 'onside_impersonation_mode=s1:act' })
      )?.session.impersonationMode
    ).toBe('act')
  })

  test('sem sessão continua null', () => {
    expect(toClientSession(null)).toBeNull()
  })
})
