import { EmailBudgetExceeded } from '@findsports_oficial/auth/email-budget'
import {
  band,
  createOnsideEmailTemplate
} from '@findsports_oficial/auth/email-layout'
import { sendEmail } from '@findsports_oficial/auth/verification-email'
import { and, db, eq, isNull, sql } from '@findsports_oficial/db'
import { barPath } from '@findsports_oficial/db/bar-slug'
import { BRASILIA_TIME_ZONE } from '@findsports_oficial/db/event-window'
import { eventNotEndedSql } from '@findsports_oficial/db/event-window-sql'
import { areaAlert } from '@findsports_oficial/db/schema/area-alert'
import { env } from '@findsports_oficial/env/server'

import { gameTitle } from './game-participants'

/*
 * O e-mail do "Avisar quando tiver" (WEB-578): sai quando um bar da área
 * publica um jogo, uma vez, e o aviso se desliga. Vai logo depois de publicar
 * (`notifyAreaAlerts`); o que não coube na cota de e-mails do dia, ou falhou,
 * a rotina `area_alerts` do cron diário tenta de novo.
 */

/** O ponto guardado é arredondado: até ~0,8 km do de verdade. */
const ROUNDING_MARGIN_M = 800

const WHEN = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
})

export function createAreaAlertEmail(input: {
  bar: { id: string; name: string; neighborhood: string }
  title: string
  startsAt: Date
  radiusKm: number
}) {
  const { bar } = input
  return {
    subject: 'Tem bar perto de você com jogo',
    ...createOnsideEmailTemplate({
      tag: 'AVISO',
      band: band([WHEN.format(input.startsAt)], {
        separator: 'middot',
        lead: bar.name
      }),
      heading: 'Tem bar',
      headingAccent: 'com jogo',
      intro: `O ${bar.name}, em ${bar.neighborhood}, publicou ${input.title}: ${WHEN.format(input.startsAt)}.`,
      steps: [],
      action: 'Ver o bar',
      actionUrl: new URL(
        barPath(bar),
        env.PUBLIC_APP_URL ?? env.BETTER_AUTH_URL
      ).toString(),
      linkFallback: false,
      reason: `Você pediu para saber quando um bar até ${input.radiusKm} km publicasse jogo. Este aviso já foi desligado.`
    })
  }
}

const titleSql = gameTitle({
  id: sql`e.id`,
  participantFreeText: sql`e.participant_free_text`,
  championship: sql`e.championship`
})

type Match = {
  user_id: string
  email: string
  radius_km: number
  /** Texto do banco, com os microssegundos: é a chave da reserva do envio. */
  created_at: string
  bar_id: string
  bar_name: string
  neighborhood: string
  title: string
  starts_at: string | Date
}

/**
 * Manda os avisos ligados que têm jogo: o primeiro que ainda não acabou, de um
 * bar no ar da área, publicado depois de a pessoa ligar. `eventId` olha só o
 * jogo que acabou de entrar. Cota de e-mails esgotada para o laço sem erro
 * (`waiting`): os que faltam seguem ligados para a próxima passada.
 */
export async function sendAreaAlerts({
  eventId,
  now = new Date()
}: {
  eventId?: string
  now?: Date
} = {}) {
  const { rows } = await db.execute<Match>(sql`
    SELECT a.user_id, u.email, a.radius_km, a.created_at::text AS created_at,
      g.bar_id, g.bar_name, g.neighborhood, g.title, g.starts_at
    FROM area_alert a
    JOIN "user" u ON u.id = a.user_id
    JOIN LATERAL (
      SELECT b.id AS bar_id, b.name AS bar_name, b.neighborhood,
        ${titleSql} AS title, (e.starts_at AT TIME ZONE 'UTC') AS starts_at
      FROM bar b
      JOIN event e ON e.bar_id = b.id
      WHERE b.is_active
        AND ST_DWithin(
          b.geo,
          ST_SetSRID(ST_MakePoint(a.longitude, a.latitude), 4326)::geography,
          a.radius_km * 1000 + ${ROUNDING_MARGIN_M}
        )
        AND (e.published_at AT TIME ZONE 'UTC') > a.created_at
        AND ${eventNotEndedSql('e', now)}
        ${eventId ? sql`AND e.id = ${eventId}` : sql``}
      ORDER BY e.starts_at, e.id
      LIMIT 1
    ) g ON true
    WHERE a.sent_at IS NULL
      AND u.email_verified
      AND NOT coalesce(u.banned, false)
    ORDER BY a.created_at
  `)

  let sent = 0
  let failed = 0
  for (const [i, row] of rows.entries()) {
    const mine = and(
      eq(areaAlert.userId, row.user_id),
      sql`${areaAlert.createdAt} = ${row.created_at}::timestamptz`
    )
    // Reserva antes de mandar: dois jogos publicados juntos dão um e-mail só.
    const [claimed] = await db
      .update(areaAlert)
      .set({ sentAt: now })
      .where(and(mine, isNull(areaAlert.sentAt)))
      .returning({ userId: areaAlert.userId })
    if (!claimed) continue
    try {
      await sendEmail({
        apiKey: env.EMAIL_API_KEY,
        fromEmail: env.EMAIL_FROM,
        category: 'notices',
        to: row.email,
        ...createAreaAlertEmail({
          bar: {
            id: row.bar_id,
            name: row.bar_name,
            neighborhood: row.neighborhood
          },
          title: row.title,
          startsAt: new Date(row.starts_at),
          radiusKm: row.radius_km
        })
      })
    } catch (error) {
      await db.update(areaAlert).set({ sentAt: null }).where(mine)
      if (error instanceof EmailBudgetExceeded)
        return { sent, failed, waiting: rows.length - i }
      failed++
      console.error(
        JSON.stringify({
          evt: 'area_alert_failed',
          userId: row.user_id,
          message: error instanceof Error ? error.message : String(error)
        })
      )
      continue
    }
    sent++
    // Já serviu: o ponto da pessoa não fica guardado (política, seção 4.4).
    await db.delete(areaAlert).where(mine)
  }
  return { sent, failed, waiting: 0 }
}

/** Jogo publicado: os avisos da área, em segundo plano. Nunca lança. */
export async function notifyAreaAlerts(eventId: string) {
  try {
    await sendAreaAlerts({ eventId })
  } catch (error) {
    console.error(
      JSON.stringify({
        evt: 'area_alerts_failed',
        eventId,
        message: error instanceof Error ? error.message : String(error)
      })
    )
  }
}

/** A rotina do cron: o que ficou para trás. A falha sobe para o `job_run`. */
export async function retryAreaAlerts() {
  const result = await sendAreaAlerts()
  if (result.failed)
    throw new Error(
      `${result.failed} avisos de área não saíram (enviados: ${result.sent}).`
    )
  return result
}
