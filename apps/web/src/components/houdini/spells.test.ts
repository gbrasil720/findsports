import { describe, expect, it } from 'bun:test'
import { APP_CONFIG_KEYS } from '@findsports_oficial/api/lib/app-config/registry'

import { spellFields, spellInfo } from './spells'

describe('feitiços do Houdini', () => {
  it('todo feitiço do registro tem nome em português', () => {
    for (const key of APP_CONFIG_KEYS) {
      expect(spellInfo(key).name).not.toBe(key)
    }
  })

  it('os campos saem do esquema, com o limite do número', () => {
    expect(spellFields('weekly_games.config')).toEqual([
      {
        key: 'enabled',
        label: 'Cron',
        hint: '"Rodar agora" funciona mesmo desligado',
        kind: 'boolean'
      },
      {
        key: 'monthlyBudgetUsd',
        label: 'Teto do mês (US$)',
        hint: undefined,
        kind: 'number',
        min: 0.5,
        max: 50,
        int: false
      }
    ])
  })

  it('esquema que não é objeto de campos simples fica no JSON', () => {
    expect(spellFields('rating.public_display')).toBeNull()
    expect(spellFields('ai.variant_weights')).toBeNull()
    expect(spellFields('app.maintenance')).toBeNull()
  })
})
