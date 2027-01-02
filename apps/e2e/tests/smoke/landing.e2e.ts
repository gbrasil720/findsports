import type { Page } from '@playwright/test'
import { storageState } from '../../fixtures/auth'
import { expect, test } from '../../fixtures/test'

// WEB-501: landing v3 ("O Telão do Bar"). O telão de LED é enfeite: carrega a
// grade depois da página e não pode empurrar nada para o lado no celular.

const hasLed = (page: Page) =>
  page.locator('.lp3 canvas[data-led]').evaluateAll((list) => list.length)

test('celular: o topo cabe na tela, com o telão atrás', async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, 'só no projeto mobile')
  await page.goto('/')
  await expect(page.locator('.lp3 h1')).toBeVisible()
  expect(await hasLed(page)).toBe(4)
  // As provas do problema viram carrossel, cada uma com a sua dor embaixo; a
  // lista do computador fica escondida.
  await expect(page.locator('#lp3-pile .evt').first()).toBeVisible()
  await expect(page.locator('.lp3 .pains')).toBeHidden()
  // O topo cabe na tela, com o logo numa linha só. Pela posição das peças: o
  // `html` corta o que passa de lado, e a largura da página nunca acusa.
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 800 })
    const [barra, botao, logo] = await Promise.all(
      ['.nav', '.nav .btn-acid', '.nav .logo b'].map((peca) =>
        page.locator(`.lp3 ${peca}`).boundingBox()
      )
    )
    if (!barra || !botao || !logo) throw new Error('falta uma peça do topo')
    expect(botao.x + botao.width).toBeLessThanOrEqual(
      Math.min(barra.x + barra.width, width)
    )
    expect(logo.height).toBeLessThan(40)
    expect(logo.x).toBeGreaterThanOrEqual(0)
    expect(logo.x + logo.width).toBeLessThanOrEqual(botao.x)
  }
})

// O hero tem uma entrada só, ao Explorar, e a do bar ao lado (08/12/2026: o
// exemplo com bares fictícios saiu).
test('o hero leva ao Explorar e o bar ao cadastro', async ({ page }) => {
  await page.goto('/')
  const hero = page.locator('.lp3 .hero-cta')
  const explorar = hero.locator('[data-cta="hero_explore"]')
  await expect(explorar).toHaveText('Ver o que passa hoje')
  await expect(explorar).toHaveAttribute('href', '/dashboard')
  await expect(hero.locator('[data-cta="hero_pub_signup"]')).toHaveAttribute(
    'href',
    '/signup?role=pub'
  )
  await expect(page.locator('#busca')).toHaveCount(0)
})

test('o CTA do bar leva ao cadastro com "Tenho um bar" marcado', async ({
  page
}) => {
  await page.goto('/')
  const cta = page.locator('[data-cta="footer_pub_signup"]')
  await expect(cta).toHaveText('Cadastre seu bar')
  await expect(cta).toHaveAttribute('href', '/signup?role=pub')

  await cta.click()
  await expect(page).toHaveURL(/\/signup\?role=pub$/)
  await expect(
    page.getByRole('button', { name: 'Tenho um bar' })
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    page.getByRole('button', { name: 'Sou torcedor' })
  ).toHaveAttribute('aria-pressed', 'false')
})

// O nome da chamada diz para onde ela leva, e é ele que o `cta_clicked` manda:
// `_explore` para quem vai ver os jogos sem conta (WEB-501), `_app` para quem
// já tem sessão (WEB-278) e `_pub_signup` para o bar.
const ctaNames = (page: Page) =>
  page
    .locator('[data-cta]')
    .evaluateAll((list) => [
      ...new Set(list.map((el) => el.getAttribute('data-cta')))
    ])

test('sem sessão, as chamadas do torcedor levam ao Explorar', async ({
  page
}) => {
  await page.goto('/')
  const nav = page.locator('.lp3 .nav [data-cta="nav_explore"]')
  await expect(nav).toHaveAttribute('href', '/dashboard')
  await expect(nav).toHaveText('Ver o que passa hoje')
  expect((await ctaNames(page)).sort()).toEqual([
    'community_explore',
    'final_explore',
    'final_pub_signup',
    'footer_explore',
    'footer_pub_signup',
    'hero_explore',
    'hero_pub_signup',
    'nav_explore',
    'nav_pub_signup',
    'pub_pub_signup'
  ])
})

test.describe('com sessão', () => {
  test.use({ storageState: storageState('fan') })

  test('as chamadas principais se chamam *_app e levam a /app', async ({
    page
  }) => {
    // `?public=1`: sem ele o guard manda o torcedor logado para o dashboard.
    await page.goto('/?public=1')
    const nav = page.locator('.lp3 .nav [data-cta="nav_app"]')
    await expect(nav).toHaveAttribute('href', '/app')
    await expect(nav).toHaveText('Ver o que passa hoje')
    // As do bar continuam sendo cadastro.
    expect((await ctaNames(page)).sort()).toEqual([
      'community_app',
      'final_app',
      'final_pub_signup',
      'footer_app',
      'footer_pub_signup',
      'hero_app',
      'hero_pub_signup',
      'nav_app',
      'nav_pub_signup',
      'pub_pub_signup'
    ])
  })
})

// Troca de tema: sem escolha, o claro (mesmo com o sistema no escuro); a
// escolha do rodapé vale na hora e fica guardada; "Auto" segue o sistema.
test('o tema abre claro e a escolha do rodapé vale e fica guardada', async ({
  page
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')

  const tema = page.locator('footer.foot').getByRole('group', { name: 'Tema' })
  // Confere o rádio antes de recarregar: com o sistema escuro, "Auto" também
  // pinta a página de escuro e mascarava um toque no lugar errado.
  await tema.getByText('Escuro').click()
  await expect(tema.getByRole('radio', { name: 'Escuro' })).toBeChecked()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  // Abre de novo pelo `goto` da suíte, que só volta com a página hidratada:
  // o `<html>` escuro vem do script do head, o rádio só depois do React.
  // (WEB-516: a falha do celular do CI era do `vite dev`, que compilava e
  // recarregava módulos no meio da visita; a suíte roda no build desde então.)
  await page.goto('/')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(tema.getByRole('radio', { name: 'Escuro' })).toBeChecked()

  await tema.getByText('Auto').click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(html).toHaveAttribute('data-theme', 'light')
})

// A medalha balança sempre. Redesenhando fora da tela, ela gastava bateria de
// quem só passou por ela e deixava o rodapé do celular lento a ponto de
// estourar o teste do tema, no CI sem placa de vídeo.
test.describe('medalha 3D', () => {
  test.use({ deviceScaleFactor: 1 })

  test('desenha na tela e para longe dela', async ({ page }) => {
    // Conta os desenhos sem pintar: sem placa de vídeo, o primeiro quadro leva
    // mais de 10 s no CI.
    await page.addInitScript({
      content: `window.desenhos = 0
        for (const f of ['drawElements', 'drawArrays', 'drawElementsInstanced']) {
          WebGL2RenderingContext.prototype[f] = () => void desenhos++
        }`
    })
    await page.goto('/')
    const html = page.frameLocator('.stage iframe').locator('html')
    const desenhosEm300ms = () =>
      html.evaluate(
        'new Promise((r) => { const antes = desenhos; setTimeout(() => r(desenhos - antes), 300) })'
      )

    await page.locator('.stage').scrollIntoViewIfNeeded()
    await expect.poll(desenhosEm300ms).toBeGreaterThan(0)

    await page.locator('footer.foot').scrollIntoViewIfNeeded()
    await expect.poll(desenhosEm300ms).toBe(0)
  })
})
