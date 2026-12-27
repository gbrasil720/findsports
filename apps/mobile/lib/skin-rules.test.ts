import { expect, test } from 'bun:test'
import {
  adminCookies,
  endedLine,
  minutesLeft,
  parseBackup,
  withCookie
} from './skin-rules'

const cookie = (value: string) => ({ value, expires: null })

test('guarda só a sessão do admin, sem o cache dela', () => {
  const raw = JSON.stringify({
    '__Secure-better-auth.session_token': cookie('t'),
    '__Secure-better-auth.session_data': cookie('grande'),
    onside_impersonation_mode: cookie('s:act')
  })
  expect(JSON.parse(adminCookies(raw) ?? '')).toEqual({
    '__Secure-better-auth.session_token': cookie('t')
  })
})

test('sem sessão guardada não há o que devolver', () => {
  for (const raw of [null, '', '{}', 'null', 'lixo', '{"outro":{"value":"x"}}'])
    expect(adminCookies(raw)).toBeNull()
})

test('o modo entra sem mexer nos outros cookies', () => {
  const raw = JSON.stringify({ a: cookie('1'), m: cookie('s:look') })
  expect(JSON.parse(withCookie(raw, 'm', 's:act'))).toEqual({
    a: cookie('1'),
    m: cookie('s:act')
  })
  expect(JSON.parse(withCookie('', 'm', 'x'))).toEqual({ m: cookie('x') })
})

test('a cópia estragada ou apagada não vale', () => {
  for (const raw of [null, '', '{}', 'lixo', '{"cookies":"{}"}'])
    expect(parseBackup(raw)).toBeNull()
})

test('minutos para cima e nunca zero', () => {
  expect(minutesLeft(41 * 60_000 + 1, 0)).toBe(42)
  expect(minutesLeft(0, 5)).toBe(1)
})

test('a frase da volta só fala em 1 hora quando a hora passou', () => {
  const backup = {
    cookies: '{}',
    target: { id: '1', name: 'Carla Mendes' },
    expiresAt: 3_600_000
  }
  expect(endedLine(backup, 3_600_000)).toContain('1 hora')
  expect(endedLine(backup, 60_000)).toBe('A pele de Carla foi encerrada.')
})
