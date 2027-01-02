import { describe, expect, test } from 'bun:test'
import type { AdminEvent } from '@/components/admin/admin-model'
import {
  comOutraHora,
  diaDoJogo,
  marcados,
  montarSemana,
  motivo,
  quemMarcou
} from './hoje-semana'
import type { SugestaoDeJogo } from './sugestoes-de-jogo'

// Terça, 3/11/2026, 12:00 em Brasília.
const NOW = Date.parse('2026-11-03T15:00:00Z')

const evento = (id: string, startsAt: string, noAr = true, endsAt?: string) =>
  ({
    id,
    startsAt,
    endsAt: endsAt ?? null,
    championship: 'Brasileirão',
    participantFreeText: null,
    participants: [
      { team: { name: 'Cruzeiro' } },
      { team: { name: 'Flamengo' } }
    ],
    publishedAt: noAr ? '2026-11-01T00:00:00Z' : null,
    channel: 'Premiere'
  }) as unknown as AdminEvent

const sugestao = (
  title: string,
  startsAt: string,
  resto: Partial<SugestaoDeJogo> = {}
): SugestaoDeJogo => ({
  key: `${new Date(startsAt).toISOString()}|${title}`,
  title,
  sportId: 's',
  championship: 'Champions',
  startsAt,
  participantIds: [],
  participantFreeText: null,
  ...resto
})

describe('a semana de Hoje', () => {
  test('junta os jogos do bar e as sugestões, na ordem do horário', () => {
    const lista = montarSemana(
      [
        evento('a', '2026-11-03T22:30:00.000Z'),
        evento('ontem', '2026-11-02T22:30:00.000Z'),
        evento('longe', '2026-11-10T03:00:00.000Z'),
        evento('ultimo', '2026-11-10T02:59:00.000Z')
      ],
      [
        // O mesmo jogo que já está no ar não volta como sugestão.
        sugestao('Cruzeiro × Flamengo', '2026-11-03T22:30:00Z'),
        sugestao('Real Madrid × Barcelona', '2026-11-04T20:00:00Z', {
          channels: ['Space', 'Max', 'TNT']
        }),
        sugestao('Milan × Inter', '2026-11-05T20:00:00Z', {
          channels: ['ESPN'],
          channelConfirmed: false
        })
      ],
      {},
      NOW
    )
    expect(lista.map((j) => [j.titulo, j.noAr, j.canal])).toEqual([
      ['Cruzeiro × Flamengo', true, 'Premiere'],
      ['Real Madrid × Barcelona', false, 'Space e Max'],
      ['Milan × Inter', false, ''],
      ['Cruzeiro × Flamengo', true, 'Premiere']
    ])
  })

  test('a hora corrigida e a ida ao ar continuam a mesma linha', () => {
    const jogo = sugestao('Cruzeiro × Flamengo', '2026-11-05T22:30:00Z')
    const chaves = (
      eventos: AdminEvent[],
      sugestoes: SugestaoDeJogo[],
      ajustes: Parameters<typeof montarSemana>[2] = {}
    ) => montarSemana(eventos, sugestoes, ajustes, NOW).map((j) => j.chave)
    const [chave = ''] = chaves([], [jogo])
    const depois = '2026-11-05T19:00:00.000Z'
    expect(
      chaves([], [jogo], { [chave]: { startsAt: depois, canal: '' } })
    ).toEqual([chave])
    // Foi ao ar com a outra hora: nem linha nova, nem a sugestão de volta.
    expect(chaves([evento('a', depois)], [jogo])).toEqual([chave])
    expect(chaves([evento('a', depois, false)], [jogo])).toEqual([chave])
    // Dois jogos com o mesmo título no dia são duas linhas.
    expect(
      new Set(chaves([evento('a', depois), evento('b', jogo.startsAt)], [jogo]))
        .size
    ).toBe(2)
  })

  test('o jogo sai da semana quando acaba, não três horas depois do começo', () => {
    const ids = (...eventos: AdminEvent[]) =>
      montarSemana(eventos, [], {}, NOW).map((j) => j.evento?.id)
    expect(
      ids(
        evento('curto', '2026-11-03T13:00:00Z', true, '2026-11-03T14:30:00Z'),
        evento('longo', '2026-11-03T11:00:00Z', true, '2026-11-03T16:00:00Z'),
        evento('sem-fim', '2026-11-03T12:30:00Z'),
        evento('rascunho', '2026-11-03T14:30:00Z', false)
      )
    ).toEqual(['longo', 'sem-fim'])
  })

  test('completa até seis e guarda a correção da sugestão', () => {
    const muitas = Array.from({ length: 10 }, (_, i) =>
      sugestao(`Jogo ${i}`, `2026-11-05T${10 + i}:00:00Z`)
    )
    const semana = (ajustes: Parameters<typeof montarSemana>[2]) =>
      montarSemana(
        [evento('a', '2026-11-03T22:30:00Z', false)],
        muitas,
        ajustes,
        NOW
      )
    const chave = semana({})[1]?.chave ?? ''
    const lista = semana({
      [chave]: { startsAt: '2026-11-05T23:00:00.000Z', canal: 'Globo' }
    })
    expect(lista).toHaveLength(6)
    expect(lista.at(-1)).toMatchObject({
      chave,
      titulo: 'Jogo 0',
      canal: 'Globo'
    })
  })

  test('a hora corrigida para um jogo que já começou continua na lista', () => {
    const jogo = sugestao('Milan × Inter', '2026-11-03T20:00:00Z')
    const chave = montarSemana([], [jogo], {}, NOW)[0]?.chave ?? ''
    const com = (startsAt: string) =>
      montarSemana([], [jogo], { [chave]: { startsAt, canal: '' } }, NOW)
    expect(com('2026-11-03T14:30:00.000Z')).toHaveLength(1)
    expect(com('2026-11-03T11:30:00.000Z')).toHaveLength(0)
  })

  test('o jogo do e-mail entra na frente, mesmo com a semana cheia', () => {
    const cheia = Array.from({ length: 6 }, (_, i) =>
      evento(`e${i}`, `2026-11-04T1${i}:00:00Z`)
    )
    const lista = (foco?: string) =>
      montarSemana(
        cheia,
        [
          sugestao('Outro', '2026-11-05T20:00:00Z', { catalogId: 'w2' }),
          sugestao('Pedido', '2026-11-06T20:00:00Z', { catalogId: 'w1' })
        ],
        {},
        NOW,
        foco
      ).map((j) => j.titulo)
    expect(lista()).toHaveLength(6)
    expect(lista('w1')).toHaveLength(7)
    expect(lista('w1')).toContain('Pedido')
  })

  test('marca os que mais combinam, até o limite do plano', () => {
    const lista = montarSemana(
      [],
      [
        sugestao('Melhor', '2026-11-08T20:00:00Z'),
        sugestao('Segundo', '2026-11-04T20:00:00Z'),
        sugestao('Terceiro', '2026-11-05T20:00:00Z')
      ],
      {},
      NOW
    )
    const nomes = (on: Set<string>) =>
      lista.filter((j) => on.has(j.chave)).map((j) => j.titulo)
    expect(nomes(marcados(lista, {}, null))).toHaveLength(3)
    expect(nomes(marcados(lista, {}, 2))).toEqual(['Segundo', 'Melhor'])
    // Tirar um não põe outro no lugar.
    const melhor = lista.find((j) => j.titulo === 'Melhor')?.chave ?? ''
    expect(nomes(marcados(lista, { [melhor]: false }, 2))).toEqual(['Segundo'])
  })

  test('dia, hora e frases', () => {
    expect(diaDoJogo('2026-11-04T02:30:00Z', NOW)).toBe('Hoje')
    expect(diaDoJogo('2026-11-04T20:00:00Z', NOW)).toBe('Amanhã')
    expect(diaDoJogo('2026-11-07T21:30:00Z', NOW)).toBe('Sábado')
    expect(comOutraHora('2026-11-07T21:30:00Z', '16:00')?.toISOString()).toBe(
      '2026-11-07T19:00:00.000Z'
    )
    expect(quemMarcou(['Mariana Lopes', 'Rafael Lima', 'Bia'])).toBe(
      'Mariana, Rafael e Bia marcaram que vão'
    )
    expect(
      motivo(
        sugestao('x', '2026-11-04T20:00:00Z', {
          fansInCity: 1240,
          barsInNeighborhood: 1
        })
      )
    ).toBe('1.240 torcedores na cidade. 1 bar do bairro já anunciou.')
  })
})
