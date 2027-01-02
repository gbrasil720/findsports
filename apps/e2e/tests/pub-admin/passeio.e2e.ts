import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { signIn } from '../../fixtures/auth'
import { query } from '../../fixtures/db'
import { createEvent } from '../../fixtures/going'
import { print } from '../../fixtures/prints'
import { createPub, inDays, type Plan } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// WEB-501: o passeio pelo painel do bar novo (`components/painel/passeio.tsx`)
// troca de tela, destaca o que importa e muda pelo plano. Nenhum passo anda
// sozinho: só por "Próximo" (ou "Agora não").

const PASSOS: Record<Plan, [string, RegExp][]> = {
  starter: [
    ['Seu jogo já está no ar', /\/admin\/?$/],
    ['Todos os seus jogos', /\/admin\/jogos$/],
    ['Foto de capa e horário', /\/admin\/meu-espaco$/],
    ['Onde o jogo vira número', /\/admin\/desempenho$/],
    ['Passeio feito', /\/admin\/?$/]
  ],
  pro: [
    ['Seu jogo já está no ar', /\/admin\/?$/],
    ['Todos os seus jogos', /\/admin\/jogos$/],
    ['Foto de capa e horário', /\/admin\/meu-espaco$/],
    ['Por onde te procuraram', /\/admin\/desempenho$/],
    ['Passeio feito', /\/admin\/?$/]
  ],
  elite: [
    ['Seu jogo já está no ar', /\/admin\/?$/],
    ['Todos os seus jogos', /\/admin\/jogos$/],
    ['Foto de capa e horário', /\/admin\/meu-espaco$/],
    ['O código do balcão', /\/admin\/quem-vai$/],
    ['Quem foi de verdade', /\/admin\/desempenho$/],
    ['Passeio feito', /\/admin\/?$/]
  ]
}

const tip = (page: Page) => page.locator('.pn-tour-tip')
const next = (page: Page) => tip(page).locator('.pn-acid')

type Quadro = { passo: string; x: number; y: number }

// Onde a dica aparece em cada quadro em que está à vista (o centro, que a
// escala da entrada não mexe). Ela não pode aparecer num lugar e pular para
// o destaque depois: antes, cada passo abria no canto da tela.
const gravarQuadros = (page: Page) =>
  page.addInitScript(`
    window.__quadros = []
    const loop = () => {
      const el = document.querySelector('.pn-tour-tip')
      if (el && getComputedStyle(el).visibility === 'visible') {
        const r = el.getBoundingClientRect()
        window.__quadros.push({
          passo: el.querySelector('.mono')?.textContent ?? '',
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2)
        })
      }
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  `)

/**
 * Os quadros do passo fora de onde a dica está agora, depois de olhar a dica
 * por um tempo: sem a espera, a conta podia rodar com um quadro só (ou
 * nenhum) e passar sem ter visto nada.
 */
const quadrosForaDoLugar = async (page: Page, passo: string) => {
  await page.waitForTimeout(500)
  const quadros = (await page.evaluate<Quadro[]>('window.__quadros')).filter(
    (q) => q.passo.startsWith(passo)
  )
  expect(quadros.length, `quadros gravados de ${passo}`).toBeGreaterThan(1)
  const fim = quadros.at(-1) as Quadro
  return quadros.filter((q) => Math.hypot(q.x - fim.x, q.y - fim.y) > 4)
}

for (const plan of ['starter', 'pro', 'elite'] as const) {
  test(`passeio do ${plan}: ${PASSOS[plan].length} telas, cada uma pelo "Próximo"`, async ({
    page
  }, testInfo) => {
    const tag = randomUUID().slice(0, 6)
    const { user, barId } = await createPub({
      subscription: {
        plan,
        status: 'trialing',
        currentPeriodEnd: inDays(90)
      },
      bar: {
        name: `Bar do Passeio ${tag}`,
        // Cidade só deste teste: a semana sugere jogos dos bares da cidade.
        city: `Sorocaba ${tag}`,
        uf: 'SP',
        routine: JSON.stringify({ games: 8, spend: 60, wants: [] })
      }
    })
    await createEvent(barId, {
      startsAt: inDays(1),
      championship: `Final ${tag}`
    })
    await signIn(page, user)
    await gravarQuadros(page)
    await page.goto('/admin?passeio=1')

    const passos = PASSOS[plan]
    for (const [i, [titulo, rota]] of passos.entries()) {
      await expect(page).toHaveURL(rota)
      const dialog = page.getByRole('dialog', { name: titulo })
      await expect(dialog).toBeVisible()
      await expect(
        dialog.getByText(`${i + 1} de ${passos.length}`)
      ).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: 'Pular o passeio' })
      ).toBeVisible()
      await expect(page.locator('.pn-tour-spot')).toBeVisible()
      await print(page, testInfo, `passeio-${plan}-${i + 1}`, 600)
      expect(
        await quadrosForaDoLugar(page, `${i + 1} de ${passos.length}`)
      ).toEqual([])

      if (titulo === 'O código do balcão') {
        await page
          .getByRole('button', { name: 'Validar o código de exemplo' })
          .click()
        await expect(page.getByText('Código validado')).toBeVisible()
        // A ação do passo muda o texto; quem segue é o dono.
        await page.waitForTimeout(2500)
        await expect(dialog).toContainText('É isso: no balcão')
        await expect(page).toHaveURL(rota)
        // Simulação só na tela: nenhum código nem visita no banco.
        expect(
          await query(
            'SELECT 1 FROM reservation r JOIN event e ON e.id = r.event_id WHERE e.bar_id = $1',
            [barId]
          )
        ).toHaveLength(0)
        await print(page, testInfo, `passeio-${plan}-${i + 1}-validado`, 300)
      }
      await next(page).click()
    }

    await expect(tip(page)).toHaveCount(0)
    await expect(page.getByText('Bom jogo. O painel é seu.')).toBeVisible()
    const card = page.getByRole('region', {
      name: /Primeiros passos do Bar do Passeio/
    })
    await expect(card.getByText('Conhecer o painel')).toHaveCount(0)
    await expect(card.getByText(/^Já feito: .*passeio/)).toBeVisible()
    await print(page, testInfo, `passeio-${plan}-card`, 600)
  })
}

test('bar de antes do cadastro novo não vê passeio nem Primeiros passos', async ({
  page
}) => {
  const { user, barId } = await createPub()
  await createEvent(barId, { startsAt: inDays(1) })
  await signIn(page, user)
  await page.goto('/admin?passeio=1')
  await expect(
    page.getByRole('heading', { level: 1, name: /no ar/i })
  ).toBeVisible()
  await expect(page.getByText('Primeiros passos do')).toHaveCount(0)
  await expect(tip(page)).toHaveCount(0)
})

test('sem o destaque da tela, "Pular o passeio" fica à vista enquanto a dica espera', async ({
  page
}) => {
  const { user, barId } = await createPub({
    subscription: {
      plan: 'starter',
      status: 'trialing',
      currentPeriodEnd: inDays(90)
    },
    bar: { routine: JSON.stringify({ games: 8, spend: 60, wants: [] }) }
  })
  await createEvent(barId, { startsAt: inDays(1) })
  await signIn(page, user)
  await page.goto('/admin?passeio=1')
  await expect(
    page.getByRole('dialog', { name: 'Seu jogo já está no ar' })
  ).toBeVisible()
  // Jogos sem o alvo do passo, como numa grade que não carregou.
  await page.evaluate(`
    const tirar = () => {
      for (const el of document.querySelectorAll('[data-passeio^="jogos"]')) {
        el.removeAttribute('data-passeio')
      }
    }
    new MutationObserver(tirar).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true
    })
  `)
  await next(page).click()
  await expect(page).toHaveURL(/\/admin\/jogos$/)
  // Antes da desistência (240 quadros, uns 4 s), que mostraria a dica.
  const pular = page.getByRole('button', { name: 'Pular o passeio' })
  await expect(pular).toBeVisible({ timeout: 2000 })
  await expect(tip(page)).toBeHidden()
  await pular.click()
  await expect(tip(page)).toHaveCount(0)
  await expect(page.getByText(/^Passeio pausado/)).toBeVisible()
})
