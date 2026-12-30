import 'dotenv/config'
import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'

const rawEnv = createEnv({
  server: {
    // No Worker o banco vem do binding Hyperdrive, não daqui (WEB-201). Onde
    // ela é necessária, `resolveDatabaseUrl` recusa a falta no primeiro uso.
    DATABASE_URL: z.string().min(1).optional(),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    PUBLIC_APP_URL: z.url().optional(),
    AUTH_DEV_TRUSTED_ORIGIN: z.url().optional(),
    /**
     * Envio de e-mail (WEB-476): a MillionSend, ou qualquer API no mesmo
     * formato (`POST <EMAIL_API_URL>/emails`, Bearer).
     */
    EMAIL_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.email().optional(),
    // https: a chave vai no cabeçalho de cada envio.
    EMAIL_API_URL: z
      .url({ protocol: /^https$/ })
      .default('https://api.millionsend.com'),
    /**
     * `console`: o e-mail vai para o log (com o link, que é como se testa)
     * e conta como entregue, mesmo com `EMAIL_API_KEY`. Só para o Worker de
     * preview, cujo banco é cópia de produção com e-mails reais. Sem ela,
     * produção sem chave de e-mail continua falhando alto.
     */
    EMAIL_DELIVERY: z.literal('console').optional(),
    /**
     * Push do app pela Expo (WEB-416, `packages/api/src/lib/push.ts`, que lê
     * `process.env` direto). `console`: a notificação vai para o log, como o
     * e-mail no preview, cujo banco tem aparelhos de gente de verdade.
     * `EXPO_ACCESS_TOKEN` só é exigida se o projeto da Expo ligar o envio
     * protegido ("Enhanced Security for Push Notifications").
     */
    PUSH_DELIVERY: z.literal('console').optional(),
    /**
     * `1` liga o lembrete por push do cron de 15 min. Desligada (padrão em
     * produção e no preview), o cron não consulta o banco. Ligar junto com o
     * EAS (`projectId`) e o Firebase, quando houver aparelho para receber.
     */
    PUSH_ENABLED: z.literal('1').optional(),
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    /**
     * Cobrança pelo Stripe (WEB-31). O modo vem da própria chave: `_test_` é o
     * sandbox, `_live_` cobra de verdade — por isso a chave viva é recusada
     * fora do domínio de produção, logo abaixo. Aceita a chave secreta padrão
     * (`sk_`) e a restrita (`rk_`), que é a de produção.
     *
     * Opcionais, como a LocationIQ: faltando, só a cobrança para (checkout,
     * portal e webhook respondem erro) e o resto do app sobe.
     */
    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^(sk|rk)_(test|live)_/, 'STRIPE_SECRET_KEY inválida')
      .optional(),
    STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
    /**
     * Pix Automático pela AbacatePay. Como no Stripe, o modo vem da chave:
     * `abc_dev_` é o Modo Teste, `abc_prod_` debita de verdade e só vale no
     * domínio de produção. Faltando, o Pix some de `/plan` e o resto segue.
     * O segredo do webhook é o que se escolhe ao criá-lo no dashboard.
     */
    ABACATE_PAY_API_KEY: z
      .string()
      .regex(/^abc_(dev|prod)_/, 'ABACATE_PAY_API_KEY inválida')
      .optional(),
    ABACATE_PAY_WEBHOOK_SECRET: z.string().min(32).optional(),
    /**
     * Assinatura pela App Store: segredo do webhook V2 do Superwall, mostrado
     * uma vez ao criá-lo. Faltando, o webhook responde 503 e o Superwall
     * reenvia.
     */
    SUPERWALL_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_/, 'SUPERWALL_WEBHOOK_SECRET inválido')
      .optional(),
    /**
     * Fotos de bar e avatares no bucket R2 `onside-media` (WEB-202). O
     * servidor assina um PUT com a chave S3 do bucket e o navegador sobe
     * direto; a leitura sai de `MEDIA_PUBLIC_ORIGIN`.
     *
     * Opcionais, como a LocationIQ: faltando, só o upload de foto para, com
     * mensagem própria — o deploy pode chegar antes das variáveis.
     */
    R2_MEDIA_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_MEDIA_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // Vira subdomínio da URL de upload: só letra e dígito.
    CF_ACCOUNT_ID: z
      .string()
      .regex(/^[a-zA-Z0-9]+$/, 'CF_ACCOUNT_ID inválido')
      .optional(),
    MEDIA_PUBLIC_ORIGIN: z.url({ protocol: /^https$/ }).optional(),
    /**
     * Geocoding do cadastro de bar (WEB-73). Era `GOOGLE_MAPS_API_KEY`, um
     * SKU faturado que parou de responder quando o trial do Google Cloud
     * acabou; agora é a LocationIQ, cujo tier grátis (5.000/dia) cobre o
     * volume com folga — geocoding só roda em `createPub` e no `update` com
     * endereço alterado.
     *
     * Opcional no esquema, como as outras: faltando, só o cadastro de bar
     * para, com mensagem própria. Obrigatória aqui derrubaria o app inteiro.
     */
    LOCATIONIQ_API_KEY: z.string().min(1).optional(),
    /**
     * Cloudflare Turnstile no cadastro, no login, na recuperação de senha e
     * no reenvio da verificação. Obrigatório em produção no domínio
     * `onside.sh` (recusa logo abaixo). Fora dele, ausente, a verificação no
     * servidor fica desligada (um log no boot de produção). Presente, o token
     * passa a ser obrigatório — então a site key (`VITE_TURNSTILE_SITE_KEY`)
     * precisa estar no build ANTES deste segredo.
     */
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    /**
     * AI Gateway por onde passa toda chamada de IA (WEB-424): `onside-prod`
     * e `onside-preview`, no `wrangler.jsonc`, com teto de gasto e logs.
     * Ausente em produção, a IA não chama ninguém: sem Gateway não há teto.
     * No `vite dev` vale o `default` da conta.
     */
    AI_GATEWAY_ID: z
      .string()
      .regex(/^[a-z0-9-]+$/, 'AI_GATEWAY_ID inválido')
      .optional(),
    /**
     * Jogos da semana (WEB-433). `CF_API_TOKEN`: token da API da Cloudflare
     * com Browser Rendering e Workers AI (Web Search), para a busca e a
     * leitura das páginas; sem ele a rotina não busca (em `development` vale
     * o token do login do `wrangler`). `FOOTBALL_DATA_API_KEY`: calendário do
     * football-data.org (plano grátis, com a atribuição onde o dado aparece);
     * sem ela, o catálogo sai só da busca.
     */
    CF_API_TOKEN: z.string().min(1).optional(),
    /**
     * Leitura dos erros do Sentry no Bastidores (`lib/sentry-issues.ts`), só
     * com o escopo `event:read`. O envio usa o DSN, que é público.
     */
    SENTRY_API_TOKEN: z.string().min(1).optional(),
    FOOTBALL_DATA_API_KEY: z.string().min(1).optional(),
    /**
     * Chaves só do E2E (WEB-174, `docs/e2e.md`). Recusadas em produção logo
     * abaixo: qualquer uma delas troca um serviço real por um dublê.
     *
     * `E2E_EMAIL_OUTBOX`: arquivo JSONL onde os e-mails são gravados em vez
     * de ir para a API de e-mail. `E2E_DISABLE_CACHES=1`: zera os caches de servidor
     * (TTL e cookie de sessão). `LOCATIONIQ_BASE_URL`: stub do geocoding.
     * `STRIPE_API_BASE_URL`: stub da API do Stripe.
     * `ABACATE_PAY_API_BASE_URL`: stub da API da AbacatePay (WEB-536).
     * `R2_MEDIA_API_BASE_URL`: stub do R2 para o que o servidor lê e apaga
     * no bucket (o `PUT` assinado continua no host do R2).
     */
    E2E_EMAIL_OUTBOX: z.string().min(1).optional(),
    E2E_DISABLE_CACHES: z.literal('1').optional(),
    LOCATIONIQ_BASE_URL: z.url().optional(),
    STRIPE_API_BASE_URL: z.url().optional(),
    ABACATE_PAY_API_BASE_URL: z.url().optional(),
    R2_MEDIA_API_BASE_URL: z.url().optional(),
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development')
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true
})

// Lidas do `process.env` cru, porque o resolver do banco não importa este
// módulo. A recusa vale para todas, inclusive as que não estão no esquema.
const TEST_ONLY_ENV_KEYS = [
  'E2E_DATABASE_URL',
  'E2E_EMAIL_OUTBOX',
  'E2E_DISABLE_CACHES',
  'LOCATIONIQ_BASE_URL',
  'STRIPE_API_BASE_URL',
  'ABACATE_PAY_API_BASE_URL',
  'R2_MEDIA_API_BASE_URL'
]

if (rawEnv.NODE_ENV === 'production') {
  const set = TEST_ONLY_ENV_KEYS.filter((key) => process.env[key])
  if (set.length > 0) {
    throw new Error(
      `Variáveis só de E2E recusadas em produção: ${set.join(', ')}.`
    )
  }
}

// O preview também roda com NODE_ENV=production; o que o separa de produção é
// o domínio. Lá o console engoliria e-mail de verdade e logaria tokens.
if (
  rawEnv.EMAIL_DELIVERY === 'console' &&
  rawEnv.PUBLIC_APP_URL &&
  /(^|\.)onside\.sh$/.test(new URL(rawEnv.PUBLIC_APP_URL).hostname)
) {
  throw new Error('EMAIL_DELIVERY=console recusada no domínio de produção.')
}

// Sem o Turnstile, cadastro, login e envios de e-mail ficam só com o limite
// por IP. Em produção ele é obrigatório; o preview (outro domínio) segue livre.
if (
  rawEnv.NODE_ENV === 'production' &&
  !rawEnv.TURNSTILE_SECRET_KEY &&
  rawEnv.PUBLIC_APP_URL &&
  /(^|\.)onside\.sh$/.test(new URL(rawEnv.PUBLIC_APP_URL).hostname)
) {
  throw new Error('TURNSTILE_SECRET_KEY é obrigatória no domínio de produção.')
}

// O preview e o `vite dev` não podem cobrar cartão de verdade: chave viva do
// Stripe só no domínio de produção.
if (
  rawEnv.STRIPE_SECRET_KEY &&
  /^(sk|rk)_live_/.test(rawEnv.STRIPE_SECRET_KEY)
) {
  const host = new URL(rawEnv.PUBLIC_APP_URL ?? rawEnv.BETTER_AUTH_URL).hostname
  if (!/(^|\.)onside\.sh$/.test(host)) {
    throw new Error(
      'STRIPE_SECRET_KEY viva recusada fora do domínio de produção.'
    )
  }
}

// Sem o segredo, o webhook do Stripe responde 500 a todo aviso e a assinatura
// paga não chega à `subscription`. Em produção (e no preview), não sobe.
if (
  rawEnv.NODE_ENV === 'production' &&
  rawEnv.STRIPE_SECRET_KEY &&
  !rawEnv.STRIPE_WEBHOOK_SECRET
) {
  throw new Error(
    'STRIPE_WEBHOOK_SECRET é obrigatória em produção junto com STRIPE_SECRET_KEY.'
  )
}

// Mesma regra para o Pix: chave de produção da AbacatePay só em onside.sh.
if (rawEnv.ABACATE_PAY_API_KEY?.startsWith('abc_prod_')) {
  const host = new URL(rawEnv.PUBLIC_APP_URL ?? rawEnv.BETTER_AUTH_URL).hostname
  if (!/(^|\.)onside\.sh$/.test(host)) {
    throw new Error(
      'ABACATE_PAY_API_KEY de produção recusada fora do domínio de produção.'
    )
  }
}

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  'localhost.',
  '127.0.0.1',
  '0.0.0.0',
  '[::1]'
])

export function resolvePublicAppUrl(
  publicAppUrl: string | undefined,
  betterAuthUrl: string,
  nodeEnv: 'development' | 'production' | 'test'
): string {
  if (nodeEnv === 'production') {
    if (!publicAppUrl) {
      throw new Error('PUBLIC_APP_URL é obrigatória em produção.')
    }

    const url = new URL(publicAppUrl)
    if (url.protocol !== 'https:' || LOCAL_HOSTNAMES.has(url.hostname)) {
      throw new Error(
        'PUBLIC_APP_URL deve apontar para um endereço HTTPS público em produção.'
      )
    }
  }

  return publicAppUrl ?? betterAuthUrl
}

export const env = rawEnv

export function getPublicAppUrl(): string {
  return resolvePublicAppUrl(
    rawEnv.PUBLIC_APP_URL,
    rawEnv.BETTER_AUTH_URL,
    rawEnv.NODE_ENV
  )
}
