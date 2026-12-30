import { readFile } from 'node:fs/promises'
import { signIn } from '../../fixtures/auth'
import { createEvent } from '../../fixtures/going'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Divulgar: a folha do cartaz em Hoje, o link curto e a prévia dele. Roda o
// gerador de verdade (satori e resvg), que só quebra com o app montado.

const PNG = '89504e470d0a1a0a'
const isPng = (body: Buffer) => body.subarray(0, 8).toString('hex') === PNG
const ogImage = (html: string) =>
  html
    .match(/property="og:image" content="([^"]*\/api\/share\/[^"]+)"/)?.[1]
    ?.replaceAll('&amp;', '&') ?? ''

test('o cartaz do jogo sai em imagem, e o link leva a prévia e conta quem abriu', async ({
  page,
  request
}) => {
  const pub = await createPub({ subscription: { plan: 'elite' } })
  const { eventId, championship: jogo } = await createEvent(pub.barId, {
    startsAt: inDays(1)
  })
  await signIn(page, pub.user)
  await page.goto('/admin')
  await page.getByRole('button', { name: `Divulgar ${jogo}` }).click()
  const folha = page.getByRole('dialog', { name: `Divulgar ${jogo}` })
  await folha.getByRole('button', { name: 'Dia', exact: true }).click()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    folha.getByRole('button', { name: 'Baixar' }).click()
  ])
  expect(isPng(await readFile(await download.path()))).toBe(true)

  // O WhatsApp abre com o texto e o link curto, sem ir à internet.
  await page
    .context()
    .route('https://wa.me/**', (route) => route.fulfill({ body: 'ok' }))
  const [aba] = await Promise.all([
    page.waitForEvent('popup'),
    folha.getByRole('button', { name: 'Mandar no WhatsApp' }).click()
  ])
  await aba.waitForURL('https://wa.me/**')
  const texto = new URL(aba.url()).searchParams.get('text') ?? ''
  expect(texto).toContain(jogo)
  const link = new URL(texto.match(/https?:\/\/\S+\/j\/\w+/)?.[0] ?? '')

  // O robô da prévia recebe o cartaz escolhido e não conta como gente.
  const previa = await request.get(link.pathname, {
    headers: { 'user-agent': 'WhatsApp/2.24' }
  })
  expect(previa.status()).toBe(200)
  expect(new URL(previa.url()).searchParams.get('jogo')).toBe(eventId)
  const imagem = new URL(ogImage(await previa.text()))
  expect(imagem.pathname).toBe('/api/share/card.png')
  const cartaz = await request.get(imagem.pathname + imagem.search)
  expect(cartaz.headers()['content-type']).toBe('image/png')
  expect(isPng(await cartaz.body())).toBe(true)

  await request.get(link.pathname)
  await page.goto('/admin')
  await expect(
    page.getByRole('button', {
      name: `Divulgar ${jogo}. 1 pessoa abriu seu link`
    })
  ).toBeVisible()
})

test('o cartaz da semana sai em imagem e na prévia da página do bar', async ({
  request
}) => {
  const pub = await createPub({ subscription: { plan: 'starter' } })
  await createEvent(pub.barId, { startsAt: inDays(1) })
  const semana = await request.get(`/api/share/week.png?b=${pub.barId}`)
  expect(semana.headers()['content-type']).toBe('image/png')
  expect(isPng(await semana.body())).toBe(true)

  // Nome qualquer: o 301 leva ao endereço certo, com a busca.
  const pagina = await request.get(`/bar/x-${pub.barId.slice(0, 8)}?ref=semana`)
  expect(new URL(ogImage(await pagina.text())).pathname).toBe(
    '/api/share/week.png'
  )
  // Bar que não existe: 404, sem imagem.
  expect((await request.get('/api/share/week.png?b=nada')).status()).toBe(404)
})
