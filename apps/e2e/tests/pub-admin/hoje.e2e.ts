import { randomUUID } from 'node:crypto'
import { signIn } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { lastEmailTo } from '../../fixtures/email'
import { createEvent, createTicket } from '../../fixtures/going'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Hoje, a semana pronta: o que o bar deixou em rascunho e o que os bares da
// cidade já anunciaram vão ao ar com um botão; depois, a bolacha tira e põe.

/** Os jogos do bar que o torcedor vê, pela ordem da semana. */
const noAr = async (barId: string) =>
  (
    await query<{ championship: string }>(
      `SELECT championship FROM event
       WHERE bar_id = $1 AND published_at IS NOT NULL ORDER BY starts_at`,
      [barId]
    )
  ).map((row) => row.championship)

test('a semana vai ao ar com um botão, e tirar um jogo avisa quem ia', async ({
  page
}) => {
  // Cidade só deste teste: a sugestão sai dos outros bares dela.
  const bar = { city: `Cidade E2E ${randomUUID().slice(0, 8)}` }
  const vizinho = await createPub({ bar })
  const sugestao = await createEvent(vizinho.barId, { startsAt: inDays(1) })
  const pub = await createPub({ bar })
  const rascunho = await createEvent(pub.barId, { startsAt: inDays(2) })
  await query('UPDATE event SET published_at = NULL WHERE id = $1', [
    rascunho.eventId
  ])
  const semana = [sugestao.championship, rascunho.championship]

  await signIn(page, pub.user)
  await page.goto('/admin')
  const titulo = page.getByRole('heading', { level: 1 })
  await expect(titulo).toHaveText('Sua semana está pronta')
  expect(await noAr(pub.barId)).toEqual([])
  await page.getByRole('button', { name: 'Pôr 2 jogos no ar' }).click()
  await expect(titulo).toHaveText('No ar. Agora espalhe')
  expect(await noAr(pub.barId)).toEqual(semana)

  const { fan } = await createTicket(rascunho.eventId)
  await page.goto('/admin')
  const jogo = page.getByRole('checkbox', { name: rascunho.championship })
  // Com gente marcada, só com um sim.
  await jogo.click()
  const folha = page.getByRole('dialog', {
    name: `Tirar ${rascunho.championship} do ar?`
  })
  await folha.getByRole('button', { name: 'Deixar no ar' }).click()
  await expect(jogo).toBeChecked()
  await jogo.click()
  await folha.getByRole('button', { name: 'Tirar do ar' }).click()
  await expect(jogo).not.toBeChecked()
  await expect.poll(() => noAr(pub.barId)).toEqual([sugestao.championship])
  const [{ email } = { email: '' }] = await query<{ email: string }>(
    'SELECT email FROM "user" WHERE id = $1',
    [fan.id]
  )
  await lastEmailTo(email, {
    subject: new RegExp(`não vai mais passar ${rascunho.championship}$`)
  })

  // De volta com um toque: a presença de quem ia continua.
  await jogo.click()
  await expect(jogo).toBeChecked()
  await expect.poll(() => noAr(pub.barId)).toEqual(semana)
  await expect(
    page.getByRole('listitem').filter({ hasText: rascunho.championship })
  ).toContainText('marcou que vai')
})

test('bar fora do ar: nada diz que o jogo está no ar nem põe outro', async ({
  page
}) => {
  const pub = await createPub({ bar: { is_active: false } })
  const { championship } = await createEvent(pub.barId, { startsAt: inDays(1) })
  await signIn(page, pub.user)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Sua semana está pronta'
  )
  await expect(page.getByRole('checkbox', { name: championship })).toBeVisible()
  await expect(page.getByRole('button', { name: /no ar$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Divulgar/ })).toHaveCount(0)
})
