import { describe, expect, test } from 'bun:test'
import { TRPCError } from '@trpc/server'

import type { Context } from '../context'
import { appRouter } from './index'
import { pubRouter } from './pub'
import { recommendationsRouter } from './recommendations'

function context(role: 'fan' | 'pub' | 'admin'): Context {
  return {
    auth: null,
    clientIp: '127.0.0.1',
    session: {
      session: { id: 'session', userId: 'user', token: 'token' },
      user: {
        id: 'user',
        emailVerified: true,
        role
      }
    }
  } as unknown as Context
}

function all(
  name: string,
  procedures: Record<string, unknown>
): [string, string][] {
  return Object.keys(procedures).map((procedure) => [name, procedure])
}

// A recusa vem do `pubProcedure`/`fanProcedure`, antes do input e do banco.
// Os routers listados com `all` entram sozinhos — um procedimento novo ali que
// não use o procedimento de papel quebra aqui.

// WEB-137
const pubOnly: [string, string][] = [
  ...all('pub', pubRouter._def.procedures),
  ['commercialAnalytics', 'getMyAnalyticsOverview'],
  ['commercialAnalytics', 'getMyEventAnalytics'],
  ['commercialAnalytics', 'getMyEntitlements'],
  ['onboarding', 'completePub'],
  ['recommendations', 'getMyBarQualityStatus'],
  ['reservationValidation', 'lookup']
]

// `pubs.isFavorited` e `ratings.getPending` devolviam vazio para quem não é
// torcedor, e `ratings.remove` não olhava papel. Nenhuma tela depende disso: o
// perfil do bar só pergunta `isFavorited` quando `canFavoriteBars`, e o card de
// avaliação do /dashboard, que também chama `remove`, só existe para torcedor.
// Resposta vazia para bar ou admin escondia um cliente chamando o que não devia.
const fanOnly: [string, string][] = [
  ...all('recommendations', recommendationsRouter._def.procedures).filter(
    ([, procedure]) => procedure !== 'getMyBarQualityStatus'
  ),
  ['pubs', 'favorite'],
  ['pubs', 'isFavorited'],
  ['pubs', 'unfavorite'],
  ['pubs', 'getFavorites'],
  ['pubs', 'getMyPreferences'],
  ['pubs', 'updateMyPreferences'],
  ['pubs', 'getMyTeams'],
  ['pubs', 'updateMyTeams'],
  ['ratings', 'getPending'],
  ['ratings', 'submit'],
  ['ratings', 'remove'],
  ['attendance', 'removeReport'],
  ['onboarding', 'completeFan']
]

const guards = [
  ['pubProcedure', pubOnly, ['fan', 'admin']],
  // Admin usa o que é do torcedor (`actsAsFan`).
  ['fanProcedure', fanOnly, ['pub']]
] as const

for (const [guard, procedures, roles] of guards) {
  describe(guard, () => {
    for (const role of roles) {
      test.each(
        procedures
      )(`${role} recebe FORBIDDEN em %s.%s`, async (router, procedure) => {
        // biome-ignore lint/suspicious/noExplicitAny: caminho dinâmico
        const caller = appRouter.createCaller(context(role)) as any
        const error = await caller[router]
          [procedure]({})
          .catch((e: unknown) => e)
        expect(error).toBeInstanceOf(TRPCError)
        expect((error as TRPCError).code).toBe('FORBIDDEN')
      })
    }
  })
}

test('admin recebe FORBIDDEN em friends.joinByInvite: amizade é só de torcedor', async () => {
  const error = await appRouter
    .createCaller(context('admin'))
    .friends.joinByInvite({ code: 'GB-4821' })
    .catch((e: unknown) => e)
  expect((error as TRPCError).code).toBe('FORBIDDEN')
})
