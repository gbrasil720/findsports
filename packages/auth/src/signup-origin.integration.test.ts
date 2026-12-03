import { expect, test } from 'bun:test'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest(
  'cadastro com o cookie do link de anúncio grava a origem; sem ele, nada',
  async () => {
    const [
      { db, eq, inArray },
      { user },
      { signupOrigin },
      { SIGNUP_ORIGIN_COOKIE },
      { auth }
    ] = await Promise.all([
      import('@findsports_oficial/db'),
      import('@findsports_oficial/db/schema/auth'),
      import('@findsports_oficial/db/schema/marketing'),
      import('@findsports_oficial/db/signup-origin'),
      import('./index')
    ])
    const baseUrl = process.env.BETTER_AUTH_URL ?? 'http://localhost:3001'
    const octet = () => Math.floor(Math.random() * 256)
    const signUp = (email: string, cookie: string) =>
      auth.handler(
        new Request(`${baseUrl}/api/auth/sign-up/email`, {
          method: 'POST',
          headers: {
            cookie,
            origin: baseUrl,
            'content-type': 'application/json',
            'x-forwarded-for': `10.${octet()}.${octet()}.${octet()}`
          },
          body: JSON.stringify({
            name: 'Origem',
            email,
            password: 'Senha-de-teste-origem!',
            role: 'fan'
          })
        })
      )

    const id = crypto.randomUUID()
    const withAd = `ad-${id}@integration.invalid`
    const without = `org-${id}@integration.invalid`
    try {
      const cookie = `${SIGNUP_ORIGIN_COOKIE}=${['instagram', 'paid', 'final-copa', '/dashboard'].map(encodeURIComponent).join('|')}`
      expect((await signUp(withAd, cookie)).status).toBe(200)
      expect((await signUp(without, '')).status).toBe(200)

      const rows = await db
        .select({ email: user.email, origin: signupOrigin })
        .from(user)
        .leftJoin(signupOrigin, eq(signupOrigin.userId, user.id))
        .where(inArray(user.email, [withAd, without]))
      const byEmail = Object.fromEntries(rows.map((r) => [r.email, r.origin]))
      expect(byEmail[withAd]).toMatchObject({
        source: 'instagram',
        medium: 'paid',
        campaign: 'final-copa',
        landingPath: '/dashboard'
      })
      expect(byEmail[without]).toBeNull()
    } finally {
      await db.delete(user).where(inArray(user.email, [withAd, without]))
    }
  }
)
