import { randomUUID } from 'node:crypto'
import { storageState } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Ampulheta do Houdini: o teste do cadastro que acaba nesta semana, com a
// escolha do prazo ali mesmo (menu no computador, folha no celular).

test.use({ storageState: storageState('admin') })

test('estende o teste pela escolha da linha', async ({ page, isMobile }) => {
  const name = `Bar Ampulheta ${randomUUID().slice(0, 8)}`
  const { barId } = await createPub({
    bar: { name },
    subscription: {
      plan: 'pro',
      status: 'trialing',
      currentPeriodEnd: inDays(2)
    }
  })

  await page.goto('/houdini/ampulheta')
  const row = page.getByRole('listitem').filter({ hasText: name })
  await expect(row).toContainText('Pro teste')
  await expect(row).toContainText('sem pagamento')
  await row.getByRole('button', { name: /^Estender/ }).click()

  if (isMobile) {
    const sheet = page.getByRole('dialog', {
      name: `Estender o teste do ${name}`
    })
    await sheet.getByRole('button', { name: /^7 dias/ }).click()
    await sheet.getByRole('button', { name: /^Estender até/ }).click()
  } else {
    await page
      .getByRole('dialog', { name: 'Estender o teste por' })
      .getByRole('button', { name: /^7 dias/ })
      .click()
  }
  await expect(page.getByText(/^Teste até/)).toBeVisible()

  const [sub] = await query<{ days: number }>(
    `SELECT round(extract(epoch from current_period_end - (now() at time zone 'utc')) / 86400)::int AS days
     FROM subscription WHERE bar_id = $1`,
    [barId]
  )
  expect(sub?.days).toBe(9)
})
