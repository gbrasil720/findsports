import { describe, expect, test } from 'bun:test'

import {
  encodeSignupOrigin,
  originFromUrl,
  readSignupOrigin,
  SIGNUP_ORIGIN_COOKIE
} from './signup-origin'

const cookie = (value: string) => `a=1; ${SIGNUP_ORIGIN_COOKIE}=${value}; b=2`

describe('signup origin', () => {
  test('lê o UTM do link e volta igual pelo cookie', () => {
    const origin = originFromUrl(
      new URL(
        'https://www.onside.sh/dashboard?dia=2026-12-06&utm_source=instagram&utm_medium=paid&utm_campaign=Final Copa'
      )
    )
    expect(origin).toEqual({
      source: 'instagram',
      medium: 'paid',
      campaign: 'final-copa',
      landingPath: '/dashboard'
    })
    expect(
      readSignupOrigin(cookie(encodeSignupOrigin(origin as never)))
    ).toEqual(origin)
  })

  test('`|` no caminho não quebra as partes', () => {
    const origin = originFromUrl(
      new URL('https://www.onside.sh/a|b?utm_source=instagram&utm_campaign=x')
    )
    expect(
      readSignupOrigin(cookie(encodeSignupOrigin(origin as never)))
    ).toEqual(origin)
  })

  test('link sem UTM não vira origem', () => {
    expect(originFromUrl(new URL('https://www.onside.sh/?dia=1'))).toBeNull()
  })

  test('cookie adulterado não passa nada estranho', () => {
    expect(readSignupOrigin(cookie('%E0%A4%A'))).toBeNull()
    expect(readSignupOrigin(cookie('|||'))).toBeNull()
    expect(readSignupOrigin(cookie('a|b'))).toBeNull()
    expect(
      readSignupOrigin(
        cookie(
          ["x'; drop table", 'a', '<b>', 'https://evil']
            .map(encodeURIComponent)
            .join('|')
        )
      )
    ).toEqual({
      source: 'x-drop-table',
      medium: 'a',
      campaign: '-b-',
      landingPath: '/'
    })
    expect(readSignupOrigin(null)).toBeNull()
  })
})
