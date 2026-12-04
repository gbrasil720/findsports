import { storageState } from '../../fixtures/auth'
import { query, resetAppConfig } from '../../fixtures/db'
import { expect, test } from '../../fixtures/test'
import { createUser } from '../../fixtures/users'

// Tela "IA" do Houdini (WEB-424, redesign com abas). Serial: grava
// `app_config` e lê o `ai_run` inteiro, globais.

test.use({ storageState: storageState('admin') })

test.beforeEach(async () => {
  await query('DELETE FROM ai_run')
  await query('DELETE FROM ai_override')
})
test.afterEach(async () => {
  await query('DELETE FROM ai_run')
  await query('DELETE FROM ai_override')
  await resetAppConfig()
})

const GEMINI = 'google/gemini-2.5-flash'
const LUNA = 'openai/gpt-6-luna'

/**
 * Braço A: uma conversa de duas mensagens com ação e outra que falhou; braço
 * B: uma mensagem com rota. Tudo nos últimos minutos.
 */
async function seedRuns() {
  const ana = await createUser({ name: 'Ana da IA' })
  const bia = await createUser({ name: 'Bia da IA' })
  const run = async (
    userId: string,
    variant: 'a' | 'b',
    minutesAgo: number,
    over: Record<string, unknown> = {}
  ) => {
    const model = variant === 'a' ? GEMINI : LUNA
    const row = {
      status: 'ok',
      useful: true,
      served_model: model,
      latency_ms: 800,
      cost_usd: 0.25,
      ...over
    }
    const [inserted] = await query<{ run_id: string }>(
      `INSERT INTO ai_run (run_id, user_id, feature, variant, assigned_model, served_model,
         status, useful, latency_ms, cost_usd, created_at)
       VALUES (gen_random_uuid()::text, $1, 'chat', $2, $3, $4, $5, $6, $7, $8, now() - make_interval(mins => $9))
       RETURNING run_id`,
      [
        userId,
        variant,
        model,
        row.served_model,
        row.status,
        row.useful,
        row.latency_ms,
        row.cost_usd,
        minutesAgo
      ]
    )
    return inserted?.run_id as string
  }
  const first = await run(ana.id, 'a', 3)
  await run(ana.id, 'a', 2)
  // A falha 1 min depois segue na mesma conversa (pausa menor que 30 min).
  await run(ana.id, 'a', 1, {
    status: 'error',
    useful: false,
    served_model: null,
    cost_usd: 0
  })
  const second = await run(bia.id, 'b', 2)
  await query(
    `INSERT INTO ai_action (id, run_id, kind) VALUES
       (gen_random_uuid()::text, $1, 'open_bar'), (gen_random_uuid()::text, $2, 'route')`,
    [first, second]
  )
  return { ana, bia }
}

test('Visão, Chat e Registro mostram os números; liga a IA e muda o peso', async ({
  page
}) => {
  const { ana } = await seedRuns()
  await page.goto('/houdini/ia')

  // Visão: desligada (padrão) e o gasto do mês contra o teto.
  const toggle = page.getByRole('switch', { name: 'A IA ligada' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  const status = page.getByRole('region', { name: 'Situação da IA' })
  await expect(status).toContainText('US$ 0,75 de US$ 40')

  // Ligar pede confirmação e grava sem prazo.
  await toggle.click()
  await page.getByRole('button', { name: 'Ligar a IA' }).click()
  await expect(page.getByText('ai.enabled lançado.')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  const [enabled] = await query<{ value: unknown; expires_at: unknown }>(
    `SELECT value, expires_at FROM app_config WHERE key = 'ai.enabled'`
  )
  expect(enabled).toEqual({ value: true, expires_at: null })

  // Cancelar não muda nada; confirmar desliga.
  await toggle.click()
  await page.getByRole('button', { name: 'Cancelar' }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await toggle.click()
  await page.getByRole('button', { name: 'Desligar a IA' }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')

  // Chat: A tem 3 mensagens, 2 úteis, 1 conversa com ação.
  await page.getByRole('tab', { name: 'Chat' }).click()
  await expect(page).toHaveURL(/aba=chat/)
  const row = (name: string) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name, exact: true }) })
  await expect(row('Mensagens')).toContainText('3')
  await expect(row('Respostas úteis')).toContainText('67%')
  await expect(row('Conversão (ação em 24 h)')).toContainText('100%')
  await expect(page.getByText('Ainda sem veredito.')).toBeVisible()

  // Peso: um controle só, o botão diz o antes e o depois; fica no Grimório.
  await page.getByRole('button', { name: 'Mudar pesos' }).click()
  const dialog = page.getByRole('dialog', { name: 'Pesos do teste do chat' })
  await expect(
    dialog.getByRole('button', { name: 'Fica em 50 / 50' })
  ).toBeDisabled()
  await dialog.getByRole('slider').fill('70')
  await dialog.getByRole('button', { name: 'Mudar para 70 / 30' }).click()
  await expect(page.getByText('ai.variant_weights lançado.')).toBeVisible()
  const [stored] = await query<{ value: { chat: unknown } }>(
    `SELECT value FROM app_config WHERE key = 'ai.variant_weights'`
  )
  expect(stored?.value.chat).toEqual({ a: 70, b: 30 })
  const [logged] = await query<{ actor_name: string }>(
    `SELECT actor_name FROM admin_action
     WHERE kind = 'config.set' AND target_id = 'ai.variant_weights'
     ORDER BY created_at DESC LIMIT 1`
  )
  expect(logged?.actor_name).toBe('E2E admin')

  // Recomendador: chave própria, desligada por padrão; a regra de parada à vista.
  await page.getByRole('tab', { name: 'Recomendador' }).click()
  await expect(page.getByText('Regra de parada')).toBeVisible()
  await expect(page.getByText('C · Clef-flash').first()).toBeVisible()
  const recToggle = page.getByRole('switch', { name: 'O teste ligado' })
  await expect(recToggle).toHaveAttribute('aria-checked', 'false')
  await recToggle.click()
  await page.getByRole('button', { name: 'Ligar o teste' }).click()
  await expect(page.getByText('ai.recommender_enabled lançado.')).toBeVisible()
  await expect(recToggle).toHaveAttribute('aria-checked', 'true')

  // Limites: quem mais gasta abre a ficha da pessoa.
  await page.getByRole('tab', { name: 'Limites' }).click()
  await expect(page.getByRole('link', { name: ana.name })).toBeVisible()

  // Registro: "Só falhas" deixa só o erro.
  await page.getByRole('tab', { name: 'Registro' }).click()
  await page.getByRole('button', { name: 'Só falhas' }).click()
  const log = page.getByRole('table').filter({ hasText: 'Quando' })
  await expect(log.getByRole('row')).toHaveCount(2)
  await expect(log).toContainText('erro')
})

test('exceção pelo ⋯ do Registro desliga a IA da pessoa e vai ao Grimório', async ({
  page
}) => {
  const { bia } = await seedRuns()
  await page.goto('/houdini/ia?aba=registro')

  await page
    .getByRole('button', { name: `Mais sobre a chamada de ${bia.name}` })
    .click()
  await page
    .getByRole('menuitem', { name: 'Exceção para Bia no chat…' })
    .click()
  const dialog = page.getByRole('dialog', { name: `Exceção para ${bia.name}` })
  await dialog.getByRole('radio', { name: /Desligar a IA/ }).check()
  await dialog.getByLabel('Motivo').fill('Conta de teste da equipe')
  await dialog.getByRole('button', { name: /Criar exceção até/ }).click()
  await expect(page.getByText('Exceção criada.')).toBeVisible()

  const [override] = await query<{ rule: string; feature: string }>(
    `SELECT rule, feature FROM ai_override
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [bia.id]
  )
  expect(override).toEqual({ rule: 'off', feature: 'chat' })
  const list = page.getByRole('region', { name: 'Exceções por pessoa' })
  await expect(list).toContainText(bia.name)

  await page.goto('/houdini/grimorio')
  await page.getByRole('button', { name: 'IA', exact: true }).click()
  // O Grimório só cresce: rodadas anteriores deixam linhas com o mesmo nome.
  await expect(
    page.getByText(`desligou a IA de ${bia.name} no chat`).first()
  ).toBeVisible()

  // Remover tira a exceção e também fica no Grimório.
  await page.goto('/houdini/ia?aba=registro')
  await list
    .getByRole('button', { name: `Remover a exceção de ${bia.name} no chat` })
    .click()
  await expect(page.getByText('Exceção removida.')).toBeVisible()
  const [revoked] = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ai_override
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [bia.id]
  )
  expect(revoked?.n).toBe(0)
})

test('limites salvam com confirmação e o servidor recusa o absurdo', async ({
  page
}) => {
  await page.goto('/houdini/ia?aba=limites')
  const card = page.getByRole('region', { name: 'Limites' })
  await card.getByLabel('Mensagens do chat no dia').fill('20')
  await card.getByRole('button', { name: 'Salvar limites' }).click()
  await expect(card).toContainText('mensagens do chat no dia de 10 para 20')
  await card.getByRole('button', { name: 'Confirmar limites' }).click()
  await expect(page.getByText('ai.limits lançado.')).toBeVisible()
  const [stored] = await query<{ value: { chatDailyMessages: number } }>(
    `SELECT value FROM app_config WHERE key = 'ai.limits'`
  )
  expect(stored?.value.chatDailyMessages).toBe(20)
  // A releitura traz o 20 como valor atual: sem mudança, salvar desliga.
  await expect(
    card.getByRole('button', { name: 'Salvar limites' })
  ).toBeDisabled()

  // Dia acima do mês: quem recusa é o servidor, com o motivo.
  await card.getByLabel('Mensagens do chat no dia').fill('150')
  await card.getByRole('button', { name: 'Salvar limites' }).click()
  await card.getByRole('button', { name: 'Confirmar limites' }).click()
  await expect(
    page.locator('[data-sonner-toast][data-type="error"]')
  ).toContainText(
    'Valor recusado: O limite do dia não pode passar do limite do mês.'
  )
})
