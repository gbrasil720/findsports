import { describe, expect, it, setDefaultTimeout } from 'bun:test'

const productionEnv = {
  PATH: process.env.PATH,
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://user:pass@prod.example.com/prod',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'https://onside.sh'
}

const webhook = { STRIPE_WEBHOOK_SECRET: 'whsec_exemplo' }

// Cada caso abre processos: com a máquina cheia, os 5 s do bun não bastam.
setDefaultTimeout(60_000)

/**
 * Processo novo: o módulo valida na carga, e o cache de import do bun devolveria
 * a primeira avaliação. Nada de `spawnSync`, que no bun do CI às vezes não vê o
 * processo acabar (oven-sh/bun#34069).
 */
async function loadServerEnv(extra: Record<string, string>, then = '') {
  const child = Bun.spawn(
    [
      'bun',
      '-e',
      `const { env } = await import(${JSON.stringify(`${import.meta.dir}/server.ts`)}); ${then}`
    ],
    {
      env: { ...productionEnv, ...extra },
      cwd: import.meta.dir,
      stderr: 'pipe'
    }
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited
  ])
  return { stdout, stderr, exitCode }
}

describe('test-only switches (WEB-174)', () => {
  it('boots in production without them', async () => {
    expect((await loadServerEnv({})).exitCode).toBe(0)
  })

  it('refuses any E2E switch in production', async () => {
    for (const key of [
      'E2E_DATABASE_URL',
      'E2E_EMAIL_OUTBOX',
      'E2E_DISABLE_CACHES',
      'LOCATIONIQ_BASE_URL',
      'STRIPE_API_BASE_URL',
      'ABACATE_PAY_API_BASE_URL'
    ]) {
      const value = key === 'E2E_DISABLE_CACHES' ? '1' : 'http://127.0.0.1:1'
      const result = await loadServerEnv({ [key]: value })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain(key)
    }
  })
})

describe('preview switches', () => {
  const preview = 'https://onside-web-preview.example.workers.dev'

  it('accepts EMAIL_DELIVERY=console outside the production domain', async () => {
    expect(
      (
        await loadServerEnv({
          EMAIL_DELIVERY: 'console',
          PUBLIC_APP_URL: preview
        })
      ).exitCode
    ).toBe(0)
  })

  it('refuses EMAIL_DELIVERY=console on onside.sh', async () => {
    for (const url of ['https://www.onside.sh', 'https://onside.sh']) {
      const result = await loadServerEnv({
        EMAIL_DELIVERY: 'console',
        PUBLIC_APP_URL: url
      })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('EMAIL_DELIVERY')
    }
  })

  it('recusa chave viva do Stripe fora do domínio de produção', async () => {
    const preview = 'https://onside-web-preview.example.workers.dev'
    // Padrão (`sk_`) e restrita (`rk_`): as duas cobram de verdade.
    for (const key of ['sk_live_exemplo', 'rk_live_exemplo']) {
      const recusada = await loadServerEnv({
        ...webhook,
        STRIPE_SECRET_KEY: key,
        PUBLIC_APP_URL: preview
      })
      expect(recusada.exitCode).not.toBe(0)
      expect(recusada.stderr).toContain('STRIPE_SECRET_KEY')

      expect(
        (
          await loadServerEnv({
            ...webhook,
            STRIPE_SECRET_KEY: key,
            PUBLIC_APP_URL: 'https://www.onside.sh',
            TURNSTILE_SECRET_KEY: 'segredo-do-turnstile'
          })
        ).exitCode
      ).toBe(0)
    }
    for (const key of ['sk_test_exemplo', 'rk_test_exemplo']) {
      expect(
        (
          await loadServerEnv({
            ...webhook,
            STRIPE_SECRET_KEY: key,
            PUBLIC_APP_URL: preview
          })
        ).exitCode
      ).toBe(0)
    }
  })

  it('recusa STRIPE_SECRET_KEY que não é chave do Stripe', async () => {
    const result = await loadServerEnv({ STRIPE_SECRET_KEY: 'pk_live_exemplo' })
    expect(result.exitCode).not.toBe(0)
  })
})

describe('webhook do Stripe em produção', () => {
  const preview = 'https://onside-web-preview.example.workers.dev'

  it('recusa STRIPE_SECRET_KEY sem STRIPE_WEBHOOK_SECRET', async () => {
    const result = await loadServerEnv({
      STRIPE_SECRET_KEY: 'sk_test_exemplo',
      PUBLIC_APP_URL: preview
    })
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toContain('STRIPE_WEBHOOK_SECRET')
  })

  it('sobe com os dois, ou sem Stripe nenhum', async () => {
    expect(
      (
        await loadServerEnv({
          ...webhook,
          STRIPE_SECRET_KEY: 'sk_test_exemplo',
          PUBLIC_APP_URL: preview
        })
      ).exitCode
    ).toBe(0)
    expect((await loadServerEnv({ PUBLIC_APP_URL: preview })).exitCode).toBe(0)
  })

  it('segue opcional fora de produção', async () => {
    expect(
      (
        await loadServerEnv({
          NODE_ENV: 'development',
          STRIPE_SECRET_KEY: 'sk_test_exemplo'
        })
      ).exitCode
    ).toBe(0)
  })
})

describe('Turnstile em produção', () => {
  it('é obrigatório em produção no domínio onside.sh', async () => {
    for (const url of ['https://www.onside.sh', 'https://onside.sh']) {
      const result = await loadServerEnv({ PUBLIC_APP_URL: url })
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('TURNSTILE_SECRET_KEY')
      expect(
        (
          await loadServerEnv({
            PUBLIC_APP_URL: url,
            TURNSTILE_SECRET_KEY: 'segredo-do-turnstile'
          })
        ).exitCode
      ).toBe(0)
    }
  })

  it('segue opcional fora do domínio de produção', async () => {
    expect(
      (
        await loadServerEnv({
          PUBLIC_APP_URL: 'https://onside-web-preview.example.workers.dev'
        })
      ).exitCode
    ).toBe(0)
  })
})

describe('envio de e-mail (WEB-476)', () => {
  const emailEnv = (extra: Record<string, string>) =>
    loadServerEnv(
      extra,
      'console.log(JSON.stringify([env.EMAIL_API_KEY, env.EMAIL_FROM, env.EMAIL_API_URL]))'
    )

  it('a MillionSend é o padrão, e os nomes antigos da Resend não valem mais', async () => {
    expect(
      (
        await emailEnv({
          RESEND_API_KEY: 're_antiga',
          RESEND_FROM_EMAIL: 'contato@mail.onside.sh'
        })
      ).stdout.trim()
    ).toBe('[null,null,"https://api.millionsend.com"]')
  })

  it('lê a chave, o remetente e a URL pelos nomes novos', async () => {
    expect(
      (
        await emailEnv({
          EMAIL_API_KEY: 'ms_nova',
          EMAIL_FROM: 'contato@mail.onside.sh',
          EMAIL_API_URL: 'https://outra.api.test'
        })
      ).stdout.trim()
    ).toBe('["ms_nova","contato@mail.onside.sh","https://outra.api.test"]')
  })

  it('recusa EMAIL_API_URL sem https: a chave iria em texto aberto', async () => {
    const result = await emailEnv({
      EMAIL_API_URL: 'http://api.millionsend.com'
    })
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toContain('EMAIL_API_URL')
  })
})
