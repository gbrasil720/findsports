import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { storageState } from '../../fixtures/auth'
import { insert, query } from '../../fixtures/db'
import { createPub } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Painel do Comercial, Metas e a sessão de chamada (docs/houdini-comercial.md).

test.use({ storageState: storageState('admin') })

async function seedLead(barId: string | null, status = 'lead') {
  const id = crypto.randomUUID()
  await insert('crm_lead', {
    id,
    company_name: `Boteco E2E ${id.slice(0, 6)}`,
    contact_name: 'Contato E2E',
    status,
    bar_id: barId
  })
  await insert('crm_interaction', {
    id: crypto.randomUUID(),
    lead_id: id,
    kind: 'call',
    body: 'Ligou'
  })
  return id
}

test('Painel abre com faturamento, pipeline e o bar ligado', async ({
  page
}) => {
  const paying = await createPub({
    subscription: {
      plan: 'pro',
      status: 'active',
      externalSubscriptionId: `sub_e2e_${crypto.randomUUID()}`
    }
  })
  await seedLead(paying.barId, 'closed')
  await seedLead(null, 'negotiation')

  await page.goto('/houdini/comercial')
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Bo[am]/)
  await expect(page.getByText(/^T\d · SEMANA \d+ · /)).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Faturamento', exact: true })
  ).toBeVisible()
  const pipeline = page.locator('section[aria-labelledby="cm-pipe-h"]')
  await expect(pipeline).toContainText('Em negociação')
  await expect(
    pipeline.getByRole('link', { name: 'Abrir Clientes' })
  ).toHaveAttribute('href', /\/clientes$/)
  // O top 5 é do time todo (outros testes semeiam bares): basta o bar estar
  // entre os pagantes ligados.
  await expect(
    page
      .locator('section[aria-labelledby="cm-top-h"]')
      .getByRole('link')
      .first()
  ).toHaveAttribute('href', /\/bares\//)
  await expect(page.getByText(/bar(es)? ligados? pagando/)).toBeVisible()

  const chart = page.locator('section[aria-labelledby="cm-chart-h"]')
  await chart.getByRole('button', { name: 'Prospecção' }).click()
  await expect(chart.getByRole('heading')).toContainText(
    'Prospecções por semana'
  )
})

test('meta salva em Metas aparece no Painel', async ({ page }, testInfo) => {
  // As metas são do time todo: um projeto só, para o outro não salvar junto.
  test.skip(testInfo.project.name !== 'desktop', 'meta é global')
  await page.goto('/houdini/metas')
  const calls = page.getByLabel('Ligações Semanal')
  const goal = (await calls.inputValue()) === '123' ? '124' : '123'
  await calls.fill(goal)
  await page.getByRole('button', { name: 'Salvar metas' }).click()
  await expect(page.getByText('Metas salvas')).toBeVisible()

  await page.goto('/houdini/comercial')
  const session = page.locator('section[aria-labelledby="cm-call-h"]')
  await expect(session).toContainText(
    new RegExp(`Ligações na semana\\s*\\d+ / ${goal}`)
  )
})

test('sessão de chamada sobrevive a recarregar e salva', async ({ page }) => {
  await page.goto('/houdini/comercial')
  const session = page.locator('section[aria-labelledby="cm-call-h"]')
  const save = session.getByRole('button', { name: 'Salvar' })
  await expect(save).toBeDisabled()

  await session.getByRole('button', { name: 'Começar' }).click()
  await session.getByRole('button', { name: 'Registrar ligação' }).click()
  await session.getByRole('button', { name: 'Registrar ligação' }).click()
  await expect(session).toContainText('2 ligações na sessão')

  await page.reload()
  await expect(session).toContainText('2 ligações na sessão')
  await expect(session.getByRole('button', { name: 'Pausar' })).toBeVisible()

  await save.click()
  await expect(page.getByText('Sessão salva')).toBeVisible()
  await expect(session).toContainText('0 ligações na sessão')
  await expect(session.getByRole('timer')).toHaveText('00:00:00')
})

// Prints para revisão (só com E2E_PRINTS_DIR): 1280 e 390, claro e escuro.
async function shoot(page: Page, name: string) {
  const dir = process.env.E2E_PRINTS_DIR as string
  mkdirSync(dir, { recursive: true })
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.waitForTimeout(300)
      await page.screenshot({
        path: join(dir, `${name}-${width}-${colorScheme}.png`),
        fullPage: true
      })
    }
  }
}

/** A resposta do Painel com tudo zerado: o Painel de quem está começando. */
function zeroed(o: Record<string, unknown>) {
  const z = structuredClone(o) as {
    revenue: Record<string, unknown> & { byMonth: { n: number }[] }
    pipeline: { n: number }[]
    prospecting: { weeks: { n: number }[]; month: number; week: number }
    calls: { today: number; week: number }
    [k: string]: unknown
  }
  z.revenue = {
    ...z.revenue,
    mrr: 0,
    payingBars: 0,
    ticket: 0,
    newRevenue: 0,
    newSubscriptions: 0,
    closedLeads: 0,
    totalLeads: 0,
    byMonth: z.revenue.byMonth.map((m) => ({ ...m, n: 0 }))
  }
  z.pipeline = z.pipeline.map((p) => ({ ...p, n: 0 }))
  z.prospecting = {
    weeks: z.prospecting.weeks.map((w) => ({ ...w, n: 0 })),
    month: 0,
    week: 0
  }
  z.calls = { today: 0, week: 0 }
  Object.assign(z, {
    newLeads: 0,
    meetings: 0,
    closed: 0,
    top: [],
    nextTask: null
  })
  return z
}

test('prints do Comercial', async ({ page }, testInfo) => {
  test.skip(
    !process.env.E2E_PRINTS_DIR || testInfo.project.name !== 'desktop',
    'só para revisão'
  )
  test.setTimeout(120_000)
  for (const plan of ['elite', 'pro', 'starter'] as const) {
    const pub = await createPub({
      subscription: {
        plan,
        status: 'active',
        externalSubscriptionId: `sub_e2e_${crypto.randomUUID()}`
      }
    })
    await seedLead(pub.barId, 'closed')
  }
  for (const status of [
    'lead',
    'lead',
    'cold_call',
    'negotiation',
    'follow_up'
  ])
    await seedLead(null, status)
  const [lead] = await query<{ id: string }>('SELECT id FROM crm_lead LIMIT 1')
  await insert('crm_task', {
    id: crypto.randomUUID(),
    lead_id: lead?.id,
    title: 'Mandar a proposta do Pro',
    type: 'Follow-up',
    due_at: new Date(Date.now() + 86_400_000)
  })

  await page.goto('/houdini/comercial')
  await expect(
    page.getByRole('heading', { name: 'Faturamento', exact: true })
  ).toBeVisible()
  await shoot(page, 'painel')

  const session = page.locator('section[aria-labelledby="cm-call-h"]')
  await session.getByRole('button', { name: 'Começar' }).click()
  for (let i = 0; i < 3; i++)
    await session.getByRole('button', { name: 'Registrar ligação' }).click()
  await page.waitForTimeout(2200)
  await session.screenshot({
    path: join(process.env.E2E_PRINTS_DIR as string, 'sessao-rodando.png')
  })
  await shoot(page, 'painel-sessao')
  await session.getByRole('button', { name: 'Zerar' }).click()

  await page.route(
    '**/api/trpc/**houdiniCrmPanel.overview**',
    async (route) => {
      const response = await route.fetch()
      const body = (await response.json()) as {
        result: { data: Record<string, unknown> }
      }[]
      for (const item of body) item.result.data = zeroed(item.result.data)
      await route.fulfill({ response, json: body })
    }
  )
  await page.goto('/houdini/comercial')
  await expect(page.getByText('Nada a fazer por enquanto.')).toBeVisible()
  await shoot(page, 'painel-vazio')
  await page.unroute('**/api/trpc/**')

  await page.goto('/houdini/metas')
  await expect(page.getByRole('button', { name: 'Salvar metas' })).toBeVisible()
  await shoot(page, 'metas')
})
