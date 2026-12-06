import { randomUUID } from 'node:crypto'
import { storageState } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { expect, test } from '../../fixtures/test'

// Tarefas do Comercial (docs/houdini-comercial.md): criar com um cliente
// semeado, abrir o script preenchido, concluir e desfazer. Cada teste usa o
// seu lead e o seu título: desktop e celular rodam juntos no mesmo banco.

test.use({ storageState: storageState('admin') })

test('admin cria tarefa, lê o script preenchido, conclui e desfaz', async ({
  page
}) => {
  const tag = randomUUID().slice(0, 8)
  const leadId = randomUUID()
  const company = `Boteco Tarefa ${tag}`
  await insert('crm_lead', {
    id: leadId,
    company_name: company,
    contact_name: 'Márcia Antunes',
    email: `marcia-${tag}@boteco.invalid`,
    phone: '(11) 98765-4321',
    phone_digits: '11987654321'
  })
  const [admin] = await query<{ name: string }>(
    `SELECT name FROM "user" WHERE email = 'admin@storage.e2e.test'`
  )
  const title = `Ligar para a Márcia ${tag}`

  await page.goto('/houdini/tarefas')
  await page.getByRole('button', { name: 'Nova tarefa' }).first().click()
  const form = page.getByRole('form', { name: 'Nova tarefa' })
  await form.getByLabel('Título').fill(title)
  await form.getByRole('searchbox').fill(company)
  await form.getByRole('button', { name: new RegExp(company) }).click()
  await expect(form).toContainText('Márcia Antunes')
  await form.getByRole('button', { name: 'Alta' }).click()
  await form.getByRole('button', { name: 'Criar tarefa' }).click()

  const row = page.getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText(company)
  await expect(row).toContainText('Cold Call')
  await expect(row.getByRole('link', { name: 'Ligar' })).toHaveAttribute(
    'href',
    'tel:11987654321'
  )
  // O WhatsApp abre com o script do tipo já escrito.
  await expect(row.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    new RegExp(
      `^https://wa\\.me/5511987654321\\?text=${encodeURIComponent('Oi, Márcia Antunes, tudo bem?')}`
    )
  )
  await expect(row.getByRole('link', { name: 'E-mail' })).toHaveAttribute(
    'href',
    new RegExp(`^mailto:marcia-${tag}@boteco\\.invalid\\?subject=`)
  )

  // O script do tipo, com o contato, a empresa e quem está no Houdini.
  await row.getByRole('button', { name: 'Script' }).click()
  const script = page.getByRole('dialog', { name: 'Script' })
  await expect(script).toContainText('Oi, Márcia Antunes, tudo bem?')
  await expect(script).toContainText(`Aqui é ${admin?.name}, da Onside.`)
  await expect(script).toContainText(`A ${company} costuma passar jogo?`)
  await expect(script).not.toContainText('[NOME]')
  await page.keyboard.press('Escape')
  await expect(script).toBeHidden()

  // Concluir num toque, desfazer pelo aviso.
  await row.getByRole('button', { name: `Concluir ${title}` }).click()
  await page.getByRole('button', { name: 'Desfazer' }).click()
  await expect(
    page.getByRole('button', { name: `Concluir ${title}` })
  ).toBeVisible()
  await expect
    .poll(async () => {
      const [task] = await query<{ done_at: Date | null }>(
        'SELECT done_at FROM crm_task WHERE lead_id = $1',
        [leadId]
      )
      return task ? task.done_at : 'sem tarefa'
    })
    .toBeNull()

  const kinds = await query<{ kind: string }>(
    `SELECT a.kind FROM admin_action a JOIN crm_task t ON t.id = a.target_id
     WHERE t.lead_id = $1 ORDER BY a.created_at`,
    [leadId]
  )
  expect(kinds.map((k) => k.kind)).toEqual([
    'crm.task_create',
    'crm.task_complete',
    'crm.task_reopen'
  ])
})
