import { and, db, eq, lt } from '@findsports_oficial/db'
import { appAttestKey } from '@findsports_oficial/db/schema/app-attest'
import { env } from '@findsports_oficial/env/server'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthEndpoint } from 'better-auth/api'
import { verifyAssertion, verifyAttestation } from 'node-app-attest'
import { z } from 'zod'

/*
 * App Attest (iOS): o app prova que é o build da Onside num iPhone de verdade,
 * e o servidor dispensa o Turnstile para ele. O app gera uma chave no Secure
 * Enclave, a Apple a atesta uma vez (`/app-attest/register`), e cada login,
 * cadastro ou envio de e-mail leva uma asserção assinada com ela nos
 * cabeçalhos `x-app-attest-*`. Um cabeçalho comum qualquer bot copia; a
 * asserção, não. O contador da chave só sobe: asserção repetida é recusada.
 *
 * O desafio é o instante do pedido (`register:<ms>`, `auth:<ms>`), aceito por
 * 5 minutos: repetir a atestação não registra nada novo (a chave já existe) e
 * repetir a asserção esbarra no contador, então não há desafio guardado.
 */

export const APPLE_TEAM_ID = '7FC8UR5N86'
export const APP_BUNDLE_ID = 'sh.onside.app'
const MAX_SKEW_MS = 5 * 60 * 1000

export const APP_ATTEST_HEADERS = {
  key: 'x-app-attest-key',
  assertion: 'x-app-attest-assertion',
  data: 'x-app-attest-data'
} as const

/** `prefixo:<ms>` dentro de 5 minutos do relógio do servidor. */
export function freshChallenge(
  value: string,
  prefix: string,
  now = Date.now()
) {
  const match = new RegExp(`^${prefix}:(\\d{13})$`).exec(value)
  return !!match && Math.abs(now - Number(match[1])) <= MAX_SKEW_MS
}

const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

function reject(reason: string) {
  console.warn(
    JSON.stringify({ level: 'warn', event: 'app_attest_rejected', reason })
  )
  return false
}

/**
 * O pedido traz uma asserção válida de uma chave registrada? Consome o
 * contador: a mesma asserção não vale duas vezes.
 */
export async function attestedRequest(request: Request, now = Date.now()) {
  const keyId = request.headers.get(APP_ATTEST_HEADERS.key)
  const assertion = request.headers.get(APP_ATTEST_HEADERS.assertion)
  const data = request.headers.get(APP_ATTEST_HEADERS.data)
  if (!keyId || !assertion || !data) return false
  if (!freshChallenge(data, 'auth', now)) return reject('stale_challenge')
  const [row] = await db
    .select()
    .from(appAttestKey)
    .where(eq(appAttestKey.keyId, keyId))
    .limit(1)
  if (!row) return reject('unknown_key')
  let signCount: number
  try {
    ;({ signCount } = verifyAssertion({
      assertion: fromBase64(assertion),
      payload: data,
      publicKey: row.publicKey,
      bundleIdentifier: APP_BUNDLE_ID,
      teamIdentifier: APPLE_TEAM_ID,
      signCount: row.signCount
    }))
  } catch (error) {
    return reject(`assertion: ${(error as Error).message}`)
  }
  // Só sobe: duas asserções iguais ao mesmo tempo, uma ganha.
  const updated = await db
    .update(appAttestKey)
    .set({ signCount })
    .where(
      and(eq(appAttestKey.keyId, keyId), lt(appAttestKey.signCount, signCount))
    )
    .returning({ keyId: appAttestKey.keyId })
  return updated.length > 0 || reject('replayed_counter')
}

export const appAttest = () =>
  ({
    id: 'app-attest',
    endpoints: {
      registerAppAttestKey: createAuthEndpoint(
        '/app-attest/register',
        {
          method: 'POST',
          body: z.object({
            keyId: z.string().min(1).max(100),
            attestation: z.string().min(1).max(20_000),
            challenge: z.string().max(40)
          })
        },
        async (ctx) => {
          const { keyId, attestation, challenge } = ctx.body
          if (!freshChallenge(challenge, 'register')) {
            throw new APIError('BAD_REQUEST', { code: 'STALE_CHALLENGE' })
          }
          let publicKey: string
          try {
            ;({ publicKey } = verifyAttestation({
              attestation: fromBase64(attestation),
              challenge,
              keyId,
              bundleIdentifier: APP_BUNDLE_ID,
              teamIdentifier: APPLE_TEAM_ID,
              // Build de desenvolvimento (Xcode) só contra servidor local.
              allowDevelopmentEnvironment: env.NODE_ENV !== 'production'
            }))
          } catch (error) {
            reject(`attestation: ${(error as Error).message}`)
            throw new APIError('BAD_REQUEST', { code: 'INVALID_ATTESTATION' })
          }
          // Chave já registrada (o app repetiu o pedido): nada muda.
          await db
            .insert(appAttestKey)
            .values({ keyId, publicKey })
            .onConflictDoNothing()
          return ctx.json({ ok: true })
        }
      )
    }
  }) satisfies BetterAuthPlugin
