import type { Locator, Page } from '@playwright/test'
import { BASE_URL } from '../../env'
import { grantAdmin2fa, signIn } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { createPub } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'
import { createUser, type TestUser } from '../../fixtures/users'

// Pessoas do Houdini (antes /internal/manage-users, WEB-181). Sumir, trocar
// role e entrar na pele mudam sessão e conta, então cada teste entra com um
// admin próprio (com 2FA, que o Houdini e o servidor exigem) e age sobre um
// usuário próprio — nunca sobre as sessões prontas do setup. No celular a ficha abre em página
// inteira e papel e sumir ficam no ⋯.

const uniqueName = (prefix: string) =>
  `${prefix} ${crypto.randomUUID().slice(0, 8)}`

/**
 * Busca a pessoa pelo e-mail e abre a ficha dela: ao lado da lista no
 * computador, em página inteira no celular. A ficha é o `article` com o nome.
 */
async function openPerson(page: Page, user: TestUser) {
  await page.goto('/houdini/pessoas')
  await page.getByPlaceholder('Nome, e-mail ou id').fill(user.email)
  const row = page.getByRole('option').filter({ hasText: user.email })
  await expect(row).toHaveCount(1)
  await row.click()
  const ficha = page.getByRole('article', { name: user.name, exact: true })
  await expect(
    ficha.getByRole('heading', { name: user.name, exact: true })
  ).toBeVisible()
  return ficha
}

/** Papel e sumir: embaixo da ficha no computador, no ⋯ no celular. */
async function contaControls(page: Page, ficha: Locator, name: string) {
  const more = ficha.getByRole('button', { name: `Mais sobre ${name}` })
  if (!(await more.isVisible())) return ficha
  await more.click()
  return page.getByRole('dialog', { name: `Mais sobre ${name}` })
}

/** O `HoldButton`: segurar Enter por mais de um segundo confirma. */
async function hold(page: Page, button: Locator, ms = 1_400) {
  await button.focus()
  await page.keyboard.down('Enter')
  await page.waitForTimeout(ms)
  await page.keyboard.up('Enter')
}

// Entrar na pele troca de página por `window.location`, fora do `page.goto`
// que espera a hidratação. A faixa vem no HTML do servidor (WEB-196), então
// sem esperar o clique em "Tirar a pele" pode cair antes do handler.
async function waitForHydration(page: Page) {
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' })
}

function peleBanner(page: Page) {
  return page.getByRole('status').filter({ hasText: 'Você está na pele de' })
}

let admin: TestUser
test.beforeEach(async ({ page }) => {
  admin = await createUser({ role: 'admin', name: uniqueName('Admin') })
  await signIn(page, admin)
  await grantAdmin2fa(page, admin.email)
})

test('sumir com motivo bloqueia o login, vai ao Grimório; trazer de volta libera', async ({
  page,
  request
}) => {
  const target = await createUser({ name: uniqueName('Sumível') })
  const signInTarget = () =>
    request.post('/api/auth/sign-in/email', {
      data: { email: target.email, password: target.password },
      headers: { origin: BASE_URL }
    })

  const ficha = await openPerson(page, target)
  await (await contaControls(page, ficha, target.name))
    .getByRole('button', { name: 'Sumir com a conta' })
    .click()
  const sumir = page.getByRole('dialog', {
    name: `Sumir com a conta de ${target.name}`
  })
  await sumir.getByLabel('Motivo').fill('Spam em reservas')
  await hold(page, sumir.getByRole('button', { name: 'Segure para sumir' }))

  await expect(page.getByText(`${target.name} sumiu.`)).toBeVisible()
  await expect(ficha).toContainText('Sumiu: Spam em reservas')
  const banned = await signInTarget()
  expect(banned.ok()).toBe(false)
  expect(await banned.text()).toMatch(/banned/i)

  await (await contaControls(page, ficha, target.name))
    .getByRole('button', { name: 'Trazer de volta' })
    .click()
  await expect(page.getByText(`${target.name} voltou.`)).toBeVisible()
  await expect(ficha).not.toContainText('Sumiu:')
  const unbanned = await signInTarget()
  expect(unbanned.ok(), await unbanned.text()).toBe(true)

  // WEB-384: os dois truques ficam escritos, com quem fez e o motivo.
  await page.goto('/houdini/grimorio')
  await page.getByRole('button', { name: 'Contas' }).click()
  const sumiu = page
    .getByRole('article')
    .filter({ hasText: `sumiu com ${target.email}` })
  await expect(sumiu).toContainText(admin.name)
  await expect(sumiu).toContainText('motivo: Spam em reservas')
  await expect(
    page.getByRole('article').filter({ hasText: `trouxe ${target.email}` })
  ).toContainText(admin.name)
})

test('soltar antes do tempo não some com ninguém', async ({ page }) => {
  const target = await createUser({ name: uniqueName('Quase sumido') })
  const ficha = await openPerson(page, target)
  await (await contaControls(page, ficha, target.name))
    .getByRole('button', { name: 'Sumir com a conta' })
    .click()

  await hold(
    page,
    page
      .getByRole('dialog', { name: `Sumir com a conta de ${target.name}` })
      .getByRole('button', { name: 'Segure para sumir' }),
    300
  )
  // Mais que o segundo do botão: se fosse disparar, já teria disparado.
  await page.waitForTimeout(1_200)

  const [user] = await query('SELECT banned FROM "user" WHERE id = $1', [
    target.id
  ])
  expect(user?.banned).not.toBe(true)
})

test('trocar o papel de torcedor para bar pede confirmação', async ({
  page
}) => {
  const target = await createUser({ name: uniqueName('Muda papel') })
  const ficha = await openPerson(page, target)
  const conta = await contaControls(page, ficha, target.name)

  await conta
    .getByRole('group', { name: 'Papel' })
    .getByRole('button', { name: 'Bar', exact: true })
    .click()
  const confirm = conta.getByRole('alertdialog', { name: 'Trocar o papel' })
  await expect(confirm).toContainText(
    `Trocar o papel de ${target.name} de Torcedor para Bar?`
  )
  await confirm.getByRole('button', { name: 'Trocar para Bar' }).click()

  await expect(page.getByText(`${target.name} agora é Bar.`)).toBeVisible()
  const [user] = await query('SELECT role FROM "user" WHERE id = $1', [
    target.id
  ])
  expect(user?.role).toBe('pub')
})

test('trocar o e-mail pede confirmação no novo e vai ao Grimório', async ({
  page
}) => {
  const target = await createUser({ name: uniqueName('Troca e-mail') })
  const ficha = await openPerson(page, target)
  await ficha.getByRole('button', { name: 'Trocar', exact: true }).click()
  const dialog = page.getByRole('dialog', {
    name: `Trocar o e-mail de ${target.name}`
  })
  const next = `novo-${target.email}`
  await expect(
    dialog.getByRole('checkbox', { name: /Pedir confirmação no novo e-mail/ })
  ).toBeChecked()
  await dialog.getByRole('textbox', { name: 'Novo e-mail' }).fill(next)
  await dialog.getByRole('button', { name: 'Trocar e-mail' }).click()

  await expect(
    page.getByText(`E-mail trocado para ${next}.`, { exact: false })
  ).toBeVisible()
  await expect(ficha).toContainText(next)
  const [user] = await query<{ email: string; email_verified: boolean }>(
    'SELECT email, email_verified FROM "user" WHERE id = $1',
    [target.id]
  )
  expect(user).toEqual({ email: next, email_verified: false })
  await expect(ficha).toContainText('trocou o e-mail')
})

test('ficha de conta apagada em página inteira volta para Pessoas', async ({
  page
}) => {
  await page.goto(`/houdini/pessoas/${crypto.randomUUID()}`)
  await expect(page.getByRole('alert')).toContainText(
    'Essa pessoa não existe ou a conta foi apagada.'
  )
  await page
    .getByRole('alert')
    .getByRole('link', { name: 'Pessoas', exact: true })
    .click()
  await expect(page).toHaveURL(/\/houdini\/pessoas$/)
})

test('a ficha do próprio admin não tem truques', async ({ page }) => {
  const ficha = await openPerson(page, admin)
  await expect(ficha).toContainText('É você.')
  await expect(
    ficha.getByRole('button', { name: 'Entrar na pele' })
  ).toHaveCount(0)
  await expect(
    ficha.getByRole('button', { name: 'Sumir com a conta' })
  ).toHaveCount(0)
})

test('entrar na pele de torcedor mostra a faixa; tirar a pele volta a Pessoas', async ({
  page
}) => {
  const target = await createUser({ name: uniqueName('Torcedor alvo') })
  const ficha = await openPerson(page, target)
  await ficha.getByRole('button', { name: 'Entrar na pele' }).click()

  await expect(page).toHaveURL(/\/dashboard$/)
  await waitForHydration(page)
  const banner = peleBanner(page)
  await expect(banner).toContainText(target.name)
  await expect(banner).toContainText(target.email)

  // A sessão é de fato a do alvo, não um rótulo por cima da do admin.
  const session = await page.request.get('/api/auth/get-session')
  expect((await session.json()).user.email).toBe(target.email)

  await banner.getByRole('button', { name: 'Tirar a pele' }).click()
  await expect(page).toHaveURL(/\/houdini\/pessoas$/)
  await expect(banner).toHaveCount(0)
  const back = await page.request.get('/api/auth/get-session')
  expect((await back.json()).user.role).toBe('admin')
})

test('entrar na pele de dono de bar abre o painel do bar', async ({ page }) => {
  const { user: owner } = await createPub({
    user: { name: uniqueName('Dono alvo') }
  })
  const ficha = await openPerson(page, owner)
  await ficha.getByRole('button', { name: 'Entrar na pele' }).click()

  await expect(page).toHaveURL(/\/admin$/)
  await waitForHydration(page)
  const banner = peleBanner(page)
  await expect(banner).toContainText(owner.name)

  await banner.getByRole('button', { name: 'Tirar a pele' }).click()
  await expect(page).toHaveURL(/\/houdini\/pessoas$/)
  await expect(banner).toHaveCount(0)
})

// WEB-390: a pele começa em "Só olhar", e quem recusa a escrita é o servidor.
test('na pele em Só olhar a escrita é recusada; em Pode agir passa', async ({
  page
}) => {
  const target = await createUser({ name: uniqueName('Só olhar') })
  const ficha = await openPerson(page, target)
  await ficha.getByRole('button', { name: 'Entrar na pele' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await waitForHydration(page)

  const banner = peleBanner(page)
  const mode = banner.getByRole('group', { name: 'Modo' })
  await expect(mode.getByRole('button', { name: 'Só olhar' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(banner).toContainText('botões que gravam ficam travados')

  const rename = (name: string) =>
    page.request.post('/api/auth/update-user', {
      data: { name },
      headers: { origin: BASE_URL }
    })
  const storedName = async () =>
    (
      await query<{ name: string }>('SELECT name FROM "user" WHERE id = $1', [
        target.id
      ])
    )[0]?.name

  const refused = await rename('Renomeado na pele')
  expect(refused.status()).toBe(403)
  expect(await refused.text()).toContain('Só olhando')
  expect(await storedName()).toBe(target.name)

  await mode.getByRole('button', { name: 'Pode agir' }).click()
  await expect(mode.getByRole('button', { name: 'Pode agir' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const allowed = await rename('Renomeado na pele')
  expect(allowed.ok(), await allowed.text()).toBe(true)
  expect(await storedName()).toBe('Renomeado na pele')
})

test('a busca acha usuário mais antigo que os 200 mais novos (WEB-193)', async ({
  page
}) => {
  const target = await createUser({ name: uniqueName('Veterano') })
  await query(`UPDATE "user" SET created_at = '2000-01-01' WHERE id = $1`, [
    target.id
  ])
  // 201 contas mais novas num INSERT só: a lista de 200 não chega ao alvo.
  const batch = crypto.randomUUID().slice(0, 8)
  await query(
    `INSERT INTO "user" (id, name, email)
     SELECT gen_random_uuid()::text, 'Lote ' || $1 || ' ' || i,
            'lote-' || $1 || '-' || i || '@e2e.test'
     FROM generate_series(1, 201) AS i`,
    [batch]
  )

  // Parte do nome, em caixa diferente: a busca é no servidor e sem caixa.
  await page.goto('/houdini/pessoas')
  await page
    .getByPlaceholder('Nome, e-mail ou id')
    .fill(target.name.toUpperCase())
  await expect(
    page.getByRole('option').filter({ hasText: target.email })
  ).toHaveCount(1)

  // E pelo e-mail, que é o caminho do suporte.
  await openPerson(page, target)
})
