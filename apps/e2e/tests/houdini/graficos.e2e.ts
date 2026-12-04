import { storageState } from '../../fixtures/auth'
import { expect, test } from '../../fixtures/test'

// Gráficos do Início e de Números: "Tudo" junta as séries em linhas, com
// legenda e uma coluna por série na tabela do leitor de tela; escolher uma
// série volta às barras.

test.use({ storageState: storageState('admin') })

test('Início abre em Tudo e troca para uma série só', async ({ page }) => {
  await page.goto('/houdini')
  const section = page.locator('section[aria-labelledby="chart-h"]')
  const tudo = section.getByRole('button', { name: 'Tudo' })
  await expect(tudo).toHaveAttribute('aria-pressed', 'true')
  const legend = section.locator('.hd-chart-legend li')
  await expect(legend).toHaveText([/Torcedores/, /Bares/, /Presenças/])
  await expect(
    section.getByRole('columnheader', { name: 'Presenças' })
  ).toBeAttached()

  await section.getByRole('button', { name: 'Bares' }).click()
  await expect(
    section.getByRole('heading', { name: 'Bares novos por dia' })
  ).toBeVisible()
  await expect(legend).toHaveCount(0)
})

test('Números troca o gráfico do movimento nos bares', async ({ page }) => {
  await page.goto('/houdini/numeros')
  const card = page.locator('section[aria-labelledby="mov-h"]')
  await expect(card.locator('.hd-chart-legend li')).toHaveText([
    /Presenças/,
    /Visitas/,
    /Interesse/
  ])
  await card.getByRole('button', { name: 'Visitas' }).click()
  await expect(card.getByRole('button', { name: 'Visitas' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(card).toContainText('código validado ou check-in')
  await expect(card.locator('.hd-chart-legend')).toHaveCount(0)
})
