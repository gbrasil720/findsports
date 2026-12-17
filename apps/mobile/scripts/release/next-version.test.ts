import { describe, expect, test } from 'bun:test'
import { bumpFor, nextVersion } from './next-version'

describe('bumpFor', () => {
  test('feat sobe o minor', () => {
    expect(bumpFor(['fix(mobile): x', 'feat(mobile): y'])).toBe('minor')
  })
  test('quebra (!) sobe o minor na 0.x', () => {
    expect(bumpFor(['refactor(api)!: troca o contrato'])).toBe('minor')
  })
  test('só fix, perf e refactor sobem o patch', () => {
    expect(bumpFor(['fix(mobile): a', 'perf: b', 'refactor: c'])).toBe('patch')
  })
  test('sem commit também sobe o patch (rodada à mão)', () => {
    expect(bumpFor([])).toBe('patch')
  })
  test('"feature" no meio do texto não conta', () => {
    expect(bumpFor(['fix(mobile): feat: no texto'])).toBe('patch')
  })
})

describe('nextVersion', () => {
  test('patch, minor e major', () => {
    expect(nextVersion('0.1.0', 'patch')).toBe('0.1.1')
    expect(nextVersion('0.1.7', 'minor')).toBe('0.2.0')
    expect(nextVersion('0.9.3', 'major')).toBe('1.0.0')
  })
  test('versão torta lança', () => {
    expect(() => nextVersion('0.1', 'patch')).toThrow()
  })
})
