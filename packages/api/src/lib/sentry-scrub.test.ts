import { describe, expect, it } from 'bun:test'

import { limparEventoSentry, limparTexto } from './sentry-scrub'

describe('texto que vai ao Sentry', () => {
  it('tira os parâmetros do SQL do erro do Drizzle', () => {
    expect(
      limparTexto(
        'Failed query: insert into "user" values ($1)\nparams: Ana,ana@x.com\n11 99999'
      )
    ).toBe('Failed query: insert into "user" values ($1)\nparams: [apagado]')
  })

  it('tira query, token do reset e e-mail', () => {
    expect(
      limparTexto('GET https://www.onside.sh/api/trpc/a?input={"lat":-23.5} x')
    ).toBe('GET https://www.onside.sh/api/trpc/a x')
    expect(limparTexto('/api/auth/reset-password/abc123?callbackURL=x')).toBe(
      '/api/auth/reset-password/[token]'
    )
    expect(limparTexto('Key (email)=(ana.b+qa@x.com.br) exists')).toBe(
      'Key (email)=([e-mail]) exists'
    )
  })

  it('não mexe em frase comum', () => {
    const frase = 'Já foi? Faltou o canal, 1/2 #3'
    expect(limparTexto(frase)).toBe(frase)
  })
})

describe('evento do Sentry', () => {
  it('agrupa a linha de log pelo nome, com o resto em extra', () => {
    expect(
      limparEventoSentry({
        message: JSON.stringify({
          event: 'pix_webhook_rejected',
          reason: 'assinatura',
          para: 'ana@x.com'
        }),
        exception: {
          values: [{ value: '{…}', mechanism: { synthetic: true } }]
        }
      })
    ).toEqual({
      message: 'pix_webhook_rejected',
      fingerprint: ['pix_webhook_rejected'],
      extra: {
        event: 'pix_webhook_rejected',
        reason: 'assinatura',
        para: '[e-mail]'
      },
      exception: {
        values: [
          { value: 'pix_webhook_rejected', mechanism: { synthetic: true } }
        ]
      }
    } as never)
  })

  it('tira os ids de pessoa e deixa o resto do diagnóstico', () => {
    const evento = limparEventoSentry({
      message: JSON.stringify({
        evt: 'area_alert_failed',
        userId: 'u1',
        user_id: 'u1',
        targetId: 'u2',
        customerId: 'cus_123',
        barId: 'b1',
        message: "No such customer: 'cus_123' em users/u1/avatar"
      })
    }) as { extra?: unknown } | null
    expect(evento?.extra).toEqual({
      evt: 'area_alert_failed',
      barId: 'b1',
      message: "No such customer: '[cliente]' em users/[id]/avatar"
    })
  })

  it('descarta a linha do tRPC e a recusa do better-auth', () => {
    expect(limparEventoSentry({ message: '{"evt":"trpc"}' })).toBeNull()
    expect(
      limparEventoSentry({ message: 'ERROR [Better Auth]: Invalid password' })
    ).toBeNull()
    expect(
      limparEventoSentry({
        message: '[Better Auth]',
        exception: { values: [{ value: 'x' }] }
      })
    ).not.toBeNull()
  })

  it('não leva cookie, IP, usuário nem a query da requisição', () => {
    const evento = limparEventoSentry({
      user: { ip_address: '1.1.1.1' },
      request: {
        url: 'https://www.onside.sh/login?code=1',
        method: 'GET',
        query_string: 'code=1',
        cookies: { s: '1' },
        headers: { cookie: 's=1', 'User-Agent': 'Safari' }
      },
      breadcrumbs: [{ data: { url: '/api/trpc/a?input=1', status_code: 200 } }]
    })
    expect(evento).toEqual({
      request: {
        url: 'https://www.onside.sh/login',
        method: 'GET',
        headers: { 'User-Agent': 'Safari' }
      },
      breadcrumbs: [{ data: { url: '/api/trpc/a', status_code: 200 } }]
    } as never)
  })
})
