import { describe, expect, it } from 'bun:test'
import {
  CRM_CONFIG,
  CRM_CONFIG_KEYS,
  newIcsToken,
  pruneScripts,
  validateCrmConfig
} from './config'

describe('configuração do Comercial', () => {
  it('todo padrão passa no próprio esquema', () => {
    for (const key of CRM_CONFIG_KEYS) {
      const { schema, padrao } = CRM_CONFIG[key]
      expect(schema.safeParse(padrao).success).toBe(true)
    }
  })

  it('todo tipo de tarefa padrão tem script', () => {
    for (const type of CRM_CONFIG['crm.task_types'].padrao) {
      expect(CRM_CONFIG['crm.scripts'].padrao[type]).toBeString()
    }
  })

  it('recusa lista vazia e meta negativa', () => {
    expect(validateCrmConfig('crm.task_types', []).ok).toBe(false)
    const goals = { ...CRM_CONFIG['crm.goals'].padrao, weeklyCalls: -1 }
    expect(validateCrmConfig('crm.goals', goals).ok).toBe(false)
  })

  it('tipo removido leva o script; nada removido, nada a gravar', () => {
    const scripts = { 'Cold Call': 'a', 'Follow-up': 'b' }
    expect(pruneScripts(scripts, ['Cold Call', 'Visita'])).toEqual({
      'Cold Call': 'a'
    })
    expect(pruneScripts(scripts, ['Cold Call', 'Follow-up', 'Visita'])).toBe(
      null
    )
  })

  it('token novo é válido e não se repete', () => {
    const a = newIcsToken()
    expect(validateCrmConfig('crm.ics_token', a).ok).toBe(true)
    expect(newIcsToken()).not.toBe(a)
  })
})
