import { randomUUID } from 'node:crypto'
import { storageState } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { createPub } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'
import { createUser } from '../../fixtures/users'

// Fantasmas do Houdini (antes /internal/attendance, WEB-181): bar em que o
// torcedor diz que foi e o bar não registra o código, em jogos com a janela
// de validação fechada.

test.use({ storageState: storageState('admin') })

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)

/**
 * `games` jogos encerrados há dias, cada um com o código de um torcedor que
 * marcou "Vou assistir aqui" (como `attendance-ticket.ts` grava) e respondeu
 * "fui" — e nenhum código registrado pelo bar.
 */
async function barWithUnregisteredGames(games: number) {
  const name = `Bar Comparecimento ${randomUUID().slice(0, 8)}`
  const { barId } = await createPub({ bar: { name } })
  const [sport] = await query<{ id: string }>('SELECT id FROM sport LIMIT 1')
  const fan = await createUser()

  for (let game = 0; game < games; game++) {
    const eventId = randomUUID()
    const startsAt = daysAgo(5 + game)
    await insert('event', {
      id: eventId,
      bar_id: barId,
      sport_id: sport?.id,
      championship: `Jogo E2E ${game + 1}`,
      starts_at: startsAt,
      ends_at: new Date(startsAt.getTime() + 2 * 3_600_000)
    })
    const reservationId = randomUUID()
    await insert('attendance', { user_id: fan.id, event_id: eventId })
    await insert('reservation', {
      id: reservationId,
      event_id: eventId,
      user_id: fan.id,
      status: 'confirmed'
    })
    await insert('reservation_code', {
      id: randomUUID(),
      code: randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(),
      reservation_id: reservationId,
      max_uses: 1
    })
    await insert('attendance_report', {
      user_id: fan.id,
      event_id: eventId,
      attended: true
    })
  }
  return name
}

test('bar que não registra os códigos aparece no alerta', async ({ page }) => {
  const flagged = await barWithUnregisteredGames(3)
  // Abaixo do piso de três jogos: um padrão isolado não entra.
  const below = await barWithUnregisteredGames(2)

  await page.goto('/houdini/fantasmas')
  const row = page.getByRole('link').filter({ hasText: flagged })
  await expect(row).toContainText('3 jogos em que foi e não registrou')
  await expect(page.getByRole('link').filter({ hasText: below })).toHaveCount(0)

  // A ficha: as quatro leituras do cruzamento, só a do bar que não registra conta.
  await row.click()
  const ficha = page.getByRole('region', { name: 'Ficha do bar' })
  await expect(ficha.getByRole('heading', { name: flagged })).toBeVisible()
  await expect(ficha.getByRole('img')).toHaveAttribute(
    'aria-label',
    'Bar não registra: 3, Presença confiável: 0, No-show: 0, Código queimado: 0'
  )
  await expect(ficha).toContainText('aponta padrão, não prova')
})

test('jogo com códigos e nenhum validado aparece sem resposta do torcedor', async ({
  page
}) => {
  const name = `Bar Sem Validar ${randomUUID().slice(0, 8)}`
  const { barId } = await createPub({ bar: { name } })
  const [sport] = await query<{ id: string }>('SELECT id FROM sport LIMIT 1')
  const eventId = randomUUID()
  const startsAt = daysAgo(5)
  await insert('event', {
    id: eventId,
    bar_id: barId,
    sport_id: sport?.id,
    championship: 'Jogo sem validar',
    starts_at: startsAt,
    ends_at: new Date(startsAt.getTime() + 2 * 3_600_000)
  })
  for (let n = 0; n < 5; n++) {
    const fan = await createUser()
    const reservationId = randomUUID()
    await insert('reservation', {
      id: reservationId,
      event_id: eventId,
      user_id: fan.id,
      status: 'confirmed'
    })
    await insert('reservation_code', {
      id: randomUUID(),
      code: randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(),
      reservation_id: reservationId,
      max_uses: 1
    })
  }

  await page.goto('/houdini/fantasmas')
  const row = page.getByRole('link').filter({ hasText: name })
  await expect(row).toContainText('1 jogo com 5 códigos e nenhum validado')
  await row.click()
  const ficha = page.getByRole('region', { name: 'Ficha do bar' })
  await expect(ficha.getByRole('heading', { name })).toBeVisible()
  await expect(
    ficha.getByRole('row').filter({ hasText: 'Jogo sem validar' })
  ).toContainText('5 códigos')
})
