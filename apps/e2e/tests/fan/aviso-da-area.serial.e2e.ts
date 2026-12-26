import type { Page } from '@playwright/test'
import { signIn } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { signInFanAt, uniqueSpot } from '../../fixtures/fan'
import { print } from '../../fixtures/prints'
import { expect, test } from '../../fixtures/test'
import { createUser } from '../../fixtures/users'

// "Avisar quando tiver" na faixa do Explorar sem bar por perto com jogo
// (WEB-578). O e-mail em si é de `area-alerts.integration.test.ts`. Serial pela
// lista da semana, que é de todo mundo e aqui fica vazia.

const limpa = () => query('DELETE FROM weekly_game')
test.beforeEach(limpa)
test.afterEach(limpa)

const avisoDe = async (userId: string) =>
  (
    await query<{ latitude: string; longitude: string; radius_km: number }>(
      'SELECT latitude, longitude, radius_km FROM area_alert WHERE user_id = $1 AND sent_at IS NULL',
      [userId]
    )
  )[0]

const faixa = (page: Page) => page.locator('.jp-n:visible')
const LIGAR = 'Avisar quando tiver'
const ligado = (km: number) =>
  `Aviso ligado. Mandamos um e-mail quando um bar até ${km} km publicar jogo.`

test('torcedor liga, vê ligado só neste raio e desliga', async ({
  page
}, testInfo) => {
  const spot = uniqueSpot()
  const fan = await signInFanAt(page, spot)
  await page.goto('/dashboard?raio=5')
  const jp = faixa(page)
  const botao = jp.locator('.jp-av')
  await expect(botao).toHaveText(LIGAR)
  await print(page, testInfo, 'aviso-desligado', 600)

  // Salvando, o botão diz isso sem mudar de largura nem perder o foco.
  let soltar = () => {}
  const preso = new Promise<void>((ok) => {
    soltar = ok
  })
  await page.route(/areaAlerts\.turnOn/, async (route) => {
    await preso
    await route.continue()
  })
  const antes = await botao.boundingBox()
  await botao.click()
  await expect(jp.getByRole('button', { name: 'Ligando…' })).toBeFocused()
  expect((await botao.boundingBox())?.width).toBeCloseTo(antes?.width ?? 0, 0)
  soltar()
  await expect(jp.getByRole('status')).toHaveText(ligado(5))
  await expect(jp.getByRole('button', { name: 'Desligar aviso' })).toBeFocused()
  await print(page, testInfo, 'aviso-ligado', 600)

  const aviso = await avisoDe(fan.id)
  expect(aviso?.radius_km).toBe(5)
  expect(Number(aviso?.latitude)).toBeCloseTo(spot.latitude, 1)

  // Em toda largura cabe na faixa; abaixo de 360 px o botão desce.
  const tamanho = page.viewportSize()
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const caixa = await jp.boundingBox()
    const b = await botao.boundingBox()
    if (!caixa || !b) throw new Error('faixa sem caixa')
    expect(b.x + b.width, `${width} px`).toBeLessThanOrEqual(
      caixa.x + caixa.width
    )
    // "e-mail" numa linha só.
    expect(
      (await jp.locator('.jp-nq').boundingBox())?.height,
      `${width} px`
    ).toBeLessThan(25)
    await print(page, testInfo, `aviso-${width}`, 300)
  }
  if (tamanho) await page.setViewportSize(tamanho)

  // Outro raio não é o deste aviso; voltando, é. Recarregar guarda.
  await jp.getByRole('button', { name: 'Ver até 10 km' }).click()
  await expect(botao).toHaveText(LIGAR)
  await page.goto('/dashboard?raio=5')
  await expect(jp.getByRole('status')).toHaveText(ligado(5))

  await jp.getByRole('button', { name: 'Desligar aviso' }).click()
  await expect(botao).toHaveText(LIGAR)
  await expect(jp.getByRole('status')).toContainText('Nenhum bar até 5 km')
  expect(await avisoDe(fan.id)).toBeUndefined()
})

test('não ligou: avisa e deixa tentar de novo', async ({ page }) => {
  await signInFanAt(page, uniqueSpot())
  await page.route(/areaAlerts\.turnOn/, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: '[{"error":{"message":"x","code":-32600,"data":{"code":"BAD_REQUEST","httpStatus":400}}}]'
    })
  )
  await page.goto('/dashboard')
  const botao = faixa(page).locator('.jp-av')
  await botao.click()
  await expect(page.locator('.toast')).toHaveText(/Não deu para ligar o aviso/)
  await expect(botao).toHaveText(LIGAR)
})

test('visitante entra pela folha e volta com o aviso ligado', async ({
  page
}, testInfo) => {
  const fan = await createUser({ role: 'fan' })
  await page.context().setGeolocation(uniqueSpot())
  await page.goto('/dashboard?raio=10')
  await faixa(page).getByRole('button', { name: LIGAR }).click()

  const folha = page.getByRole('dialog', { name: 'Entre para ligar o aviso' })
  await expect(folha).toContainText('Quando um bar até 10 km publicar.')
  await print(page, testInfo, 'aviso-folha', 600)
  await folha.getByLabel('E-mail').fill(fan.email)
  await folha.getByLabel('Senha').fill(fan.password)
  await folha.getByRole('button', { name: 'Entrar e ligar o aviso' }).click()

  await expect(faixa(page).getByRole('status')).toHaveText(ligado(10))
  expect((await avisoDe(fan.id))?.radius_km).toBe(10)
})

test('conta nova: o aviso primeiro, as preferências depois, e volta ao mesmo lugar', async ({
  page
}) => {
  const fan = await createUser({ role: 'fan', onboardingCompleted: false })
  await page.context().setGeolocation(uniqueSpot())
  await page.goto('/dashboard?raio=10')
  await faixa(page).getByRole('button', { name: LIGAR }).click()
  const folha = page.getByRole('dialog', { name: 'Entre para ligar o aviso' })
  await folha.getByLabel('E-mail').fill(fan.email)
  await folha.getByLabel('Senha').fill(fan.password)
  await folha.getByRole('button', { name: 'Entrar e ligar o aviso' }).click()

  await expect(page).toHaveURL(/\/dashboard\/bem-vindo\?feito=area/)
  await expect(page.getByText('Conta criada e aviso ligado')).toBeVisible()
  await page.getByRole('button', { name: 'Depois' }).click()
  await expect(page).toHaveURL(/\/dashboard\?.*raio=10/)
  await expect(faixa(page).getByRole('status')).toHaveText(ligado(10))
})

test('link de fora pergunta antes de ligar', async ({ page }) => {
  const fan = await createUser({ role: 'fan' })
  await signIn(page, fan)
  await page.goto('/dashboard?acao=area.-2355_-4663_5')
  const cartao = page.getByRole('alertdialog', {
    name: 'Ligar o aviso de jogo até 5 km?'
  })
  await expect(cartao).toBeVisible()
  expect(await avisoDe(fan.id)).toBeUndefined()
  await cartao.getByRole('button', { name: 'Ligar aviso' }).click()
  await expect
    .poll(async () => (await avisoDe(fan.id))?.latitude)
    .toBe('-23.55')
})
