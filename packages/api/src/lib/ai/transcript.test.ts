import { describe, expect, test } from 'bun:test'

import { isTestAccount } from './transcript'

describe('isTestAccount', () => {
  test('admin, +qa, .test e onside.local gravam', () => {
    expect(isTestAccount({ email: 'x@y.com', role: 'admin' }, [])).toBe(true)
    expect(isTestAccount({ email: 'ana+qa1@gmail.com' }, [])).toBe(true)
    expect(isTestAccount({ email: 'zerada@onside.test' }, [])).toBe(true)
    expect(isTestAccount({ email: 'ze@onside.local' }, [])).toBe(true)
  })

  test('e-mail da lista grava, sem diferença de maiúscula', () => {
    expect(
      isTestAccount({ email: 'Testador@Mail.com' }, ['testador@mail.com'])
    ).toBe(true)
  })

  test('torcedor comum não grava', () => {
    expect(isTestAccount({ email: 'ana@gmail.com', role: 'fan' }, [])).toBe(
      false
    )
    expect(isTestAccount({ email: 'qa@gmail.com' }, [])).toBe(false)
    expect(isTestAccount({ email: 'ana@site.testes.com' }, [])).toBe(false)
  })
})
