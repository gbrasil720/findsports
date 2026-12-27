import { db, eq } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { user } from '@findsports_oficial/db/schema/auth'
import type { BetterAuthPlugin } from 'better-auth'
import {
  APIError,
  createAuthEndpoint,
  sessionMiddleware
} from 'better-auth/api'
import { z } from 'zod'

import {
  IMPERSONATION_MODES,
  type ImpersonationMode
} from './impersonation-mode'

type SkinSession = {
  user: { id: string; email: string }
  session: { impersonatedBy?: string | null }
}

/**
 * Registra no Grimório, no nome do admin, a troca "Só olhar" / "Pode agir".
 * Quem chama só libera o modo depois daqui: sem registro, sem "Pode agir".
 */
export async function recordImpersonationMode(
  { user: target, session }: SkinSession,
  mode: ImpersonationMode
) {
  const actorId = session.impersonatedBy
  if (!actorId) throw new Error('Você não está na pele de ninguém.')
  const actor = await db.query.user.findFirst({
    where: eq(user.id, actorId),
    columns: { name: true }
  })
  await recordAdminAction({
    kind: 'user.impersonation_mode',
    actorId,
    actorName: actor?.name ?? actorId,
    targetType: 'user',
    targetId: target.id,
    targetLabel: target.email,
    after: { mode }
  })
}

/**
 * A troca de modo do app, que não tem as server functions do web. O cookie do
 * modo é o app que guarda (o cliente do Expo ignora `Set-Cookie` sem o prefixo
 * do better-auth), com o valor de `impersonationModeCookieValue`.
 */
export const impersonationModeRoute = () =>
  ({
    id: 'impersonation-mode',
    endpoints: {
      setImpersonationMode: createAuthEndpoint(
        '/impersonation-mode',
        {
          method: 'POST',
          body: z.object({ mode: z.enum(IMPERSONATION_MODES) }),
          use: [sessionMiddleware]
        },
        async (ctx) => {
          const skin = ctx.context.session as SkinSession
          if (!skin.session.impersonatedBy) {
            throw new APIError('FORBIDDEN', {
              message: 'Você não está na pele de ninguém.'
            })
          }
          await recordImpersonationMode(skin, ctx.body.mode)
          return ctx.json({ mode: ctx.body.mode })
        }
      )
    }
  }) satisfies BetterAuthPlugin
