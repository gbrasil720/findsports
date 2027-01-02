import { randomUUID } from 'node:crypto'
import { signIn } from '../../fixtures/auth'
import { createEvent, createTicket } from '../../fixtures/going'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Aba "Quem vai" do painel (substituiu a fila de pedidos de reserva em
// 16/10/2026): por jogo, quem marcou "Vou assistir aqui" e quem já validou o
// código no balcão. Ninguém aprova nada.

test('lista quem vai por jogo e marca quem já validou', async ({ page }) => {
  const pub = await createPub()
  const { eventId, championship } = await createEvent(pub.barId)
  const arrived = await createTicket(eventId)
  const coming = await createTicket(eventId)
  await signIn(page, pub.user)

  // Um dos dois já passou no balcão.
  const found = await page.request.post(
    '/api/trpc/reservationValidation.lookup',
    { data: { code: arrived.code } }
  )
  const { codeId } = (await found.json()).result.data
  const registered = await page.request.post(
    '/api/trpc/reservationValidation.registerArrival',
    { data: { codeId, requestId: randomUUID() } }
  )
  expect(registered.ok()).toBe(true)

  await page.goto('/admin/quem-vai')
  await expect(
    page.getByRole('heading', { level: 1, name: 'Quem vai' })
  ).toBeVisible()
  const game = page.getByRole('article', { name: championship })
  await expect(game).toContainText(/1 de 2\s*chegou/)
  await expect(game.getByRole('button', { name: /^Chegaram/ })).toHaveText(
    /Chegaram\s*1/
  )
  await expect(
    game.getByRole('listitem').filter({ hasText: arrived.guestName })
  ).toContainText('Validou')
  await expect(
    game.getByRole('listitem').filter({ hasText: coming.guestName })
  ).not.toContainText('Validou')
  await expect(game.getByRole('listitem')).toHaveCount(2)

  // Filtro e busca pelo nome, dentro do jogo.
  await game.getByRole('button', { name: /^Chegaram/ }).click()
  await expect(game.getByRole('listitem')).toHaveCount(1)
  await expect(game.getByRole('listitem')).toContainText(arrived.guestName)
  await game.getByRole('button', { name: /^Todos/ }).click()
  await game.getByPlaceholder('Buscar pelo nome').fill(coming.guestName)
  await expect(game.getByRole('listitem')).toHaveCount(1)
  await expect(game.getByRole('listitem')).toContainText(coming.guestName)

  // "Validar código" abre a caixa da casca.
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Validar código' })
    .click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('o link "Ver os N" de Jogos leva ao jogo em Quem vai', async ({
  page
}) => {
  const pub = await createPub()
  const { eventId, championship } = await createEvent(pub.barId)
  await createTicket(eventId)
  await signIn(page, pub.user)
  await page.goto(`/admin/quem-vai#jogo-${eventId}`)
  await expect(page.locator(`#jogo-${eventId}`)).toBeInViewport()
  await expect(page.getByRole('article', { name: championship })).toBeVisible()
})

test('ninguém marcou: a aba diz que está vazia', async ({ page }) => {
  const pub = await createPub()
  await createEvent(pub.barId)
  await signIn(page, pub.user)
  await page.goto('/admin/quem-vai')
  await expect(page.getByText('Ninguém marcou ainda.')).toBeVisible()
})

test('link direto para Quem vai sem Elite cai em Hoje', async ({ page }) => {
  const pub = await createPub({ subscription: { plan: 'pro' } })
  await createEvent(pub.barId)
  await signIn(page, pub.user)
  await page.goto('/admin/quem-vai')
  await expect(page).toHaveURL(/\/admin$/)
  await page.getByRole('button', { name: /^Menu da conta/ }).click()
  const menu = page.getByRole('navigation', { name: 'Conta' })
  await expect(menu).toBeVisible()
  await expect(
    menu.getByRole('link', { name: 'Quem vai', exact: true })
  ).toHaveCount(0)
})

// WEB-341: o trial vence com código em aberto. O bar não ganha gente nova pela
// lista, mas ainda vê e valida quem já marcou.
test('trial Elite vencido com código em aberto: a aba Quem vai fica e o código valida', async ({
  page
}) => {
  const pub = await createPub({
    subscription: { status: 'trialing', currentPeriodEnd: inDays(-1) }
  })
  const { eventId } = await createEvent(pub.barId)
  const ticket = await createTicket(eventId, {
    offerSnapshot: 'Chopp em dobro'
  })
  await signIn(page, pub.user)

  await page.goto('/admin/quem-vai')
  const panel = page.locator('#painel-main')
  await expect(panel.getByRole('note')).toContainText(
    'A lista de quem vai é um recurso do plano Elite.'
  )
  await expect(panel).toContainText(ticket.guestName)

  await page.goto('/admin/validate')
  await page.getByLabel('Código', { exact: true }).fill(ticket.code)
  await page.getByRole('button', { name: 'Buscar código' }).click()
  await expect(
    page.getByRole('heading', { level: 3, name: ticket.guestName })
  ).toBeVisible()
  await expect(page.getByText('Chopp em dobro')).toBeVisible()
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Validar código' })
    .click()
  await page
    .getByRole('dialog', { name: 'Validar o código?' })
    .getByRole('button', { name: 'Sim, validar' })
    .click()
  await expect(
    page.getByText('Código validado. Libere a oferta da casa.')
  ).toBeVisible()
})

test('chegada recém-validada se desfaz no Quem vai, com confirmação', async ({
  page
}) => {
  const pub = await createPub()
  const { eventId, championship } = await createEvent(pub.barId)
  const arrived = await createTicket(eventId)
  await signIn(page, pub.user)

  const found = await page.request.post(
    '/api/trpc/reservationValidation.lookup',
    { data: { code: arrived.code } }
  )
  const { codeId } = (await found.json()).result.data
  const registered = await page.request.post(
    '/api/trpc/reservationValidation.registerArrival',
    { data: { codeId, requestId: randomUUID() } }
  )
  expect(registered.ok()).toBe(true)

  await page.goto('/admin/quem-vai')
  const game = page.getByRole('article', { name: championship })
  await expect(game).toContainText(/1 de 1\s*chegou/)
  await game
    .getByRole('button', { name: `Desfazer a chegada de ${arrived.guestName}` })
    .click()
  const confirm = page.getByRole('dialog', { name: 'Desfazer a chegada?' })
  await confirm.getByRole('button', { name: 'Sim, desfazer' }).click()
  await expect(game).toContainText(/1\s*marcou/)
  await expect(
    game.getByRole('listitem').filter({ hasText: arrived.guestName })
  ).not.toContainText('Validou')
})

test('chegada recém-validada se desfaz também no jogo aberto de Jogos', async ({
  page
}) => {
  const pub = await createPub()
  const { eventId } = await createEvent(pub.barId)
  const arrived = await createTicket(eventId)
  await signIn(page, pub.user)

  const found = await page.request.post(
    '/api/trpc/reservationValidation.lookup',
    { data: { code: arrived.code } }
  )
  const { codeId } = (await found.json()).result.data
  const registered = await page.request.post(
    '/api/trpc/reservationValidation.registerArrival',
    { data: { codeId, requestId: randomUUID() } }
  )
  expect(registered.ok()).toBe(true)

  await page.goto(`/admin/jogos?jogo=${eventId}`)
  const open = page.getByLabel('Jogo aberto')
  const person = open
    .getByRole('listitem')
    .filter({ hasText: arrived.guestName })
  await expect(person).toContainText('Validou')
  await open
    .getByRole('button', { name: `Desfazer a chegada de ${arrived.guestName}` })
    .click()
  await page
    .getByRole('dialog', { name: 'Desfazer a chegada?' })
    .getByRole('button', { name: 'Sim, desfazer' })
    .click()
  await expect(person).not.toContainText('Validou')
  await expect(person).toContainText('marcou')
})
