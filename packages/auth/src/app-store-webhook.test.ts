import { describe, expect, it } from 'bun:test'
import { acceptsSandbox, planForProduct, verifySvix } from './app-store-webhook'

const SECRET = `whsec_${btoa('segredo-de-teste-do-svix')}`
const NOW = 1_798_000_000_000

/** Assina como os docs do Svix: HMAC de `id.timestamp.corpo`. */
async function signed(raw: string, { at = NOW, secret = SECRET } = {}) {
  const timestamp = String(Math.floor(at / 1000))
  const mac = new Bun.CryptoHasher(
    'sha256',
    Buffer.from(secret.slice('whsec_'.length), 'base64')
  )
    .update(`msg_1.${timestamp}.${raw}`)
    .digest('base64')
  return new Headers({
    'svix-id': 'msg_1',
    'svix-timestamp': timestamp,
    'svix-signature': `v1,${mac}`
  })
}

describe('verifySvix', () => {
  it('aceita a assinatura certa, também no meio de outras', async () => {
    const headers = await signed('{"a":1}')
    expect(await verifySvix('{"a":1}', headers, SECRET, NOW)).toBe(true)
    headers.set(
      'svix-signature',
      `v1,AAAA v1a,xx v1,%% ${headers.get('svix-signature')}`
    )
    expect(await verifySvix('{"a":1}', headers, SECRET, NOW)).toBe(true)
  })

  it('recusa corpo mexido, outro segredo, aviso velho e sem cabeçalho', async () => {
    const headers = await signed('{"a":1}')
    expect(await verifySvix('{"a":2}', headers, SECRET, NOW)).toBe(false)
    const other = await signed('{"a":1}', { secret: `whsec_${btoa('outro')}` })
    expect(await verifySvix('{"a":1}', other, SECRET, NOW)).toBe(false)
    const old = await signed('{"a":1}', { at: NOW - 6 * 60_000 })
    expect(await verifySvix('{"a":1}', old, SECRET, NOW)).toBe(false)
    expect(await verifySvix('{"a":1}', new Headers(), SECRET, NOW)).toBe(false)
  })
})

describe('planForProduct', () => {
  it('lê plano e fundador dos ids do App Store Connect', () => {
    expect(planForProduct('pro_monthly')).toEqual({
      plan: 'pro',
      founder: false
    })
    expect(planForProduct('elite_founder_monthly')).toEqual({
      plan: 'elite',
      founder: true
    })
    expect(planForProduct('elite_yearly')).toBeNull()
    expect(planForProduct('x_pro_monthly')).toBeNull()
  })
})

describe('acceptsSandbox', () => {
  it('em produção, só conta de teste', () => {
    const prod = 'https://www.onside.sh'
    expect(acceptsSandbox('dono@bar.com.br', prod)).toBe(false)
    expect(acceptsSandbox('contato+qa-revisao@onside.sh', prod)).toBe(true)
    // `+qa` em provedor aberto qualquer pessoa cria.
    expect(acceptsSandbox('dono+qa@gmail.com', prod)).toBe(false)
    expect(acceptsSandbox('dono+qa@onside.sh.exemplo.com', prod)).toBe(false)
    expect(acceptsSandbox('dono@bar.com.br', 'http://localhost:3001')).toBe(
      true
    )
  })
})
