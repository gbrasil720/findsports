import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrast, TEAM_COLORS, teamBadge } from './team-colors'

const DATA = join(import.meta.dir, 'catalog/data')
type Entry = { key: string; name: string; hidden?: boolean }
const read = (file: string): Entry[] =>
  JSON.parse(readFileSync(join(DATA, file), 'utf8'))

test('toda chave é de um time do catálogo', () => {
  const keys = new Set(
    readdirSync(DATA)
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) => read(file).map(({ key }) => key))
  )
  expect(Object.keys(TEAM_COLORS).filter((k) => !keys.has(k))).toEqual([])
})

test('sigla de três letras, cores em hexadecimal e faixa que se vê', () => {
  for (const [id, [code, main, stripe]] of Object.entries(TEAM_COLORS)) {
    expect(code, id).toMatch(/^[A-Z0-9]{3}$/)
    expect(main, id).toMatch(/^#[0-9a-f]{6}$/)
    expect(stripe, id).toMatch(/^#[0-9a-f]{6}$/)
    expect(main, id).not.toBe(stripe)
  }
})

test('as letras têm 4,5:1 sobre a cor do time', () => {
  const low = Object.keys(TEAM_COLORS).flatMap((id) => {
    const badge = teamBadge(id)
    const ratio = badge ? contrast(badge.ink, badge.main) : 0
    return ratio < 4.5 ? [`${id} ${badge?.code} ${ratio.toFixed(2)}`] : []
  })
  expect(low).toEqual([])
})

test('letra branca quando dá contraste, escura quando não; sem cor, nulo', () => {
  expect(teamBadge('Q17479')).toEqual({
    code: 'FLA',
    main: '#c8102e',
    stripe: '#12120f',
    ink: '#ffffff'
  })
  expect(teamBadge('Q80955')?.ink).toBe('#12120f')
  expect(teamBadge('Q0')).toBeNull()
  expect(teamBadge(null)).toBeNull()
})
