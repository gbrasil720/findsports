/*
 * Espera a Apple processar a build enviada e falha se ela recusar: o que antes
 * chegava só por e-mail (ITMS-…) deixa o job vermelho.
 *
 *   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=AuthKey.p8 \
 *     bun apps/mobile/scripts/release/wait-processing.ts <versão> <build number>
 */
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'

const APP_ID = '6844156101'
const POLL_MS = 30_000
const MAX_MS = 45 * 60_000

const b64 = (v: object | Buffer) =>
  (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString(
    'base64url'
  )

function jwt() {
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH } = process.env
  if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_PATH)
    throw new Error('faltam ASC_KEY_ID, ASC_ISSUER_ID ou ASC_KEY_PATH')
  const now = Math.floor(Date.now() / 1000)
  const head = b64({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })
  const body = b64({
    iss: ASC_ISSUER_ID,
    iat: now,
    exp: now + 1200,
    aud: 'appstoreconnect-v1'
  })
  const sig = createSign('SHA256')
    .update(`${head}.${body}`)
    .sign({ key: readFileSync(ASC_KEY_PATH), dsaEncoding: 'ieee-p1363' })
  return `${head}.${body}.${b64(sig)}`
}

async function processingState(version: string, build: string) {
  const url = new URL('https://api.appstoreconnect.apple.com/v1/builds')
  url.searchParams.set('filter[app]', APP_ID)
  url.searchParams.set('filter[version]', build)
  url.searchParams.set('filter[preReleaseVersion.version]', version)
  url.searchParams.set('fields[builds]', 'processingState')
  // Rede caindo ou 5xx da Apple (acontece ao acaso) valem como "ainda não".
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${jwt()}` }
  }).catch(() => undefined)
  if (!res || res.status >= 500) return undefined
  const json = (await res.json()) as {
    data?: { attributes: { processingState: string } }[]
  }
  if (!res.ok)
    throw new Error(
      `App Store Connect ${res.status}: ${JSON.stringify(json).slice(0, 500)}`
    )
  return json.data?.[0]?.attributes.processingState
}

if (import.meta.main) {
  const [version, build] = process.argv.slice(2)
  if (!version || !build)
    throw new Error('uso: wait-processing.ts <versão> <build number>')
  const started = Date.now()
  let last: string | undefined
  while (Date.now() - started < MAX_MS) {
    const state = await processingState(version, build)
    if (state !== last)
      console.log(`${version} (${build}): ${state ?? 'ainda não aparece'}`)
    last = state
    if (state === 'VALID') process.exit(0)
    if (state === 'INVALID' || state === 'FAILED') {
      console.error(
        `A Apple recusou ${version} (${build}) no processamento. O motivo (ITMS-…) chega por e-mail e aparece no App Store Connect › TestFlight.`
      )
      process.exit(1)
    }
    await Bun.sleep(POLL_MS)
  }
  console.error(`${version} (${build}) não terminou de processar em 45 min.`)
  process.exit(1)
}
