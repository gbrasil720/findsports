import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EVENT_NOUNS,
  eventBreakdown,
  eventCount,
  eventNoun,
  eventTotal,
  eventWords,
  yourEvent
} from './event-noun'

describe('event-noun', () => {
  test('todo esporte da plataforma tem nome', () => {
    const catalog = readdirSync(join(import.meta.dir, 'catalog/data'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace('.json', ''))
    const seed = [
      ...readFileSync(join(import.meta.dir, 'seed/sports.ts'), 'utf8').matchAll(
        /slug: '([^']+)'/g
      )
    ].map((m) => m[1] as string)
    const migrations = readdirSync(join(import.meta.dir, 'migrations'))
      .filter((f) => f.endsWith('.sql'))
      .flatMap((f) => [
        ...readFileSync(
          join(import.meta.dir, 'migrations', f),
          'utf8'
        ).matchAll(/INSERT INTO "sport"[^;]*VALUES \([^)]*'([a-z0-9-]+)'\)/gi)
      ])
      .map((m) => m[1] as string)
    const all = new Set([...catalog, ...seed, ...migrations])
    expect(all.size).toBeGreaterThanOrEqual(7)
    for (const slug of all) expect(Object.keys(EVENT_NOUNS)).toContain(slug)
  })

  test('nome por esporte, "jogo" sem esporte', () => {
    expect(eventNoun('formula-1').one).toBe('corrida')
    expect(eventNoun('mma-ufc').many).toBe('lutas')
    expect(eventNoun('tenis').one).toBe('jogo')
    expect(eventNoun(null).one).toBe('jogo')
    expect(eventNoun('xadrez').one).toBe('jogo')
  })

  test('contagem: um tipo pelo nome, mistura neutra', () => {
    expect(eventCount(['futebol', 'basquete', 'futebol'])).toBe('3 jogos')
    expect(eventCount(['formula-1'])).toBe('1 corrida')
    expect(eventCount(['formula-1', 'formula-1'])).toBe('2 corridas')
    expect(eventCount(['futebol', 'mma-ufc'])).toBe('2 na tela')
    expect(eventCount([])).toBe('0 jogos')
    expect(eventTotal(4, ['basquete', 'futebol'])).toBe('4 jogos')
    expect(eventTotal(1, ['formula-1'])).toBe('1 corrida')
    expect(eventTotal(3, ['formula-1', 'mma-ufc'])).toBe('3 na tela')
  })

  test('a conta por tipo e a concordância', () => {
    expect(
      eventBreakdown(['futebol', 'formula-1', 'futebol', 'mma-ufc', 'volei'])
    ).toBe('3 jogos, 1 corrida e 1 luta')
    expect(eventBreakdown(['mma-ufc', 'formula-1'])).toBe('1 luta e 1 corrida')
    expect(eventBreakdown(['tenis'])).toBe('1 jogo')
    expect(yourEvent('formula-1')).toBe('Sua corrida')
    expect(yourEvent('futebol')).toBe('Seu jogo')
    const w = eventWords('mma-ufc')
    expect(`${w.ofThis} ${w.one}`).toBe('desta luta')
    expect(`${eventWords(null).next} ${eventWords(null).one}`).toBe(
      'próximo jogo'
    )
  })
})
