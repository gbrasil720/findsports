import { expect, test } from 'bun:test'
import { desenhoDaOferta } from './oferta-desenho'

test('o desenho acompanha o texto da oferta', () => {
  const casos: [string | null, string][] = [
    [null, 'nada'],
    ['  ', 'nada'],
    ['Chopp em dobro', 'chopp'],
    ['Cerveja em dobro até as 20h', 'chopp'],
    ['Primeira rodada por nossa conta', 'caneca'],
    ['15 % na conta', '15%'],
    ['Compre 2 por 1', '2×1'],
    ['Dose de gin com desconto', 'caipirinha'],
    ['Batata frita na mesa', 'batata'],
    ['Sobremesa da casa', 'presente']
  ]
  for (const [texto, desenho] of casos)
    expect(desenhoDaOferta(texto)).toBe(desenho)
})
