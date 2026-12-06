import { randomUUID } from 'node:crypto'
import { storageState } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { expect, test } from '../../fixtures/test'

// Agenda do Comercial no Houdini: marcar um compromisso e vê-lo em cada visão.

/** Hoje no relógio de Brasília, como `brasiliaDay(now)`. */
const brasiliaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date()
  )

test.use({ storageState: storageState('admin') })

test('marca um compromisso e o vê na semana, no dia, no mês e na lista', async ({
  page,
  isMobile
}) => {
  const title = `Reunião E2E ${randomUUID().slice(0, 8)}`
  const today = brasiliaToday()

  await page.goto('/houdini/agenda')
  // Celular abre na Lista; computador, na Semana.
  await expect(
    page.getByRole('button', { name: isMobile ? 'Lista' : 'Semana' })
  ).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Novo compromisso' }).first().click()
  const form = page.getByRole('dialog', { name: 'Novo compromisso' })
  await form.getByLabel('Título').fill(title)
  await form.getByLabel('Início').fill(`${today}T10:00`)
  await form.getByLabel('Fim').fill(`${today}T11:30`)
  await form.getByLabel('Local').fill('Rua Augusta, 10')
  await form.getByRole('button', { name: 'Marcar compromisso' }).click()
  await expect(form).toBeHidden()

  // Só ele na tela: com os de outras rodadas no mesmo horário, a semana
  // juntaria o excedente no "+N".
  await page.getByPlaceholder('Buscar compromisso, lead ou local').fill(title)
  const chip = page.getByRole('button', { name: new RegExp(title) })
  await expect(chip).toBeVisible()

  for (const view of ['Semana', 'Dia', 'Mês', 'Lista']) {
    await page.getByRole('button', { name: view, exact: true }).click()
    await expect(
      page.getByRole('button', { name: view, exact: true })
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(chip).toBeVisible()
  }
  await expect(chip).toContainText('10:00')

  // Abrir edita; o horário gravado é o de Brasília.
  await chip.click()
  const edit = page.getByRole('dialog', { name: 'Editar compromisso' })
  await expect(edit.getByLabel('Início')).toHaveValue(`${today}T10:00`)
  await page.keyboard.press('Escape')

  const [row] = await query<{ starts: string; ends: string }>(
    `SELECT to_char(starts_at, 'HH24:MI') AS starts, to_char(ends_at, 'HH24:MI') AS ends
     FROM crm_event WHERE title = $1`,
    [title]
  )
  expect(row).toEqual({ starts: '13:00', ends: '14:30' })
})
