import { describe, expect, it } from 'bun:test'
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
    expect(fillScript('Oi [NOME]', { name: ' ' })).toBe('Oi [NOME]')
  })
})
