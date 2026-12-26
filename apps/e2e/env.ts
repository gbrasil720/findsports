import { fileURLToPath } from 'node:url'

/**
 * Tudo que a suíte E2E liga, numa fonte só: config do Playwright, stub e
 * fixtures leem daqui. Porta e banco vêm de variável para várias worktrees
 * rodarem a suíte ao mesmo tempo (ver `docs/e2e.md`).
 */

export const APP_PORT = Number(process.env.E2E_PORT ?? 3201)
export const STUB_PORT = Number(process.env.E2E_STUB_PORT ?? 3202)

// 127.0.0.1, e não localhost: no macOS o `localhost` do Vite pode abrir só em
// ::1, e o cookie de sessão precisa do mesmo host em todo lugar.
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`
export const STUB_URL = `http://127.0.0.1:${STUB_PORT}`

export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgres://findsports_e2e:findsports_e2e_local@127.0.0.1:5434/findsports_e2e'

export const OUTBOX_FILE = fileURLToPath(
  new URL('./.outbox/emails.jsonl', import.meta.url)
)

/** Segredo de assinatura do webhook do Stripe; o servidor e o helper usam o mesmo. */
export const STRIPE_WEBHOOK_SECRET = 'whsec_e2e_only_stripe_webhook_secret'
export const ABACATE_PAY_WEBHOOK_SECRET =
  'e2e_only_abacatepay_webhook_secret_0000000'

/** Domínio público falso do bucket de fotos; `fixtures/media.ts` serve a leitura. */
export const MEDIA_PUBLIC_ORIGIN = 'https://media.e2e.test'

/** Centro de São Paulo: geolocalização do navegador, stub e bares semeados. */
export const SAO_PAULO = { latitude: -23.5505, longitude: -46.6333 }

/**
 * Ambiente do servidor de E2E. Toda chave que o `.env` de quem roda local
 * pode trazer com valor real está aqui, nem que seja vazia: o dotenv não
 * sobrescreve variável que já existe, então vazio aqui vence o `.env`.
 */
export const SERVER_ENV: Record<string, string> = {
  NODE_ENV: 'development',
  E2E_DATABASE_URL: DATABASE_URL,
  // Exigida pelo esquema de `packages/env`; o resolver usa a de cima.
  DATABASE_URL,
  LOAD_TEST_DATABASE_URL: '',
  BETTER_AUTH_SECRET: 'e2e-only-secret-000000000000000000000000',
  BETTER_AUTH_URL: BASE_URL,
  PUBLIC_APP_URL: BASE_URL,
  CORS_ORIGIN: BASE_URL,
  AUTH_DEV_TRUSTED_ORIGIN: '',
  E2E_EMAIL_OUTBOX: OUTBOX_FILE,
  E2E_DISABLE_CACHES: '1',
  EMAIL_API_KEY: '',
  EMAIL_FROM: '',
  LOCATIONIQ_API_KEY: 'e2e-fake-key',
  LOCATIONIQ_BASE_URL: STUB_URL,
  // O PUT para `e2e.r2.cloudflarestorage.com` nunca sai do navegador: o
  // `fixtures/media.ts` responde. A assinatura com chave falsa é a real.
  CF_ACCOUNT_ID: 'e2e',
  R2_MEDIA_ACCESS_KEY_ID: 'e2e-fake-key',
  R2_MEDIA_SECRET_ACCESS_KEY: 'e2e-fake-secret',
  MEDIA_PUBLIC_ORIGIN,
  // Leitura e remoção do servidor no bucket vão ao stub (`/r2/*`), que
  // guarda o que o `fixtures/media.ts` repassou do `PUT`.
  R2_MEDIA_API_BASE_URL: `${STUB_URL}/r2`,
  STRIPE_SECRET_KEY: 'sk_test_e2e_fake_key',
  STRIPE_WEBHOOK_SECRET,
  // O SDK do Stripe fala com o stub (`/v1/*` em `stubs/server.ts`).
  STRIPE_API_BASE_URL: STUB_URL,
  // Pix ligado (Pix anual): a AbacatePay é o stub (`/v2/*`), e o webhook
  // aceita avisos assinados com este segredo (`fixtures/abacatepay.ts`).
  // Contratar abre a janela "Como você quer pagar?" com cartão e Pix.
  ABACATE_PAY_API_KEY: 'abc_dev_e2e_fake_key',
  ABACATE_PAY_WEBHOOK_SECRET,
  ABACATE_PAY_API_BASE_URL: STUB_URL,
  UPSTASH_REDIS_REST_URL: '',
  UPSTASH_REDIS_REST_TOKEN: '',
  VITE_MAP_TILES_URL: `${STUB_URL}/tiles.json`,
  VITE_POSTHOG_KEY: '',
  VITE_SENTRY_DSN: '',
  SENTRY_API_TOKEN: '',
  // Sem análise em `vite dev` o aviso de cookies não existiria. Isto liga só
  // o aviso; `fixtures/test.ts` já o deixa respondido em todo teste.
  VITE_E2E_CONSENT_BANNER: '1',
  // Turnstile desligado: o navegador da suíte não alcança a Cloudflare. O
  // alcance do plugin é coberto por `packages/auth/src/captcha-scope.test.ts`.
  TURNSTILE_SECRET_KEY: '',
  VITE_TURNSTILE_SITE_KEY: ''
}
