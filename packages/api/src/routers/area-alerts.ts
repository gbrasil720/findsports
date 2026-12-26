import { and, db, eq, isNull, sql } from '@findsports_oficial/db'
import { areaAlert } from '@findsports_oficial/db/schema/area-alert'
import { z } from 'zod'
import { fanProcedure, router } from '../index'
import { searchRadiusKmSchema } from '../lib/search-radius'

/*
 * "Avisar quando tiver" do Explorar do web (WEB-578): um aviso por pessoa.
 * Ligar e desligar são idempotentes; quem manda o e-mail é `lib/area-alerts`.
 */

const round = (n: number) => Math.round(n * 100) / 100

const columns = {
  latitude: areaAlert.latitude,
  longitude: areaAlert.longitude,
  radiusKm: areaAlert.radiusKm
}

type AreaAlert = { latitude: number; longitude: number; radiusKm: number }

export const areaAlertsRouter = router({
  /** O aviso ligado; nulo sem nenhum, ou quando o e-mail já saiu. */
  mine: fanProcedure.query(async ({ ctx }): Promise<AreaAlert | null> => {
    const [row] = await db
      .select(columns)
      .from(areaAlert)
      .where(
        and(eq(areaAlert.userId, ctx.session.user.id), isNull(areaAlert.sentAt))
      )
    return row ?? null
  }),

  /** Liga aqui; o que estava ligado em outro lugar ou raio sai. */
  turnOn: fanProcedure
    .input(
      z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        radiusKm: searchRadiusKmSchema
      })
    )
    .mutation(async ({ ctx, input }): Promise<AreaAlert | null> => {
      const values = {
        latitude: round(input.latitude),
        longitude: round(input.longitude),
        radiusKm: input.radiusKm
      }
      const [row] = await db
        .insert(areaAlert)
        .values({ userId: ctx.session.user.id, ...values })
        .onConflictDoUpdate({
          target: areaAlert.userId,
          set: { ...values, createdAt: sql`now()`, sentAt: null }
        })
        .returning(columns)
      return row ?? null
    }),

  turnOff: fanProcedure.mutation(async ({ ctx }): Promise<null> => {
    await db.delete(areaAlert).where(eq(areaAlert.userId, ctx.session.user.id))
    return null
  })
})
