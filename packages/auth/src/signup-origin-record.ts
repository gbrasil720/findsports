import { db } from '@findsports_oficial/db'
import { signupOrigin } from '@findsports_oficial/db/schema/marketing'
import { readSignupOrigin } from '@findsports_oficial/db/signup-origin'

/**
 * Grava de onde veio a conta nova, se o cadastro trouxe o cookie do link de
 * anúncio (`apps/web/src/start.ts`). Roda depois de a conta existir; falha
 * só vai ao log, o cadastro não depende disto.
 */
export async function recordSignupOrigin(
  userId: string,
  headers: Headers | undefined
) {
  const origin = readSignupOrigin(headers?.get('cookie'))
  if (!origin) return
  try {
    await db
      .insert(signupOrigin)
      .values({ userId, ...origin })
      .onConflictDoNothing()
  } catch (error) {
    console.error(
      JSON.stringify({
        evt: 'signup_origin_record_failed',
        message: error instanceof Error ? error.message : String(error)
      })
    )
  }
}
