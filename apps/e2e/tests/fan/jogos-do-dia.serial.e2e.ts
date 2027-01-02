import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { insert, query } from '../../fixtures/db'
import {
  createEvent,
  north,
  pubAt,
  sportId,
  uniqueSpot
} from '../../fixtures/fan'
import { print } from '../../fixtures/prints'
import { expect, test } from '../../fixtures/test'

// O Explorar sem bar por perto com jogo (WEB-578): os jogos do dia vêm da lista
// semanal, que é de todo mundo. Por isso o arquivo é serial, e a lista começa
// e termina vazia.

const HORA = 3_600_000
/** Hoje, à meia-noite de Brasília (sem horário de verão desde 2019). */
const hoje = () => {
  const dia = new Date(Date.now() - 3 * HORA).toISOString().slice(0, 10)
  return Date.parse(`${dia}T03:00:00.000Z`)
}
/** `as(20.25)` = hoje, 20:15; `as(16, 1)` = amanhã, 16:00. */
const as = (hora: number, dias = 0) =>
  new Date(hoje() + (hora + dias * 24) * HORA)

const limpa = () => query('DELETE FROM weekly_game')
test.beforeEach(limpa)
test.afterEach(limpa)

const timeId = async (nome: string) =>
  (
    await query<{ id: string }>(
      'SELECT id FROM team WHERE name = $1 AND catalog_key IS NOT NULL LIMIT 1',
      [nome]
    )
  )[0]?.id

async function jogo(
  title: string,
  championship: string,
  startsAt: Date,
  sport = 'futebol'
) {
  // Como a leitura da semana: o jogo só leva os times com os dois no catálogo.
  const times = title.split(' × ')
  const ids = await Promise.all(times.map(timeId))
  const [home, away] = ids.length === 2 && ids.every(Boolean) ? ids : []
  await insert('weekly_game', {
    home_team_id: home ?? null,
    away_team_id: away ?? null,
    id: randomUUID(),
    week_start: '2026-01-05',
    key: `e2e-${randomUUID()}`,
    sport_id: await sportId(sport),
    championship,
    title,
    starts_at: startsAt
  })
}

/** A noite das imagens: um ao vivo e seis por vir. */
async function noite() {
  await jogo('Bahia × Vitória', 'Brasileirão', as(15))
  await jogo('Flamengo × Fluminense', 'Brasileirão', as(19))
  await jogo('Corinthians × Palmeiras', 'Brasileirão', as(20.5))
  await jogo('Fortaleza × Ceará', 'Copa do Nordeste', as(21))
  await jogo('Grêmio × Internacional', 'Copa Libertadores da América', as(21.5))
  await jogo('Athletico Paranaense × Red Bull Bragantino', 'Série A', as(22))
  await jogo('GP de São Paulo', 'Fórmula 1', as(22.5), 'formula-1')
  // As maiores palavras do futebol daqui, lado a lado.
  await jogo('Corinthians × Internacional', 'Libertadores', as(23))
}

async function abrir(page: Page, busca = '', spot = uniqueSpot()) {
  await page.context().setGeolocation(spot)
  await page.clock.setFixedTime(as(20.25))
  await page.goto(`/dashboard${busca}`)
  return page.locator('.jp:visible')
}

const titulo = (page: Page) =>
  page.locator('h1:visible, h2:visible').filter({ hasText: /Jogos de|Nada na/ })

/** Nada passa da largura da tela, nem do bloco dos jogos. */
async function semRolagemLateral(page: Page) {
  const sobra = await page.evaluate(`(() => {
    const bloco = [...document.querySelectorAll('.jp')].find((e) => e.offsetParent)
    const { left, right } = bloco.getBoundingClientRect()
    const fora = [...bloco.querySelectorAll('*:not(.sr, .sr *)')]
      .filter((e) => {
        const r = e.getBoundingClientRect()
        return r.right > right + 0.5 || r.left < left - 0.5
      })
      .map((e) => e.className + ': ' + e.textContent)
    const pagina = document.documentElement.scrollWidth - innerWidth
    const pai = bloco.parentElement
    if (pagina > 0) fora.push('página: ' + pagina)
    if (pai.scrollWidth > pai.clientWidth)
      fora.push('lista: ' + (pai.scrollWidth - pai.clientWidth))
    return fora
  })()`)
  expect(sobra).toEqual([])
}

test('lista os jogos do dia, com o ao vivo na frente, e abre o resto', async ({
  page
}, testInfo) => {
  await noite()
  const spot = uniqueSpot()
  const bar = await pubAt(north(spot, 1))
  const jp = await abrir(page, '', spot)

  await expect(titulo(page)).toHaveText('Jogos de hoje')
  const linhas = jp.getByRole('listitem')
  await expect(linhas).toHaveCount(4)
  await expect(linhas.nth(0).locator('.sr')).toHaveText(
    'Ao vivo, Flamengo × Fluminense, começou 19:00, Brasileirão'
  )
  await expect(linhas.nth(1).locator('.sr')).toHaveText(
    'Corinthians × Palmeiras, 20:30, Brasileirão'
  )
  // As cores do time, com a sigla dele, e o neutro em quem não está no catálogo.
  const selo = linhas.nth(1).locator('.jp-b').nth(1)
  await expect(selo).toHaveText('PAL')
  await expect(selo).toHaveCSS('background-image', /rgb\(0, 100, 55\)/)
  await expect(jp).not.toContainText('Bahia')
  await expect(jp).toContainText('Nenhum bar até 5 km publicou jogo hoje.')
  await expect(page.locator('.rule-wrap')).toHaveCount(0)
  await expect(page.getByText('Jogos de exemplo')).toHaveCount(0)
  await expect(page.getByText('Em breve: indique')).toHaveCount(0)
  // Quem não publicou nada continua no fim, depois da faixa.
  await expect(
    page
      .locator('.jp:visible ~ *', { hasText: bar.name })
      .or(page.locator(':has(> .jp:visible) ~ *', { hasText: bar.name }))
  ).toHaveCount(1)
  await print(page, testInfo, 'jogos-do-dia', 600)
  await page.locator('article:visible', { hasText: bar.name }).hover()
  await print(page, testInfo, 'fim-da-pagina', 600)

  const verMais = jp.getByRole('button', { name: 'Ver mais 3 jogos' })
  const tamanho = page.viewportSize()
  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    const mapa = page.getByRole('button', { name: 'Ver mapa' })
    await expect(mapa).toBeVisible()
    // Clicável de verdade: o Playwright recusa se outra coisa estiver em cima.
    for (const botao of [mapa, verMais]) await botao.click({ trial: true })
    await page.evaluate('scrollTo(0, 0)')
    await print(page, testInfo, `fechada-${width}`, 600)
    const a = await mapa.boundingBox()
    const b = await verMais.boundingBox()
    if (!a || !b) throw new Error('botão sem caixa')
    expect(a.y + a.height, `${width} px`).toBeLessThan(b.y)
    // Aberto, ele flutua sobre o mapa e traz a lista de volta.
    await mapa.click()
    await page.getByRole('button', { name: 'Ver lista' }).click()
    await expect(mapa).toBeVisible()
  }
  if (tamanho) await page.setViewportSize(tamanho)

  await verMais.click()
  await expect(linhas).toHaveCount(7)
  await expect(linhas.nth(4)).toBeFocused()
  await expect(jp.getByRole('button', { name: /Ver mais/ })).toHaveCount(0)
  await expect(linhas.nth(4).locator('.jp-b')).toHaveText(['ATH', 'RED'])
  await expect(linhas.nth(5).locator('.sr')).toHaveText(
    'GP de São Paulo, 22:30, Fórmula 1'
  )
  await print(page, testInfo, 'lista-aberta', 600)

  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(linhas.first()).toBeVisible()
    await semRolagemLateral(page)
    // "Copa do Nordeste" cabe em uma linha desde 320 px.
    const campeonato = await linhas.nth(2).locator('.jp-c').boundingBox()
    expect(campeonato?.height, `${width} px`).toBeLessThan(20)
    await print(page, testInfo, `largura-${width}`, 300)
  }
})

test('no celular a folha abre logo abaixo dos dias', async ({
  page
}, testInfo) => {
  test.skip(
    !testInfo.project.name.startsWith('mobile'),
    'só há folha no celular'
  )
  await noite()
  const jp = await abrir(page)
  await expect(jp.getByRole('listitem')).toHaveCount(4)
  await expect
    .poll(async () => {
      const mapa = await page.locator('.mx').boundingBox()
      const folha = await page.locator('.msheet').boundingBox()
      if (!mapa || !folha) return null
      const topo = await page
        .locator('.mtop')
        .evaluate(
          (e) => (e as unknown as { offsetHeight: number }).offsetHeight
        )
      return Math.round(folha.y - mapa.y) - topo
    })
    .toBe(47)
})

test('o raio e o dia mudam a faixa, e a lista volta fechada', async ({
  page
}) => {
  await noite()
  await jogo('Lakers × Celtics', 'NBA', as(16, 1), 'basquete')
  const jp = await abrir(page)

  await jp.getByRole('button', { name: /Ver mais/ }).click()
  await jp.getByRole('button', { name: 'Ver até 10 km' }).click()
  await expect(jp).toContainText('Nenhum bar até 10 km publicou jogo hoje.')
  await jp.getByRole('button', { name: 'Ver até 25 km' }).click()
  await expect(jp).toContainText('Nenhum bar até 25 km publicou jogo hoje.')
  await expect(jp.getByRole('button', { name: /Ver até/ })).toHaveCount(0)

  await page.getByRole('tab', { name: /^Amanhã/ }).click()
  await expect(titulo(page)).toHaveText('Jogos de amanhã')
  await expect(jp).toContainText(
    'Nenhum bar até 25 km publicou jogo para amanhã.'
  )
  await expect(jp.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('tab', { name: /^Hoje/ }).click()
  await expect(jp.getByRole('listitem')).toHaveCount(4)
})

test('sem jogo no dia, oferece o próximo dia que tem', async ({
  page
}, testInfo) => {
  await jogo('Santos × Botafogo', 'Brasileirão', as(16, 1))
  const jp = await abrir(page)

  await expect(titulo(page)).toHaveText('Nada na tela por perto')
  await expect(jp).toContainText('Sem jogo na lista hoje')
  await expect(jp).toContainText('O próximo é amanhã, ')
  await print(page, testInfo, 'sem-jogo', 600)
  await jp.getByRole('button', { name: 'Ver jogos de amanhã' }).click()
  await expect(titulo(page)).toHaveText('Jogos de amanhã')
  await expect(jp.getByRole('listitem')).toHaveCount(1)
  // Nenhum ao vivo: a lista vai direto às linhas.
  await expect(jp.locator('.vivo')).toHaveCount(0)
})

test('todos acabaram e o próximo está mais longe', async ({
  page
}, testInfo) => {
  await jogo('Bahia × Vitória', 'Brasileirão', as(14))
  await jogo('Santos × Botafogo', 'Brasileirão', as(16, 3))
  const jp = await abrir(page)

  await expect(jp).toContainText('Os jogos de hoje já acabaram')
  await expect(jp).toContainText(/O próximo é \S+, \d+\./)
  await expect(
    jp.getByRole('button', { name: /^Ver jogos de (?!amanhã)/ })
  ).toBeVisible()
  await print(page, testInfo, 'ja-acabaram', 600)
})

test('nada nos próximos dias: sem botão', async ({ page }) => {
  const jp = await abrir(page)
  await expect(jp).toContainText('Sem jogo na lista hoje')
  await expect(jp).toContainText('Nenhum jogo na lista nos próximos dias.')
  await expect(jp.getByRole('button', { name: /Ver jogos/ })).toHaveCount(0)
})

test('carregando e não carregou', async ({ page }, testInfo) => {
  await noite()
  let soltar = () => {}
  const preso = new Promise<void>((ok) => {
    soltar = ok
  })
  let falha = true
  await page.route(/pubs\.gamesOfDay/, async (route) => {
    await preso
    if (falha) await route.abort()
    else await route.continue()
  })
  const jp = await abrir(page)

  await expect(titulo(page)).toHaveText('Jogos de hoje')
  await expect(jp.locator('[aria-busy="true"] .jp-esq')).toHaveCount(4)
  await expect(jp).toContainText('Nenhum bar até 5 km publicou jogo hoje.')
  await print(page, testInfo, 'carregando', 600)

  soltar()
  const erro = jp.getByRole('alert')
  await expect(erro).toContainText('Não carregou', { timeout: 30_000 })
  await expect(erro).toContainText('Não deu para buscar os jogos de hoje.')
  await expect(titulo(page)).toHaveText('Jogos de hoje')
  await print(page, testInfo, 'nao-carregou', 600)

  falha = false
  await erro.getByRole('button', { name: 'Tentar de novo' }).click()
  await expect(jp.getByRole('listitem')).toHaveCount(4)
})

test('com bar passando jogo, ou com busca, nada muda', async ({ page }) => {
  await noite()
  const spot = uniqueSpot()
  const bar = await pubAt(north(spot, 1))
  await createEvent({
    barId: bar.barId,
    startsAt: as(21),
    freeText: 'Santos × Vasco'
  })
  const jp = await abrir(page, '', spot)
  await expect(
    page.locator('article:visible', { hasText: bar.name })
  ).toHaveCount(1)
  await expect(jp).toHaveCount(0)

  await page.getByRole('searchbox').fill('xadrez')
  await expect(page.locator('.empty:visible')).toContainText(
    'Nada com essa busca neste dia.'
  )
  await expect(jp).toHaveCount(0)
})

test('jogo que passa da meia-noite segue na régua do dia seguinte', async ({
  page
}, testInfo) => {
  const spot = uniqueSpot()
  const bar = await pubAt(north(spot, 1))
  await createEvent({
    barId: bar.barId,
    startsAt: as(-1.5),
    // O servidor segue o relógio de verdade: tem de estar rolando nele também.
    endsAt: new Date(Date.now() + HORA),
    freeText: 'Santos × Vasco'
  })
  await page.context().setGeolocation(spot)
  await page.clock.setFixedTime(as(0.5))
  await page.goto('/dashboard')
  const jogo = page.locator('.gm:visible', { hasText: 'Santos × Vasco' })
  await expect(jogo).toContainText('AO VIVO')
  await expect(jogo).toContainText('22:30')
  // O campeonato aparece com espaço para se ler ou sai inteiro: nada de "· …".
  const [largura = 0, inteira = 0] = await jogo
    .locator('.ch')
    .evaluate((e) => [e.clientWidth, e.scrollWidth])
  expect(largura === 0 || largura >= Math.min(inteira, 48)).toBe(true)
  await expect(
    page.locator('article:visible', { hasText: bar.name })
  ).toHaveCount(1)
  await expect(page.locator('.jp:visible')).toHaveCount(0)
  await print(page, testInfo, 'depois-da-meia-noite', 600)
})
