import { storageState } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { expect, test } from '../../fixtures/test'

// Importar planilha em Clientes: prévia com o que entra e o que é repetido,
// contra a base e dentro do arquivo, e a gravação. Nomes próprios do teste.

test.use({ storageState: storageState('admin') })

test('admin importa um CSV e vê os repetidos na prévia', async ({ page }) => {
  const tag = crypto.randomUUID().slice(0, 8)
  // Telefone próprio: o do outro projeto (desktop/mobile) seria repetido.
  const phone = `(11) 9${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
  await insert('crm_lead', {
    id: crypto.randomUUID(),
    company_name: `Bar Antigo ${tag}`,
    contact_name: 'Zé'
  })
  const csv = [
    'Empresa;Nome do contato;Celular;Status;Instagram',
    `Bar Novo ${tag};Ana;;Fechado;@novo`,
    `BAR NOVO ${tag};ana;;Lead;`,
    `Bar Antigo ${tag};Ze;;;`,
    `Boteco ${tag};Beto;${phone};Em Negociação;`,
    // Só a empresa, como os do Accorise: entra sem contato.
    `Esquina ${tag};;;;`,
    ';Sem empresa;;;'
  ].join('\n')

  await page.goto('/houdini/clientes')
  await page.getByRole('button', { name: 'Importar planilha' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Importar planilha' })

  // Planilha do Excel não é lida: o aviso pede CSV.
  await dialog.getByLabel('Arquivo CSV').setInputFiles({
    name: 'clientes.xlsx',
    mimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK')
  })
  await expect(dialog.getByRole('alert')).toContainText('Salve como CSV')

  await dialog.getByLabel('Arquivo CSV').setInputFiles({
    name: 'clientes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv)
  })
  await expect(dialog).toContainText('Ficam de fora: Instagram')
  const stats = dialog.locator('dl')
  await expect(stats).toContainText('entram3')
  await expect(stats).toContainText('já cadastrados1')
  await expect(stats).toContainText('repetidos no arquivo1')
  await expect(dialog).toContainText('1 linha sem empresa fica de fora')

  await dialog.getByLabel('Veio do Accorise').check()
  await dialog.getByRole('button', { name: 'Importar 3 clientes' }).click()
  await expect(dialog).toBeHidden()

  await page.getByLabel('Buscar cliente').fill(tag)
  const rows = page.getByRole('list', { name: 'Clientes' }).getByRole('button')
  await expect(rows).toHaveCount(4)
  await expect(rows.filter({ hasText: `Esquina ${tag}` })).toContainText(
    'Sem contato'
  )
  await expect(rows.filter({ hasText: `Boteco ${tag}` })).toContainText(
    'Em negociação'
  )
  const sources = await query(
    'SELECT source FROM crm_lead WHERE company_name = $1',
    [`Bar Novo ${tag}`]
  )
  expect(sources).toEqual([{ source: 'accorise' }])
})
