import { storageState } from '../../fixtures/auth'
import { expect, test } from '../../fixtures/test'

// Clientes do Comercial (docs/houdini-comercial.md). Mexe só em leads com um
// nome próprio do teste, então usa a sessão pronta de admin. No celular a
// ficha cobre a lista e volta pelo "Clientes" do topo.

test.use({ storageState: storageState('admin') })

test('admin cadastra, acha, troca a etapa, registra e apaga um cliente', async ({
  page
}) => {
  const tag = crypto.randomUUID().slice(0, 8)
  const company = `Boteco E2E ${tag}`
  const panel = page.getByRole('complementary', { name: 'Cliente escolhido' })
  const rows = page.getByRole('list', { name: 'Clientes' }).getByRole('button')
  const back = panel.getByRole('button', { name: 'Clientes', exact: true })

  await page.goto('/houdini/clientes')
  await page.getByRole('button', { name: 'Novo cliente' }).first().click()
  await panel.getByLabel('Empresa').fill(company)
  await panel.getByLabel('Contato').fill('Márcia Antônia')
  await panel.getByLabel('Telefone').fill('(11) 98765-4321')
  await panel.getByLabel('E-mail').fill(`marcia-${tag}@boteco.invalid`)
  await panel.getByRole('button', { name: 'Cadastrar' }).click()
  await expect(panel.getByRole('heading', { name: company })).toBeVisible()
  await expect(panel.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    'https://wa.me/5511987654321'
  )
  if (await back.isVisible()) await back.click()

  // A busca ignora acento e caixa.
  await page.getByLabel('Buscar cliente').fill(`BOTECO e2e ${tag}`)
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Márcia Antônia')
  await expect(rows.first()).toContainText('Lead')
  await rows.first().click()

  // Trocar a etapa grava na linha do tempo.
  await panel
    .getByRole('combobox', { name: 'Etapa' })
    .selectOption({ label: 'Em negociação' })
  const timeline = panel.getByRole('list', { name: 'Registros' })
  await expect(timeline).toContainText('Lead → Em negociação')
  await expect(rows.first()).toContainText('Em negociação')

  // Nota por tipo.
  await panel.getByRole('button', { name: 'Ligação' }).click()
  await panel.getByLabel('O que aconteceu').fill('Pediu a proposta do Pro.')
  await panel.getByRole('button', { name: 'Registrar' }).click()
  await expect(timeline.getByRole('listitem').first()).toContainText(
    'Pediu a proposta do Pro.'
  )
  await expect(timeline.getByRole('listitem').first()).toContainText('Ligação')

  // Apagar pede confirmação.
  await panel.getByRole('button', { name: 'Apagar', exact: true }).click()
  await panel.getByRole('button', { name: 'Apagar cliente' }).click()
  await expect(page.getByText('Nenhum cliente encontrado.')).toBeVisible()
})
