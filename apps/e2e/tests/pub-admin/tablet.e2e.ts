import { signIn } from '../../fixtures/auth'
import { createEvent, createTicket } from '../../fixtures/going'
import { createPub, inDays } from '../../fixtures/pubs'
import { expect, test } from '../../fixtures/test'

// Tablet em pé (744 px, o iPad mini): o painel do computador em colunas
// estreitas. Ao lado de botões, um texto pode chegar a uma letra por linha.

/**
 * Texto que passa da borda da tela e texto espremido (4 linhas em menos de
 * 110 px). Pela posição de cada um: o `html` corta o que sobra de lado, então o
 * `scrollWidth` da página nunca acusa nada.
 */
const problemas = `(() => {
  const achados = []
  const textos = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (textos.nextNode()) {
    const faixa = document.createRange()
    faixa.selectNodeContents(textos.currentNode)
    const { width, right } = faixa.getBoundingClientRect()
    const texto = textos.currentNode.data.trim()
    if (right > innerWidth + 1) achados.push('fora da tela: ' + texto)
    if (width < 110 && faixa.getClientRects().length >= 4)
      achados.push('espremido: ' + texto)
  }
  return achados
})()`

test('tablet em pé: nada espremido nem fora da tela', async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, 'tablet é de toque: uma vez só')
  await page.setViewportSize({ width: 744, height: 1133 })
  const pub = await createPub({
    subscription: {
      plan: 'elite',
      status: 'trialing',
      currentPeriodEnd: inDays(90)
    },
    // Com a rotina do cadastro, Hoje mostra o card "Primeiros passos".
    bar: { routine: JSON.stringify({ games: 8, spend: 60, wants: [] }) }
  })
  const { eventId } = await createEvent(pub.barId, { startsAt: inDays(1) })
  await createTicket(eventId)
  // Com um jogo encerrado, Desempenho mostra os números no lugar da contagem.
  await createEvent(pub.barId, { startsAt: inDays(-2) })
  await signIn(page, pub.user)

  for (const [rota, pronto] of [
    ['/admin', 'Mandar o link do bar'],
    ['/admin/jogos', 'Buscar jogo ou time'],
    ['/admin/quem-vai', 'Treine o balcão'],
    ['/admin/desempenho', 'Atividade diária'],
    ['/admin/meu-espaco', 'Características do bar']
  ] as const) {
    await page.goto(rota)
    await expect(page.getByText(pronto).first()).toBeVisible()
    expect(await page.evaluate(problemas), rota).toEqual([])
  }
})
