import { expect, test } from 'bun:test'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const password = 'Senha-de-teste-150!'

async function setup() {
  const [{ db, eq, inArray, sql }, { account, rateLimit, user }, { auth }] =
    await Promise.all([
      import('@findsports_oficial/db'),
      import('@findsports_oficial/db/schema/auth'),
      import('./index')
    ])
  const baseUrl = process.env.BETTER_AUTH_URL ?? 'http://localhost:3001'
  const passwordHash = await (await auth.$context).password.hash(password)
  const userIds: string[] = []

  async function createUser(
    role: 'fan' | 'admin' = 'fan',
    onboardingCompleted = true
  ) {
    const id = crypto.randomUUID()
    const email = `${id}@integration.invalid`
    await db.insert(user).values({
      id,
      name: 'Sessões WEB-150',
      email,
      emailVerified: true,
      role,
      onboardingCompleted
    })
    userIds.push(id)
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: id,
      providerId: 'credential',
      userId: id,
      password: passwordHash
    })
    return { id, email }
  }

  // IP próprio por execução: o rate limit do sign-in (3 por 10s, no banco)
  // é por IP, e rodar o teste de novo em seguida esbarraria nele.
  const octet = () => Math.floor(Math.random() * 256)
  const clientIp = `10.${octet()}.${octet()}.${octet()}`

  // Aplica o `Set-Cookie` da resposta sobre o cookie enviado, por nome. Como
  // o navegador, descarta o que chega expirado (`Max-Age=0`).
  function withSetCookies(cookie: string, response: Response) {
    const jar = new Map<string, string>()
    for (const pair of cookie.split('; ')) {
      if (pair) jar.set(pair.slice(0, pair.indexOf('=')), pair)
    }
    for (const setCookie of response.headers.getSetCookie()) {
      const pair = setCookie.slice(0, setCookie.indexOf(';'))
      const name = pair.slice(0, pair.indexOf('='))
      if (/;\s*max-age=0/i.test(setCookie)) jar.delete(name)
      else jar.set(name, pair)
    }
    return [...jar.values()].join('; ')
  }

  async function call<T>(cookie: string, path: string, body?: unknown) {
    const response = await auth.handler(
      new Request(`${baseUrl}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          origin: baseUrl,
          'content-type': 'application/json',
          'x-forwarded-for': clientIp
        },
        body: body ? JSON.stringify(body) : undefined
      })
    )
    expect(response.status).toBe(200)
    return {
      data: (await response.json()) as T,
      cookie: withSetCookies(cookie, response)
    }
  }

  // O cookie leva também o cookie cache, para o get-session passar pelo
  // caminho que lê a sessão do cookie e não do banco.
  const signIn = (email: string) =>
    call<object>('', '/sign-in/email', { email, password })

  // WEB-383: ação de admin pede 2FA no servidor. Liga o 2FA depois do login
  // (com ele ligado antes, o login pediria o código) e renova o cookie cache.
  async function signInAdmin(email: string) {
    const signedIn = await signIn(email)
    await db
      .update(user)
      .set({ twoFactorEnabled: true })
      .where(eq(user.email, email))
    const refreshed = await call<object>(
      signedIn.cookie,
      '/get-session?disableCookieCache=true'
    )
    return { data: signedIn.data, cookie: refreshed.cookie }
  }

  async function cleanup() {
    await db.delete(user).where(inArray(user.id, userIds))
    await db
      .delete(rateLimit)
      .where(sql`${rateLimit.key} like ${`${clientIp}|%`}`)
  }

  // Como o onboarding: grava em `user` pelo Drizzle, por fora do better-auth.
  const completeOnboarding = (id: string) =>
    db.update(user).set({ onboardingCompleted: true }).where(eq(user.id, id))

  return { createUser, call, signIn, signInAdmin, completeOnboarding, cleanup }
}

integrationTest(
  'get-session e list-sessions não entregam token; revogar é pelo id (WEB-150)',
  async () => {
    const { createUser, call, signIn, cleanup } = await setup()

    type Session = { id: string }
    const getSession = async (cookie: string, query = '') =>
      (await call<{ session: Session } | null>(cookie, `/get-session${query}`))
        .data
    const listSessionIds = async (cookie: string) =>
      (await call<Session[]>(cookie, '/list-sessions')).data.map(({ id }) => id)

    const owner = await createUser()
    const stranger = await createUser()
    try {
      const { cookie: cookieA } = await signIn(owner.email)
      const { cookie: cookieB } = await signIn(owner.email)
      const { cookie: cookieC } = await signIn(stranger.email)

      for (const query of ['', '?disableCookieCache=true']) {
        const current = await getSession(cookieA, query)
        expect(current?.session.id).toBeString()
        expect(current?.session).not.toHaveProperty('token')
      }

      const { data: sessions } = await call<Session[]>(
        cookieA,
        '/list-sessions'
      )
      expect(sessions).toHaveLength(2)
      for (const item of sessions) {
        expect(item.id).toBeString()
        expect(item).not.toHaveProperty('token')
      }

      const idA = String((await getSession(cookieA))?.session.id)
      const idB = String((await getSession(cookieB))?.session.id)

      // Outra conta não derruba a sessão de A.
      await call(cookieC, '/revoke-session-by-id', { id: idA })
      expect(await listSessionIds(cookieA)).toContain(idA)

      await call(cookieA, '/revoke-session-by-id', { id: idB })
      expect(await listSessionIds(cookieA)).toEqual([idA])
      expect(await getSession(cookieB, '?disableCookieCache=true')).toBeNull()
    } finally {
      await cleanup()
    }
  }
)

integrationTest(
  'login, troca de senha e rotas de admin não entregam token',
  async () => {
    const { createUser, call, signInAdmin, cleanup } = await setup()

    // Lê do banco: prova que o cookie, e não o corpo, carrega a sessão.
    const userIdOf = async (cookie: string) =>
      (
        await call<{ user: { id: string } }>(
          cookie,
          '/get-session?disableCookieCache=true'
        )
      ).data.user.id

    const admin = await createUser('admin')
    const fan = await createUser()
    try {
      // Login: a resposta não leva o token, mas o cookie httpOnly autentica.
      const signedIn = await signInAdmin(admin.email)
      expect(signedIn.data).not.toHaveProperty('token')
      const adminCookie = signedIn.cookie
      expect(await userIdOf(adminCookie)).toBe(admin.id)

      const listed = await call<{ sessions: object[] }>(
        adminCookie,
        '/admin/list-user-sessions',
        { userId: admin.id }
      )
      expect(listed.data.sessions).toHaveLength(1)
      for (const item of listed.data.sessions) {
        expect(item).toHaveProperty('id')
        expect(item).not.toHaveProperty('token')
      }

      // Impersonação continua trocando a sessão pelo cookie.
      const impersonated = await call<{ session: object }>(
        adminCookie,
        '/admin/impersonate-user',
        { userId: fan.id }
      )
      expect(impersonated.data.session).not.toHaveProperty('token')
      expect(await userIdOf(impersonated.cookie)).toBe(fan.id)

      const stopped = await call<{ session: object }>(
        impersonated.cookie,
        '/admin/stop-impersonating',
        {}
      )
      expect(stopped.data.session).not.toHaveProperty('token')
      expect(await userIdOf(stopped.cookie)).toBe(admin.id)

      const changed = await call(adminCookie, '/change-password', {
        currentPassword: password,
        newPassword: `${password}-novo`,
        revokeOtherSessions: true
      })
      expect(changed.data).not.toHaveProperty('token')
    } finally {
      await cleanup()
    }
  }
)

integrationTest(
  'expirar o cookie cache faz a sessão reler o banco, com ou sem "não lembrar de mim" (WEB-324)',
  async () => {
    const {
      createUser,
      call,
      signIn,
      signInAdmin,
      completeOnboarding,
      cleanup
    } = await setup()

    type Current = { user: { onboardingCompleted: boolean } }
    const getSession = (cookie: string, query = '') =>
      call<Current>(cookie, `/get-session${query}`)
    const onboardingDone = async (cookie: string) =>
      (await getSession(cookie)).data.user.onboardingCompleted

    const admin = await createUser('admin')
    const fan = await createUser('fan', false)
    try {
      const remembered = (await signIn(fan.email)).cookie
      // A impersonação cria a sessão com `dontRememberMe` e grava o cache.
      const adminCookie = (await signInAdmin(admin.email)).cookie
      const impersonated = (
        await call(adminCookie, '/admin/impersonate-user', { userId: fan.id })
      ).cookie
      expect(remembered).not.toContain('dont_remember=')
      expect(impersonated).toContain('dont_remember=')

      await completeOnboarding(fan.id)

      // O defeito: reler do banco devolve o valor novo, mas na sessão "não
      // lembrar de mim" o better-auth não regrava o cache, e a leitura
      // seguinte volta ao valor antigo. Se uma versão nova do better-auth
      // mudar isso, é este trecho que avisa.
      const reread = await getSession(impersonated, '?disableCookieCache=true')
      expect(reread.data.user.onboardingCompleted).toBe(true)
      expect(await onboardingDone(reread.cookie)).toBe(false)

      for (const cookie of [remembered, impersonated]) {
        expect(cookie).toContain('session_data=')
        expect(await onboardingDone(cookie)).toBe(false)

        const expired = await call(cookie, '/expire-session-cache', {})
        expect(expired.data).toEqual({ status: true })
        expect(expired.cookie).not.toContain('session_data=')
        expect(await onboardingDone(expired.cookie)).toBe(true)
      }
    } finally {
      await cleanup()
    }
  }
)

integrationTest(
  'na pele em "Só olhar" o better-auth recusa escrita; "Pode agir" libera (WEB-390)',
  async () => {
    const { createUser, call, signInAdmin, cleanup } = await setup()
    const { auth } = await import('./index')
    const baseUrl = process.env.BETTER_AUTH_URL ?? 'http://localhost:3001'
    const updateName = (cookie: string) =>
      auth.handler(
        new Request(`${baseUrl}/api/auth/update-user`, {
          method: 'POST',
          headers: {
            cookie,
            origin: baseUrl,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ name: 'Na pele' })
        })
      )

    const admin = await createUser('admin')
    const fan = await createUser()
    try {
      const { cookie: adminCookie } = await signInAdmin(admin.email)
      const skin = await call<{ session: { id: string } }>(
        adminCookie,
        '/admin/impersonate-user',
        { userId: fan.id }
      )
      const sessionId = skin.data.session.id

      for (const extra of ['', '; onside_impersonation_mode=outra:act']) {
        const refused = await updateName(skin.cookie + extra)
        expect(refused.status).toBe(403)
        expect(await refused.json()).toMatchObject({
          message: 'Só olhando: troque para Pode agir na faixa'
        })
      }

      const acting = await updateName(
        `${skin.cookie}; onside_impersonation_mode=${sessionId}:act`
      )
      expect(acting.status).toBe(200)

      // A troca de modo do app passa em "Só olhar", fica no Grimório e não
      // vale fora da pele.
      const mode = { mode: 'act' as const }
      expect(
        (await call(skin.cookie, '/impersonation-mode', mode)).data
      ).toEqual(mode)
      const { db, and, eq } = await import('@findsports_oficial/db')
      const { adminAction } = await import(
        '@findsports_oficial/db/schema/houdini'
      )
      const logged = await db
        .select({ after: adminAction.after, targetId: adminAction.targetId })
        .from(adminAction)
        .where(
          and(
            eq(adminAction.actorId, admin.id),
            eq(adminAction.kind, 'user.impersonation_mode')
          )
        )
      expect(logged).toEqual([{ after: mode, targetId: fan.id }])
      const outside = await auth.handler(
        new Request(`${baseUrl}/api/auth/impersonation-mode`, {
          method: 'POST',
          headers: {
            cookie: adminCookie,
            origin: baseUrl,
            'content-type': 'application/json'
          },
          body: JSON.stringify(mode)
        })
      )
      expect(outside.status).toBe(403)

      // Sair da pele continua livre em "Só olhar".
      await call(skin.cookie, '/admin/stop-impersonating', {})
    } finally {
      await cleanup()
    }
  }
)
