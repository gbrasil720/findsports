import { randomUUID } from 'node:crypto'
import type {
  APIRequestContext,
  Page,
  PlaywrightWorkerArgs
} from '@playwright/test'
import { BASE_URL } from '../../env'
import { signIn } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import {
  createEvent,
  days,
  hours,
  pubAt,
  signInFanAt,
  trpc,
  uniqueSpot
} from '../../fixtures/fan'
import { answerCookieConsent, expect, test } from '../../fixtures/test'

// "Vou assistir aqui" e `/dashboard/games` (Minha agenda), desde que a reserva
// de mesa saiu do produto (16/10/2026): no bar Elite quem marca recebe na hora
// o código do balcão; fora do Elite, só a presença.

/** "A7K·29", como a tela mostra (`formatCode`). */
const shown = (code: string) => `${code.slice(0, 3)}·${code.slice(3)}`

/** Código ativo do torcedor no jogo, como `attendance-ticket.ts` grava. */
async function ticketOf(userId: string, eventId: string) {
  const [row] = await query<{
    status: string
    code: string
    max_uses: number
    retired: boolean
  }>(
    `SELECT r.status, c.code, c.max_uses,
            c.retired_at IS NOT NULL AS retired
       FROM reservation r JOIN reservation_code c ON c.reservation_id = r.id
      WHERE r.user_id = $1 AND r.event_id = $2`,
    [userId, eventId]
  )
  return row
}

const attendanceOf = async (userId: string, eventId: string) =>
  (
    await query(
      'SELECT 1 FROM attendance WHERE user_id = $1 AND event_id = $2',
      [userId, eventId]
    )
  ).length

/** Abre Minha agenda pelo menu da conta, como o torcedor chega lá. */
async function openMyGames(page: Page) {
  await page.getByRole('button', { name: /^Menu da conta de / }).click()
  await page.getByRole('menuitem', { name: 'Minha agenda' }).click()
  await expect(page).toHaveURL(/\/dashboard\/games$/)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Minha agenda' })
  ).toBeVisible()
}

/** Sessão do dono do bar, para validar pela API. */
async function ownerApi(
  playwright: PlaywrightWorkerArgs['playwright'],
  user: { email: string; password: string }
): Promise<APIRequestContext> {
  const owner = await playwright.request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: { 'x-forwarded-for': `10.178.${Date.now() % 250}.1` }
  })
  const login = await owner.post('/api/auth/sign-in/email', {
    data: { email: user.email, password: user.password },
    headers: { origin: BASE_URL }
  })
  expect(login.ok()).toBe(true)
  return owner
}

test('bar Elite: marcar dá o código na hora, Minha agenda o mostra e desmarcar o aposenta', async ({
  page
}) => {
  const spot = uniqueSpot()
  const pub = await pubAt(spot, {
    bar: { house_offer: 'Chopp em dobro no intervalo' }
  })
  const freeText = `Código ${randomUUID().slice(0, 6)}`
  const eventId = await createEvent({
    barId: pub.barId,
    startsAt: days(2),
    freeText
  })
  const fan = await signInFanAt(page, spot)

  await page.goto(`/pub/${pub.barId}`)
  const game = page.locator('#today')
  await expect(game).toContainText(freeText)
  await game.getByRole('button', { name: 'Vou assistir aqui' }).click()
  // O código sai na hora, no próprio cartão do jogo.
  await expect(game).toContainText('VOCÊ VAI')
  await expect(game).toContainText('SEU CÓDIGO')

  await expect
    .poll(() => ticketOf(fan.id, eventId))
    .toMatchObject({
      status: 'confirmed',
      max_uses: 1,
      retired: false
    })
  const ticket = await ticketOf(fan.id, eventId)
  if (!ticket) throw new Error('código não emitido')
  await expect(game).toContainText(
    `${ticket.code.slice(0, 3)} ${ticket.code.slice(3)}`
  )

  // A página do bar não tem o menu da conta do app: ele está no dashboard.
  await page.goto('/dashboard')
  await openMyGames(page)
  const card = page.getByRole('article', { name: pub.name })
  await expect(card).toContainText(shown(ticket.code))
  // A oferta do jogo vai no ingresso do balcão.
  await card.getByRole('link', { name: 'Mostrar no balcão' }).click()
  await expect(page.getByText('Chopp em dobro no intervalo')).toBeVisible()
  await page.getByRole('link', { name: 'Minha agenda' }).last().click()

  await card.getByRole('button', { name: 'Desmarcar' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByText('Nada marcado', { exact: true })).toBeVisible()
  expect(await ticketOf(fan.id, eventId)).toMatchObject({
    status: 'cancelled',
    retired: true
  })
  expect(await attendanceOf(fan.id, eventId)).toBe(0)
})

test('fora do Elite, marcar não dá código', async ({ page }) => {
  const spot = uniqueSpot()
  const pub = await pubAt(spot, {
    subscription: { plan: 'pro' },
    bar: { house_offer: 'Oferta guardada' }
  })
  const freeText = `Sem código ${randomUUID().slice(0, 6)}`
  const eventId = await createEvent({
    barId: pub.barId,
    startsAt: days(2),
    freeText
  })
  const fan = await signInFanAt(page, spot)

  await page.goto(`/pub/${pub.barId}`)
  const game = page.locator('#today')
  await expect(game).toContainText(freeText)
  await game.getByRole('button', { name: 'Vou assistir aqui' }).click()
  await expect(game).toContainText('VOCÊ VAI')
  await expect(game).not.toContainText('SEU CÓDIGO')
  await expect.poll(() => attendanceOf(fan.id, eventId)).toBe(1)
  expect(
    await query('SELECT 1 FROM reservation WHERE user_id = $1', [fan.id])
  ).toEqual([])

  // A página do bar não tem o menu da conta do app: ele está no dashboard.
  await page.goto('/dashboard')
  await openMyGames(page)
  const card = page.getByRole('article', { name: pub.name })
  await expect(card).toContainText('Faça check-in quando chegar')
  await expect(card).not.toContainText('CÓDIGO')
  await expect(card).not.toContainText('Oferta guardada')
})

// WEB-259: código validado no balcão trava o desmarcar.
test('código validado aparece em Minha agenda e não deixa desmarcar', async ({
  page,
  playwright
}) => {
  const spot = uniqueSpot()
  const pub = await pubAt(spot)
  const freeText = `Validado ${randomUUID().slice(0, 6)}`
  const fan = await signInFanAt(page, spot)
  // Daqui a 1h: a janela de validação já abriu e o jogo ainda não começou.
  const eventId = await createEvent({
    barId: pub.barId,
    startsAt: hours(1),
    freeText
  })
  await trpc(page.request, 'attendance.set', { eventId, attending: true })
  const ticket = await ticketOf(fan.id, eventId)
  if (!ticket) throw new Error('código não emitido')

  const owner = await ownerApi(playwright, pub.user)
  const found = await trpc<{ codeId: string }>(
    owner,
    'reservationValidation.lookup',
    { code: ticket.code }
  )
  await trpc(owner, 'reservationValidation.registerArrival', {
    codeId: found.codeId,
    requestId: randomUUID()
  })
  await owner.dispose()

  await page.goto('/dashboard/games')
  const card = page.getByRole('article', { name: pub.name })
  await expect(card).toContainText('Validado')
  await expect(card).toContainText(shown(ticket.code))
  await expect(card.getByRole('button', { name: 'Desmarcar' })).toHaveCount(0)

  await page.goto(`/pub/${pub.barId}`)
  const game = page.locator('#today')
  await expect(game).toContainText('VALIDADO NO BALCÃO')
  await expect(game.getByRole('button', { name: 'Não vou mais' })).toHaveCount(
    0
  )

  // O servidor recusa mesmo sem o botão.
  const refused = await page.request.post('/api/trpc/attendance.set', {
    data: { eventId, attending: false },
    headers: { origin: BASE_URL }
  })
  expect(refused.status()).toBe(409)
  expect(await ticketOf(fan.id, eventId)).toMatchObject({
    status: 'confirmed',
    retired: false
  })
  expect(await attendanceOf(fan.id, eventId)).toBe(1)
})

// WEB-360: bar fora do ar (teste vencido ou assinatura encerrada). O código
// continua valendo, e só quem marcou jogo lá lê que o bar saiu da Onside.
test('bar fora do ar: Minha agenda diz que o código vale, e a página do bar diz que ele saiu', async ({
  page,
  browser
}) => {
  const OFF_AIR =
    'Este bar não está mais na Onside. Seu código continua valendo: mostre no balcão.'
  const spot = uniqueSpot()
  const pub = await pubAt(spot)
  const freeText = `Fora do ar ${randomUUID().slice(0, 6)}`
  const fan = await signInFanAt(page, spot)
  const eventId = await createEvent({
    barId: pub.barId,
    startsAt: hours(1),
    freeText
  })
  await trpc(page.request, 'attendance.set', { eventId, attending: true })
  const ticket = await ticketOf(fan.id, eventId)
  if (!ticket) throw new Error('código não emitido')

  // No ar, o nome do bar leva ao perfil.
  await page.goto('/dashboard/games')
  const card = page.getByRole('article', { name: pub.name })
  await expect(card.getByRole('link', { name: pub.name })).toBeVisible()
  await expect(card).not.toContainText('não está mais na Onside')

  // Teste vencido, como a reconciliação diária o deixa (WEB-357).
  await query(
    `UPDATE subscription SET status = 'trialing', current_period_end = $2
      WHERE bar_id = $1`,
    [pub.barId, days(-1)]
  )
  await query('UPDATE bar SET is_active = false WHERE id = $1', [pub.barId])

  await page.goto('/dashboard/games')
  await expect(card).toContainText(shown(ticket.code))
  await expect(card).toContainText(OFF_AIR)
  await expect(card.getByRole('link', { name: pub.name })).toHaveCount(0)

  // Link antigo para o perfil: a página diz que o bar saiu e onde o código
  // está.
  await page.goto(`/pub/${pub.barId}`)
  await expect(
    page.getByRole('heading', { level: 1, name: /Este bar saiu/ })
  ).toBeVisible()
  await expect(page.getByText('O seu código continua valendo')).toBeVisible()
  await page.getByRole('link', { name: 'Minha agenda' }).last().click()
  await expect(page).toHaveURL(/\/dashboard\/games$/)

  // Sem sessão: a mesma página, sem o nome do bar no título.
  const anonymous = await browser.newContext({ baseURL: BASE_URL })
  await answerCookieConsent(anonymous)
  const anonymousPage = await anonymous.newPage()
  await anonymousPage.goto(`/pub/${pub.barId}`)
  await expect(
    anonymousPage.getByRole('heading', { level: 1, name: /Este bar saiu/ })
  ).toBeVisible()
  await expect(anonymousPage).toHaveTitle('Bar fora do ar — Onside')
  await expect(anonymousPage.getByText(pub.name)).toHaveCount(0)
  await anonymous.close()

  // "Continua valendo" é verdade: o dono do bar fora do ar ainda valida.
  await page.context().clearCookies()
  await signIn(page, pub.user)
  await page.goto('/admin/validate')
  await page.getByLabel('Código', { exact: true }).fill(ticket.code)
  await page.getByRole('button', { name: 'Buscar código' }).click()
  await expect(
    page.getByRole('heading', { level: 3, name: fan.name })
  ).toBeVisible()
})

// "Tirar do ar" em Hoje: quem marcou lê o aviso, e o código some até o jogo
// voltar.
test('jogo tirado do ar: Minha agenda avisa, e o código só volta com o jogo', async ({
  page
}) => {
  const CALLED_OFF = 'O bar avisou que não vai mais passar.'
  const spot = uniqueSpot()
  const pub = await pubAt(spot)
  const fan = await signInFanAt(page, spot)
  const eventId = await createEvent({
    barId: pub.barId,
    startsAt: hours(1),
    freeText: `Tirado do ar ${randomUUID().slice(0, 6)}`
  })
  await trpc(page.request, 'attendance.set', { eventId, attending: true })
  const ticket = await ticketOf(fan.id, eventId)
  if (!ticket) throw new Error('código não emitido')

  await page.goto('/dashboard/games')
  const card = page.getByRole('article', { name: pub.name })
  await expect(card).toContainText(shown(ticket.code))
  await expect(card).not.toContainText(CALLED_OFF)

  await query('UPDATE event SET published_at = NULL WHERE id = $1', [eventId])
  await page.goto('/dashboard/games')
  await expect(card).toContainText(CALLED_OFF)
  await expect(card).not.toContainText(shown(ticket.code))
  await expect(card.getByRole('button', { name: 'Estou aqui' })).toHaveCount(0)
  // Quem já tinha a tela do código aberta também lê o porquê.
  await page.goto(`/dashboard/codigo/${eventId}`)
  await expect(page.getByText(CALLED_OFF)).toBeVisible()

  await query('UPDATE event SET published_at = now() WHERE id = $1', [eventId])
  await page.goto(`/dashboard/codigo/${eventId}`)
  await expect(page.getByText(shown(ticket.code))).toBeVisible()
})

// Marcar "Vou assistir aqui" libera a avaliação; em Minha agenda o jogo que
// passou ganha "Avaliar", que abre o dashboard com esse jogo na frente.
test('jogo encerrado com avaliação aberta: Avaliar leva ao card daquele jogo', async ({
  page
}) => {
  const spot = uniqueSpot()
  const pub = await pubAt(spot)
  const fan = await signInFanAt(page, spot)
  const tag = randomUUID().slice(0, 6)
  const recent = `Recente ${tag}`
  const older = `Antigo ${tag}`
  const recentId = await createEvent({
    barId: pub.barId,
    startsAt: hours(-5),
    freeText: recent
  })
  const olderId = await createEvent({
    barId: pub.barId,
    startsAt: hours(-30),
    freeText: older
  })
  for (const eventId of [recentId, olderId]) {
    await query('INSERT INTO attendance (user_id, event_id) VALUES ($1, $2)', [
      fan.id,
      eventId
    ])
  }

  await page.goto('/dashboard/games?aba=ant')
  const row = page.getByRole('listitem').filter({ hasText: older })
  await row.getByRole('link', { name: `Avaliar o ${pub.name}` }).click()
  await expect(page).toHaveURL(new RegExp(`/dashboard/avaliar/${olderId}$`))
  await expect(page.getByText(older)).toBeVisible()

  await page.getByRole('button', { name: 'Fui', exact: true }).click()
  await page.getByRole('button', { name: 'Voltaria', exact: true }).click()
  await page.getByRole('radio', { name: '4 estrelas' }).click()
  await page.getByRole('button', { name: 'Enviar avaliação' }).click()
  await expect
    .poll(async () =>
      (
        await query<{ would_return: boolean; stars: number }>(
          'SELECT would_return, stars FROM bar_rating WHERE actor_user_id = $1 AND event_id = $2',
          [fan.id, olderId]
        )
      ).map((r) => [r.would_return, r.stars])
    )
    .toEqual([[true, 4]])
})
