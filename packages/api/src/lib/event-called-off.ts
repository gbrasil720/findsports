import { EmailBudgetExceeded } from '@findsports_oficial/auth/email-budget'
import {
  band,
  createOnsideEmailTemplate
} from '@findsports_oficial/auth/email-layout'
import { sendEmail } from '@findsports_oficial/auth/verification-email'
import { db, type SQL, sql } from '@findsports_oficial/db'
import { BRASILIA_TIME_ZONE } from '@findsports_oficial/db/event-window'
import { utcNowSql } from '@findsports_oficial/db/event-window-sql'
import { barNotice } from '@findsports_oficial/db/schema/platform'
import { env } from '@findsports_oficial/env/server'

import { gameTitle } from './game-participants'
import { sendPushQuietly } from './push'

/*
 * O bar tirou do ar um jogo que ia passar (`pub.updateEvent({ publish:
 * false })`): quem tinha marcado "Vou assistir aqui" recebe um e-mail e um
 * push, uma vez por pessoa e jogo (`bar_notice`, `game_called_off`), e vê o
 * aviso em Minha agenda (`readMyGames().calledOff`). A presença e o código
 * ficam: se o bar puser o jogo de volta, tudo vale de novo, e quem marcar
 * depois disso também é avisado se ele sair outra vez.
 *
 * Excluir o jogo (`pub.deleteEvent`) avisa igual. A presença some junto com
 * ele, então a exclusão lê quem marcou antes de apagar (`readMarkedOnAir`).
 *
 * ponytail: e-mail que não cabe na cota do dia (`notices`, 25) não é tentado
 * de novo; a agenda da pessoa já diz. Fila própria quando um jogo tiver mais
 * de 25 marcados com frequência.
 */

const WHEN = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
})

export function createCalledOffEmail(input: {
  name: string
  barName: string
  title: string
  startsAt: Date
}) {
  const when = WHEN.format(input.startsAt)
  return {
    subject: `${input.barName} não vai mais passar ${input.title}`,
    ...createOnsideEmailTemplate({
      tag: 'AVISO',
      band: band([when], { separator: 'middot', lead: input.barName }),
      heading: 'O bar',
      headingAccent: 'tirou do ar',
      intro: `Oi, ${input.name.split(' ')[0]}. Você marcou que ia ver ${input.title} no ${input.barName}, ${when}. O bar avisou que não vai mais passar.`,
      steps: [],
      action: 'Achar outro bar',
      actionUrl: new URL(
        '/dashboard',
        env.PUBLIC_APP_URL ?? env.BETTER_AUTH_URL
      ).toString(),
      linkFallback: false,
      reason: 'Você recebeu este e-mail porque marcou presença neste bar.'
    })
  }
}

type Marked = {
  user_id: string
  email: string
  name: string
  email_verified: boolean
  bar_id: string
  bar_name: string
  title: string
  starts_at: string | Date
}
type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Quem marcou o jogo, se ele estiver na situação pedida (`when`). */
async function readMarked(executor: Executor, eventId: string, when: SQL) {
  const { rows } = await executor.execute<Marked>(sql`
    SELECT u.id AS user_id, u.email, u.name, u.email_verified,
      b.id AS bar_id, b.name AS bar_name,
      ${gameTitle({
        id: sql`e.id`,
        participantFreeText: sql`e.participant_free_text`,
        championship: sql`e.championship`
      })} AS title,
      (e.starts_at AT TIME ZONE 'UTC') AS starts_at
    FROM event e
    JOIN bar b ON b.id = e.bar_id
    JOIN attendance a ON a.event_id = e.id
    JOIN "user" u ON u.id = a.user_id
    WHERE e.id = ${eventId} AND ${when}
      AND NOT coalesce(u.banned, false)
    ORDER BY a.created_at
  `)
  return rows
}

/** Quem a exclusão deixa sem jogo: no ar e ainda por começar. */
export const readMarkedOnAir = (executor: Executor, eventId: string) =>
  readMarked(
    executor,
    eventId,
    sql`e.published_at IS NOT NULL AND e.starts_at > ${utcNowSql()}`
  )

/**
 * Avisa quem tinha marcado. Roda depois da resposta e nunca lança. `marked` é
 * quem a exclusão leu antes de apagar; sem ele, o jogo ainda existe, fora do ar.
 */
export async function notifyCalledOff(eventId: string, marked?: Marked[]) {
  try {
    const rows =
      marked ?? (await readMarked(db, eventId, sql`e.published_at IS NULL`))
    if (!rows.length) return 0
    const ref = (userId: string) => `${eventId}:${userId}`
    const claimed = await db
      .insert(barNotice)
      .values(
        rows.map((row) => ({
          barId: row.bar_id,
          kind: 'game_called_off' as const,
          ref: ref(row.user_id)
        }))
      )
      .onConflictDoNothing()
      .returning({ ref: barNotice.ref })
    const fresh = new Set(claimed.map((row) => row.ref))
    const people = rows.filter((row) => fresh.has(ref(row.user_id)))
    const first = people[0]
    if (!first) return 0

    await sendPushQuietly(
      people.map((row) => row.user_id),
      {
        title: `${first.bar_name} não vai mais passar`,
        body: `${first.title}, ${WHEN.format(new Date(first.starts_at))}.`,
        data: { url: '/agenda', type: 'called_off' }
      }
    )
    let sent = 0
    for (const [i, row] of people.entries()) {
      if (!row.email_verified) continue
      try {
        await sendEmail({
          apiKey: env.EMAIL_API_KEY,
          fromEmail: env.EMAIL_FROM,
          category: 'notices',
          to: row.email,
          ...createCalledOffEmail({
            name: row.name,
            barName: row.bar_name,
            title: row.title,
            startsAt: new Date(row.starts_at)
          })
        })
        sent++
      } catch (error) {
        if (error instanceof EmailBudgetExceeded) {
          console.warn(
            JSON.stringify({
              evt: 'called_off_budget',
              eventId,
              sent,
              waiting: people.length - i
            })
          )
          return sent
        }
        logFailure(eventId, error)
      }
    }
    return sent
  } catch (error) {
    logFailure(eventId, error)
    return 0
  }
}

function logFailure(eventId: string, error: unknown) {
  console.error(
    JSON.stringify({
      evt: 'called_off_failed',
      eventId,
      message: error instanceof Error ? error.message : String(error)
    })
  )
}
