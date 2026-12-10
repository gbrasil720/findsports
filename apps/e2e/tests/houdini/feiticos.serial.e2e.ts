import type { Page } from '@playwright/test'
import { BASE_URL } from '../../env'
import { signIn, storageState } from '../../fixtures/auth'
import { query, resetAppConfig } from '../../fixtures/db'
import { createPub } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'
import { createUser } from '../../fixtures/users'

// Feitiços do Houdini (antes /internal/flags, WEB-181). Serial: grava
// `app_config`, global.

test.use({ storageState: storageState('admin') })
test.afterEach(resetAppConfig)

const KEY = 'rating.public_display'

const NAME = 'Nota pública dos bares'
const WEEKLY = 'weekly_games.config'

/** A linha do feitiço na lista, achada pela chave técnica. */
function spell(page: Page, key: string) {
  return page
    .locator('.hd-spell-row')
    .filter({ has: page.locator('code', { hasText: key }) })
}

/** O painel ao lado (no celular, a folha de baixo). */
function panel(page: Page) {
  return page.locator('.hd-spell-panel')
}

/**
 * A linha gravada e quantos minutos faltam para ela se desfazer. A conta é do
 * banco: `expires_at` é `timestamp` sem fuso, em UTC, e o `pg` o leria no fuso
 * de quem roda o teste.
 */
async function stored(key: string) {
  const [row] = await query<{ value: unknown; minutes_left: number | null }>(
    `SELECT value,
            round(extract(epoch FROM expires_at - (now() AT TIME ZONE 'UTC')) / 60)::int
              AS minutes_left
     FROM app_config WHERE key = $1`,
    [key]
  )
  return row
}

/** O que um visitante lê das chaves públicas, sem cache no E2E. */
async function publicConfig(page: Page) {
  const response = await page.request.get('/api/trpc/appConfig.getPublic')
  expect(response.ok()).toBe(true)
  return JSON.stringify(await response.json())
}

test('interruptor confirma com o prazo, grava e volta ao padrão', async ({
  page
}) => {
  await page.goto('/houdini/feiticos')
  const row = spell(page, KEY)
  const toggle = row.getByRole('switch', { name: NAME, exact: true })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')

  // Cancelar não grava.
  await toggle.click()
  await expect(panel(page)).toContainText(`Ligar ${NAME.toLowerCase()}?`)
  await panel(page).getByRole('button', { name: 'Cancelar' }).click()
  await expect(panel(page)).toHaveCount(0)
  expect(await stored(KEY)).toBeUndefined()

  // O prazo vem marcado em 1 h.
  await toggle.click()
  await panel(page).getByRole('button', { name: 'Ligar por 1 h' }).click()
  await expect(page.getByText(`${NAME}: ligado por 1 h.`)).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(row).toContainText('ligado, volta em')
  const after = await stored(KEY)
  expect(after?.value).toBe(true)
  expect(after?.minutes_left).toBe(60)
  expect(await publicConfig(page)).toContain(`"${KEY}":true`)

  // Desligar volta ao padrão: sem prazo para escolher.
  await toggle.click()
  await expect(panel(page)).toContainText('Volta ao padrão')
  await panel(page)
    .getByRole('button', { name: 'Desligar', exact: true })
    .click()
  await expect(page.getByText(`${NAME} voltou ao padrão.`)).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect(await stored(KEY)).toBeUndefined()
})

// WEB-387: o prazo escolhido vai para o banco; "Sem prazo" não expira.
test('o prazo escolhido vale para o feitiço lançado', async ({ page }) => {
  await page.goto('/houdini/feiticos')
  const row = spell(page, KEY)
  const toggle = row.getByRole('switch', { name: NAME, exact: true })

  await toggle.click()
  await panel(page).getByRole('button', { name: '15 min' }).click()
  await panel(page).getByRole('button', { name: 'Ligar por 15 min' }).click()
  await expect(row).toContainText('volta em 15 min')
  expect((await stored(KEY))?.minutes_left).toBe(15)

  await toggle.click()
  await panel(page)
    .getByRole('button', { name: 'Desligar', exact: true })
    .click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')

  await toggle.click()
  await panel(page).getByRole('button', { name: 'Sem prazo' }).click()
  await expect(panel(page)).toContainText('Fica assim até alguém mudar.')
  await panel(page).getByRole('button', { name: 'Ligar', exact: true }).click()
  await expect(page.getByText(`${NAME}: ligado.`)).toBeVisible()
  await expect(row.getByText('lançado', { exact: true })).toBeVisible()
  await expect(row).not.toContainText('volta em')
  const after = await stored(KEY)
  expect(after?.value).toBe(true)
  expect(after?.minutes_left).toBeNull()
})

test('a lista tem cada feitiço do registro, e os da IA levam à tela da IA', async ({
  page
}) => {
  // WEB-233: linha de chave que saiu do registro (cobrança, cidades do
  // cadastro de bar) pode seguir gravada até a migration de limpeza, e não
  // vira feitiço.
  for (const retired of [
    'billing.checkout_enabled',
    'billing.onboarding_trial',
    'billing.founder_coupon',
    'launch.pub_cities'
  ]) {
    await query(
      `INSERT INTO app_config (key, value) VALUES ($1, 'true'::jsonb)`,
      [retired]
    )
  }
  await page.goto('/houdini/feiticos')
  await expect(spell(page, KEY)).toBeVisible()
  const keys = await page
    .locator('.hd-spell-row code.hd-spell-key')
    .allTextContents()
  // A manutenção mora no cartão do topo; chave nova entra aqui.
  expect([...keys].sort()).toEqual([
    'ai.enabled',
    'ai.limits',
    'ai.recommender_enabled',
    'ai.transcript_emails',
    'ai.variant_weights',
    'rating.public_display',
    'search.tiered_plan_query',
    WEEKLY
  ])
  await expect(page.getByText('Manutenção do app')).toBeVisible()

  await spell(page, 'ai.limits').click()
  await expect(page).toHaveURL(/\/houdini\/ia$/)
})

test('feitiço de vários valores edita pelos campos e pelo JSON', async ({
  page
}) => {
  await page.goto('/houdini/feiticos')
  await spell(page, WEEKLY).click()
  const side = panel(page)
  const teto = side.getByLabel('Teto do mês (US$)')
  const lancar = side.getByRole('button', { name: 'Lançar' })

  // O limite sai do esquema do registro.
  await teto.fill('80')
  await expect(side.getByText('O máximo é 50.')).toBeVisible()
  await expect(lancar).toBeDisabled()

  await teto.fill('7,5')
  await side.getByRole('switch', { name: 'Cron' }).click()
  await lancar.click()
  await expect(page.getByText('Rotina e teto: lançado.')).toBeVisible()
  expect((await stored(WEEKLY))?.value).toEqual({
    enabled: true,
    monthlyBudgetUsd: 7.5
  })
  // "Sem prazo" é o padrão aqui.
  expect((await stored(WEEKLY))?.minutes_left).toBeNull()
  await expect(spell(page, WEEKLY)).toContainText('teto de US$ 7,50 no mês')

  // JSON inválido não grava; JSON fora do formato o servidor recusa.
  await spell(page, WEEKLY).click()
  // Pelo teclado: no celular o botão das devtools fica sobre o pé da folha.
  await side.getByRole('button', { name: 'Editar como JSON' }).focus()
  await page.keyboard.press('Enter')
  const json = side.getByLabel('Valor em JSON')
  await json.fill('verdadeiro')
  await side.getByRole('button', { name: 'Lançar' }).click()
  await expect(side.getByRole('alert')).toHaveText('JSON inválido.')
  await json.fill('{"enabled":"sim","monthlyBudgetUsd":5}')
  await side.getByRole('button', { name: 'Lançar' }).click()
  await expect(
    page.locator('[data-sonner-toast][data-type="error"]')
  ).toContainText('Valor recusado.')
  // O nome da conta de admin do setup (`createUser`), não o id dela.
  await expect(side).toContainText('por E2E admin')

  await side.getByRole('button', { name: 'Voltar ao padrão' }).click()
  await expect(page.getByText('Rotina e teto voltou ao padrão.')).toBeVisible()
  expect(await stored(WEEKLY)).toBeUndefined()
})

test('alteração de conta que não existe mais não mostra o id', async ({
  page
}) => {
  await query(
    `INSERT INTO app_config (key, value, updated_by) VALUES ($1, '{"enabled":true,"monthlyBudgetUsd":5}'::jsonb, 'conta-apagada')`,
    [WEEKLY]
  )
  await page.goto('/houdini/feiticos')
  await spell(page, WEEKLY).click()
  await expect(panel(page)).toContainText('Mudou em')
  await expect(panel(page)).not.toContainText('conta-apagada')
})

test('ligar rating.public_display mostra a ordem por avaliação na busca', async ({
  page
}) => {
  await page.goto('/houdini/feiticos')
  await spell(page, KEY)
    .getByRole('switch', { name: NAME, exact: true })
    .click()
  await panel(page).getByRole('button', { name: 'Ligar por 1 h' }).click()
  await expect(page.getByText(`${NAME}: ligado por 1 h.`)).toBeVisible()

  // A mesma aba vira torcedor: a busca lê a chave pública na carga seguinte.
  await page.context().clearCookies()
  await signIn(page, await createUser())
  await page.goto('/dashboard')
  await expect(page.getByRole('option', { name: 'Melhor nota' })).toHaveCount(1)
})

/** O que o app lê (WEB-466). */
async function appStatus(page: Page) {
  const response = await page.request.get('/api/app/status')
  expect(response.ok()).toBe(true)
  expect(response.headers()['cache-control']).toBe('no-store')
  return (
    (await response.json()) as {
      maintenance: { on: boolean; backAt: string | null }
    }
  ).maintenance
}

// WEB-466: a manutenção do app (26d, 26e), com a previsão. Ligada, o painel
// do bar e o Houdini continuam no ar.
test('manutenção do app liga com previsão, muda a previsão e desliga', async ({
  page,
  browser,
  extraHTTPHeaders
}) => {
  await page.goto('/houdini/feiticos')
  const card = page.locator('.hd-maint')
  const side = panel(page)

  await expect(card).toContainText('no ar')
  expect(await appStatus(page)).toEqual({ on: false, backAt: null })

  // Pede confirmação; cancelar não grava.
  await card.getByRole('button', { name: 'Pôr em manutenção…' }).click()
  await expect(side).toContainText('Pôr o app em manutenção?')
  await side.getByRole('button', { name: 'Cancelar' }).click()
  await expect(side).toHaveCount(0)
  expect(await stored('app.maintenance')).toBeUndefined()

  const before = Date.now()
  await card.getByRole('button', { name: 'Pôr em manutenção…' }).click()
  await side.getByRole('button', { name: 'Pôr em manutenção' }).click()
  await expect(page.getByText('App em manutenção.')).toBeVisible()
  await expect(card).toContainText('em manutenção')
  await expect(card).toContainText(
    /Previsão de volta \d\d:\d\d, faltam cerca de (1 h|55 min)\./
  )
  const on = await appStatus(page)
  expect(on.on).toBe(true)
  const minutes = (Date.parse(on.backAt ?? '') - before) / 60_000
  expect(minutes).toBeGreaterThan(59)
  expect(minutes).toBeLessThan(61)
  // Sem prazo: a manutenção só sai pelo botão.
  expect((await stored('app.maintenance'))?.minutes_left).toBeNull()

  // O Grimório anota quem ligou.
  const [entry] = await query<{ actor_name: string }>(
    `SELECT actor_name FROM admin_action
     WHERE kind = 'config.set' AND target_id = 'app.maintenance'
     ORDER BY created_at DESC LIMIT 1`
  )
  expect(entry?.actor_name).toBe('E2E admin')

  // O painel do bar segue no ar: a validação do código abre.
  const pubContext = await browser.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders
  })
  try {
    const pubPage = await pubContext.newPage()
    await signIn(
      pubPage,
      (await createPub({ subscription: { plan: 'elite' } })).user
    )
    await pubPage.goto('/admin/validate')
    await expect(pubPage.getByLabel('Código', { exact: true })).toBeVisible()
  } finally {
    await pubContext.close()
  }

  // Nova previsão: sem previsão, o app não mostra contagem.
  await card.getByRole('button', { name: 'Tirar da manutenção…' }).click()
  await side.getByRole('button', { name: 'Sem previsão' }).click()
  await side.getByRole('button', { name: 'Mudar a previsão' }).click()
  await expect(card).toContainText('Sem previsão de volta')
  expect(await appStatus(page)).toEqual({ on: true, backAt: null })

  await page.reload()
  await card.getByRole('button', { name: 'Tirar da manutenção…' }).click()
  await expect(side).toContainText('Tirar o app da manutenção?')
  await side.getByRole('button', { name: 'Tirar da manutenção' }).click()
  await expect(page.getByText('App de volta ao ar.')).toBeVisible()
  await expect(card).toContainText('no ar')
  expect(await appStatus(page)).toEqual({ on: false, backAt: null })
})
