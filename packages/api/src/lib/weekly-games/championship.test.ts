import { describe, expect, test } from 'bun:test'
import { championshipKey, hasStage } from './championship'

describe('chave do campeonato (WEB-581)', () => {
  test.each([
    ['Final - Copa do Brasil', 'Copa do Brasil'],
    ['Copa do Brasil (Semifinal)', 'Copa do Brasil'],
    ['Final da Copa do Brasil 2026', 'Copa do Brasil'],
    ['FIFA Intercontinental cup', 'Mundial de Clubes'],
    ['Brasileirão', 'Brasileirão Série A'],
    ['Brasileirão - 38ª rodada', 'Brasileirão Série A'],
    ['Campeonato Paulista', 'Paulistão'],
    ['UEFA Champions League - Oitavas de final', 'Champions League'],
    ['Campeonato Inglês', 'Premier League'],
    ['LaLiga 2026/27', 'La Liga'],
    ['Copa Libertadores', 'Libertadores'],
    ['NFL Playoffs', 'NFL'],
    ['NBA Finals', 'NBA']
  ])('%s é %s', (variant, name) => {
    expect(championshipKey(variant)).toBe(championshipKey(name))
  })

  test.each([
    ['Brasileirão Série B', 'Brasileirão Série A'],
    ['Brasileirão Feminino', 'Brasileirão'],
    ['Copa do Brasil Sub-20', 'Copa do Brasil'],
    ['NBA Cup', 'NBA'],
    ['Copa do Mundo', 'Mundial de Clubes'],
    ['Copa del Rey', 'La Liga'],
    ['Euroliga Final Four', 'Euroliga']
  ])('%s não é %s', (a, b) => {
    expect(championshipKey(a)).not.toBe(championshipKey(b))
  })

  test('nome que é só a fase continua com chave', () => {
    expect(championshipKey('Final')).toBe('final')
  })

  test('fase no nome', () => {
    expect(hasStage('Final - Copa do Brasil')).toBe(true)
    expect(hasStage('Copa do Brasil 2026')).toBe(false)
  })
})
