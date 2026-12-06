import { describe, expect, it } from 'bun:test'
import { CRM_CONFIG } from './config'
import { duplicateKeys, fillScript, normalizeText, phoneDigits } from './text'

describe('normalizeText', () => {
  it('tira acento, caixa e espaço sobrando', () => {
    expect(normalizeText('  Bar do  JOÃO Açaí ')).toBe('bar do joao acai')
    expect(normalizeText(null)).toBe('')
  })
})

describe('phoneDigits', () => {
  it('fica com os dígitos e tira o +55', () => {
    expect(phoneDigits('(11) 98765-4321')).toBe('11987654321')
    expect(phoneDigits('+55 11 98765-4321')).toBe('11987654321')
    expect(phoneDigits('5511987654321')).toBe('11987654321')
    expect(phoneDigits('55 3333-4444')).toBe('5533334444')
    expect(phoneDigits('sem número')).toBeNull()
    expect(phoneDigits(undefined)).toBeNull()
  })
})

describe('duplicateKeys', () => {
  it('telefone, e-mail e empresa + contato', () => {
    expect(
      duplicateKeys({
        companyName: 'Bar do Zé',
        contactName: 'José',
        email: ' Ze@Bar.com ',
        phone: '+55 (11) 91234-5678'
      })
    ).toEqual(['phone:11912345678', 'email:ze@bar.com', 'name:bar do ze|jose'])
  })

  it('o mesmo lead escrito diferente bate', () => {
    const a = duplicateKeys({ companyName: 'BAR DO ZÉ', contactName: 'josé' })
    const b = duplicateKeys({ companyName: 'Bar do Ze', contactName: 'Jose ' })
    expect(a).toEqual(b)
  })

  it('sem telefone, e-mail nem contato, nenhuma chave', () => {
    expect(duplicateKeys({ companyName: 'X', contactName: '' })).toEqual([])
    expect(duplicateKeys({ companyName: 'X', contactName: null })).toEqual([])
    expect(duplicateKeys({ companyName: 'X', phone: '11 3333-4444' })).toEqual(
      ['phone:1133334444']
    )
  })
})

describe('fillScript', () => {
  it('preenche as quatro variáveis', () => {
    expect(
      fillScript(
        'Oi [NOME], da [EMPRESA]? Aqui é [SEU NOME], da [SUA EMPRESA]. [NOME]!',
        {
          name: 'Ana',
          company: 'Bar da Ana',
          myName: 'Gui'
        }
      )
    ).toBe('Oi Ana, da Bar da Ana? Aqui é Gui, da Onside. Ana!')
  })

  it('sem valor, a variável fica', () => {
    expect(fillScript('Oi, [EMPRESA]', { company: ' ' })).toBe('Oi, [EMPRESA]')
  })

  it('sem contato, [NOME] some com a vírgula, sem espaço duplo', () => {
    expect(fillScript('Oi, [NOME], tudo bem?', { name: null })).toBe(
      'Oi, tudo bem?'
    )
    expect(fillScript('Oi, [NOME]! É a Onside.', {})).toBe('Oi! É a Onside.')
    expect(fillScript('Oi [NOME], da [EMPRESA]?', { company: 'Bar' })).toBe(
      'Oi, da Bar?'
    )
  })

  it('os scripts padrão sem contato não ficam estranhos', () => {
    for (const text of Object.values(CRM_CONFIG['crm.scripts'].padrao)) {
      const out = fillScript(text, { company: 'Bar do Zé', myName: 'Gui' })
      expect(out).not.toContain('[')
      expect(out).not.toMatch(/ {2}|, ,|,!| ,/)
    }
  })
})
