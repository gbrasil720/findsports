import { randomUUID } from 'node:crypto'
import { signIn } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { lastEmailTo } from '../../fixtures/email'
import { createEvent, createTicket, soccerSportId } from '../../fixtures/going'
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

test('"Não vai", no recado do jogo de hoje, só tira do ar com um sim', async ({
  page
}) => {
  // Na página já é amanhã às 10:00: o jogo das 20:00 é o de hoje e ainda falta
  // muito para o balcão abrir, a qualquer hora em que a suíte rode.
  const amanha = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo'
  }).format(inDays(1))
  const dia = Date.parse(`${amanha}T00:00-03:00`)
  await page.clock.setFixedTime(dia + 10 * 3_600_000)
  const pub = await createPub()
  const { eventId, championship } = await createEvent(pub.barId, {
    startsAt: new Date(dia + 20 * 3_600_000)
  })
  await createTicket(eventId)
  await signIn(page, pub.user)
  await page.goto('/admin')
  const naoVai = page.getByRole('button', { name: 'Não vai' })
  const folha = page.getByRole('dialog', {
    name: `Tirar ${championship} do ar?`
  })

  await naoVai.click()
  await expect(folha).toContainText(
    '1 pessoa marcou que vai. Avisamos por você.'
  )
  await folha.getByRole('button', { name: 'Deixar no ar' }).click()
  await expect(folha).toBeHidden()
  expect(await noAr(pub.barId)).toEqual([championship])

  await naoVai.click()
  await folha.getByRole('button', { name: 'Tirar do ar' }).click()
  await expect.poll(() => noAr(pub.barId)).toEqual([])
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

// WEB-582: o que não bate com outro bar não vai ao ar nem muda de hora com um
// toque; a edição abre com o aviso, e o resto da semana entra.
test('jogo que não bate com o de outro bar abre a edição com o aviso', async ({
  page
}) => {
  const bar = { city: `Cidade E2E ${randomUUID().slice(0, 8)}` }
  const HORA = 3_600_000
  const as = (horas: number) => new Date(inDays(2).getTime() + horas * HORA)
  const outro = await createEvent((await createPub()).barId, {
    startsAt: as(0)
  })
  const pub = await createPub({ bar })
  const livre = await createEvent(pub.barId, { startsAt: inDays(1) })
  const diverge = await createEvent(pub.barId, { startsAt: as(1) })
  await query('UPDATE event SET published_at = NULL WHERE bar_id = $1', [
    pub.barId
  ])
  // Times só deste teste: o mesmo confronto em outro mudaria o aviso.
  const sportId = await soccerSportId()
  const times = ['Casa', 'Fora'].map((lado) => ({
    id: randomUUID(),
    name: `${lado} ${bar.city.slice(-8)}`
  }))
  for (const [position, { id, name }] of times.entries()) {
    await insert('team', { id, sport_id: sportId, name, slug: id })
    for (const { eventId } of [outro, diverge])
      await insert('event_participants', {
        event_id: eventId,
        team_id: id,
        position
      })
  }
  const titulo = times.map((time) => time.name).join(' × ')

  await signIn(page, pub.user)
  await page.goto('/admin')
  await page.getByRole('button', { name: 'Pôr 2 jogos no ar' }).click()
  const folha = page.getByRole('dialog', { name: 'Editar jogo' })
  const aviso = folha.getByRole('alert')
  await expect(aviso).toContainText(`Outro bar publicou ${titulo} às`)
  await expect.poll(() => noAr(pub.barId)).toEqual([livre.championship])
  await page.keyboard.press('Escape')
  await expect(folha).toBeHidden()

  const jogo = page.getByRole('checkbox', { name: titulo })
  await expect(jogo).not.toBeChecked()
  await jogo.click()
  await expect(aviso).toBeVisible()
  expect(await noAr(pub.barId)).toEqual([livre.championship])
  await folha.getByRole('button', { name: 'Publicar assim mesmo' }).click()
  await expect(folha).toBeHidden()
  await expect(jogo).toBeChecked()
  const semana = [livre.championship, diverge.championship]
  expect(await noAr(pub.barId)).toEqual(semana)

  const linha = page.getByRole('listitem').filter({ hasText: titulo })
  await linha.getByRole('button', { name: /^Corrigir horário/ }).click()
  const hora = as(2).toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit'
  })
  await linha.getByLabel('Horário').fill(hora)
  await linha.getByRole('button', { name: 'Salvar' }).click()
  await expect(aviso).toBeVisible()
  await expect(folha.getByLabel('Horário', { exact: true })).toHaveValue(hora)
})
