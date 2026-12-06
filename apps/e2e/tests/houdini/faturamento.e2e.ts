import { STUB_URL } from '../../env'
import { storageState } from '../../fixtures/auth'
import { insert } from '../../fixtures/db'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Faturamento do Comercial: caixa por mês, imposto e cobranças
// (docs/houdini-comercial.md).

test.use({ storageState: storageState('admin') })

/** "janeiro de 2027", o mês de Brasília de `date`. */
const monthOf = (date: Date) =>
  date.toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo'
  })

/** Assinatura mensal no cartão, que cobra daqui a `days` dias. */
async function payingPub(days: number) {
  const subId = `sub_e2e_${crypto.randomUUID()}`
  const pub = await createPub({
    subscription: {
      plan: 'pro',
      status: 'active',
      currentPeriodEnd: inDays(days),
      externalSubscriptionId: subId,
      monthlyDiscountReais: 28
    }
  })
  return { ...pub, subId }
}

test('mostra os 12 meses e as cobranças do mês tocado', async ({ page }) => {
  const pub = await payingPub(40)
  await insert('crm_lead', {
    id: crypto.randomUUID(),
    company_name: `Lead do faturamento ${pub.barId.slice(0, 6)}`,
    bar_id: pub.barId
  })
  const name = `Bar E2E ${pub.barId.slice(0, 8)}`

  await page.goto('/houdini/faturamento')
  await expect(
    page.getByRole('heading', { name: 'Faturamento', level: 1 })
  ).toBeVisible()
  const months = page.locator('section[aria-labelledby="fat-months-h"]')
  const projection = months.locator('tbody', {
    hasText: 'Projeção com as assinaturas de hoje'
  })
  await expect(projection.locator('.hd-fat-month')).toHaveCount(12)
  await expect(
    page.locator('section[aria-labelledby="fat-now-h"]').getByRole('heading')
  ).toHaveText(`Caixa de ${monthOf(new Date())}`)

  const month = monthOf(inDays(40))
  await months.getByRole('button', { name: month }).click()
  const detail = page.locator('section[aria-labelledby="fat-detail-h"]')
  await expect(detail.getByRole('heading')).toHaveText(`Cobranças de ${month}`)
  const row = detail.locator('tr', { hasText: name })
  await expect(row).toContainText('Pro · mensal · cartão')
  await expect(row).toContainText('Fundador')
  await expect(row).toContainText('R$ 119,00')
  await expect(
    row.getByRole('link', { name: 'Ver no Comercial' })
  ).toHaveAttribute('href', /\/clientes\?lead=/)
  await expect(row.getByRole('link', { name })).toHaveAttribute(
    'href',
    /\/bares\//
  )
})

test('imposto muda o líquido e vai ao Grimório', async ({ page }, testInfo) => {
  // O imposto é do time todo: um projeto só, para o outro não salvar junto.
  test.skip(testInfo.project.name !== 'desktop', 'imposto é global')
  // Cobra hoje: a cobrança cai no mês atual, que é o detalhe aberto.
  await payingPub(0)
  await page.goto('/houdini/faturamento')
  const field = page.getByLabel('Imposto sobre o faturamento (%)')
  const rate = (await field.inputValue()) === '8,5' ? '6' : '8,5'
  await field.fill(rate)
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await expect(page.getByText('Imposto salvo')).toBeVisible()

  const detail = page.locator('section[aria-labelledby="fat-detail-h"]')
  await expect(detail).toContainText(`de imposto (${rate}%)`)
  const total = await detail.locator('.hd-num-total').innerText()
  const [net, gross] = [...total.matchAll(/R\$\s?([\d.,]+)/g)].map((m) => m[1])
  expect(net).not.toBe(gross)
  await expect(page.getByText(/Imposto em 0%/)).toHaveCount(0)

  await page.goto('/houdini/grimorio')
  await expect(
    page.getByText('mudou o imposto do Comercial').first()
  ).toBeVisible()
})

test('mostra o realizado do Stripe e os pagamentos de um mês passado', async ({
  page,
  request
}) => {
  const pub = await payingPub(40)
  const name = `Bar E2E ${pub.barId.slice(0, 8)}`
  // Dia 10 do mês passado, meio-dia de Brasília.
  const paidAt = new Date()
  paidAt.setUTCDate(10)
  paidAt.setUTCMonth(paidAt.getUTCMonth() - 1)
  paidAt.setUTCHours(15, 0, 0, 0)
  const unix = Math.floor(paidAt.getTime() / 1000)
  const invoiceId = `in_e2e_${crypto.randomUUID().slice(0, 8)}`
  const seeded = await request.post(`${STUB_URL}/stripe/paid-invoices`, {
    data: {
      invoices: [
        {
          id: invoiceId,
          object: 'invoice',
          status: 'paid',
          created: unix - 3600,
          amount_paid: 11_900,
          post_payment_credit_notes_amount: 0,
          status_transitions: { paid_at: unix },
          customer: `cus_e2e_${pub.barId.slice(0, 8)}`,
          parent: { subscription_details: { subscription: pub.subId } }
        }
      ]
    }
  })
  expect(seeded.ok()).toBe(true)

  await page.goto('/houdini/faturamento')
  const months = page.locator('section[aria-labelledby="fat-months-h"]')
  // A leitura do servidor vale 5 min: "Atualizar" traz a fatura semeada agora.
  await months.getByRole('button', { name: 'Atualizar' }).click()
  await expect(months.getByRole('button', { name: 'Atualizar' })).toBeEnabled()
  const realized = months.locator('tbody', {
    hasText: 'Realizado (Stripe e AbacatePay)'
  })
  const month = monthOf(paidAt)
  await realized.getByRole('button', { name: month }).click()

  const detail = page.locator('section[aria-labelledby="fat-detail-h"]')
  await expect(detail.getByRole('heading')).toHaveText(`Recebido em ${month}`)
  const row = detail.locator('tr', { hasText: name })
  await expect(row).toContainText('Cartão')
  await expect(row).toContainText('R$ 119,00')
  await expect(row).toContainText(
    `10/${String(paidAt.getUTCMonth() + 1).padStart(2, '0')}`
  )
  await expect(
    row.getByRole('link', { name: 'Ver no Stripe' })
  ).toHaveAttribute(
    'href',
    `https://dashboard.stripe.com/test/invoices/${invoiceId}`
  )
})
