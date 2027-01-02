import { runInBackground } from '@findsports_oficial/auth/background'
import { and, db, eq, or, sql } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { friendCall } from '@findsports_oficial/db/schema/social'
import { TRPCError } from '@trpc/server'
import { attendableGame, closedListError } from './attendance'
import { readFriendship } from './friends'
import { participantNames } from './game-participants'
import { pushFriendCall } from './push'
import { utcIso } from './utc-timestamp'

/*
 * Chamado de amigo ("Chamar Marina", Rodada 24). Quem cria é `ai.confirm`
 * (a IA propõe, o torcedor confirma); quem responde é `friends.respondCall`;
 * o card mora em Avisos (`friends.notices`) e vai por push (WEB-416, WEB-429).
 */

export type FriendCallResult =
  | { ok: true; callId: string; friendName: string }
  | { ok: false; reason: 'not_friends' | 'duplicate' | 'past_game' }

/**
 * Chama um amigo aceito para um jogo num bar. Um chamado por (de, para,
 * jogo): repetir devolve `duplicate` e não cria outro. A precondição é a de
 * marcar presença (`attendableGame`): jogo começado recusa, porque o "Vou
 * também" não teria como marcar; bar fora do ar conta como jogo inexistente.
 */
export async function createFriendCall(input: {
  fromUserId: string
  toUserId: string
  eventId: string
  barId: string
}): Promise<FriendCallResult> {
  const { fromUserId, toUserId, eventId, barId } = input
  const relation = await readFriendship(fromUserId, toUserId)
  if (!relation?.acceptedAt || fromUserId === toUserId)
    return { ok: false, reason: 'not_friends' }
  const found = await attendableGame(eventId)
  if (found.ok ? found.game.barId !== barId : found.reason === 'not_found')
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Não está mais na agenda.'
    })
  if (!found.ok) return { ok: false, reason: 'past_game' }
  // Lista desligada (WEB-437): o "Vou também" não teria como marcar.
  if (!found.game.attendanceEnabled) throw closedListError()
  const [created] = await db
    .insert(friendCall)
    .values({ fromUserId, toUserId, eventId, barId })
    .onConflictDoNothing()
    .returning({ id: friendCall.id })
  if (!created) return { ok: false, reason: 'duplicate' }
  // A notificação da 24g sai depois da resposta (WEB-429).
  runInBackground(pushFriendCall(created.id))
  const [friend] = await db
    .select({ name: user.name })
    .from(user)
    .where(eq(user.id, toUserId))
  return { ok: true, callId: created.id, friendName: friend?.name ?? '' }
}

/**
 * Apaga os chamados da dupla nas duas direções: amizade desfeita (ou pedido
 * recusado) não deixa chamado para responder nem "vai também" para ver.
 */
export async function deleteCallsBetween(a: string, b: string) {
  await db
    .delete(friendCall)
    .where(
      or(
        and(eq(friendCall.fromUserId, a), eq(friendCall.toUserId, b)),
        and(eq(friendCall.fromUserId, b), eq(friendCall.toUserId, a))
      )
    )
}

/** Um chamado como Avisos mostra: a outra pessoa, o jogo e o bar. */
export type CallNotice = {
  id: string
  status: 'pending' | 'going' | 'not_now'
  at: string
  person: { id: string; name: string; image: string | null }
  eventId: string
  barId: string
  barName: string
  startsAt: string
  championship: string
  participants: string[]
  participantFreeText: string | null
  sportSlug: string | null
}

type Row = {
  id: string
  status: CallNotice['status']
  at: string
  person_id: string
  person_name: string
  person_image: string | null
  event_id: string
  bar_id: string
  bar_name: string
  starts_at: string
  championship: string
  participants: string[]
  participant_free_text: string | null
  sport_slug: string | null
}

/**
 * Os chamados de Avisos, dos últimos `days` dias. `received`: os que a
 * pessoa recebeu, com o estado; pendente some quando o jogo começa (não dá
 * mais para marcar presença). `accepted`: os que ela fez e o amigo respondeu
 * "Vou também". "Agora não" não chega a quem chamou (design).
 */
export async function readCallNotices(me: string, days: number) {
  const since = new Date(Date.now() - days * 86_400_000)
  // "Vou também" só vale com a presença de pé: desmarcada, o chamado sai dos
  // dois lados (quem chamou não vê "vai também"; quem foi chamado não vê
  // "Você vai").
  const standing = sql`EXISTS (
    SELECT 1 FROM attendance a
    WHERE a.user_id = c.to_user_id AND a.event_id = c.event_id
  )`
  const read = (received: boolean) =>
    db.execute<Row>(sql`
      SELECT c.id, c.status,
        ${received ? sql`c.created_at` : sql`c.responded_at`} AS at,
        u.id AS person_id, u.name AS person_name, u.image AS person_image,
        e.id AS event_id, e.starts_at, e.championship,
        e.participant_free_text,
        ${participantNames(sql`e.id`)} AS participants,
        b.id AS bar_id, b.name AS bar_name,
        (SELECT s.slug FROM sport s WHERE s.id = e.sport_id) AS sport_slug
      FROM friend_call c
      JOIN "user" u ON u.id = ${received ? sql`c.from_user_id` : sql`c.to_user_id`}
        AND u.banned IS NOT TRUE
      -- Jogo que o bar tirou do ar não tem convite para aceitar.
      JOIN event e ON e.id = c.event_id AND e.published_at IS NOT NULL
      JOIN bar b ON b.id = c.bar_id AND b.is_active
      WHERE ${
        received
          ? sql`c.to_user_id = ${me} AND c.created_at >= ${since}
              AND CASE c.status
                WHEN 'pending' THEN e.starts_at > now() AT TIME ZONE 'UTC'
                WHEN 'going' THEN ${standing}
                ELSE true END`
          : sql`c.from_user_id = ${me} AND c.status = 'going'
              AND c.responded_at >= ${since} AND ${standing}`
      }
      ORDER BY at DESC
    `)
  const shape = (row: Row): CallNotice => ({
    id: row.id,
    status: row.status,
    at: utcIso(row.at),
    person: {
      id: row.person_id,
      name: row.person_name,
      image: row.person_image
    },
    eventId: row.event_id,
    barId: row.bar_id,
    barName: row.bar_name,
    startsAt: utcIso(row.starts_at),
    championship: row.championship,
    participants: row.participants,
    participantFreeText: row.participant_free_text,
    sportSlug: row.sport_slug
  })
  const [received, accepted] = await Promise.all([read(true), read(false)])
  return {
    calls: received.rows.map(shape),
    callsAccepted: accepted.rows.map(shape)
  }
}

/** Um chamado que a pessoa fez para um jogo, como o ingresso mostra. */
export type SentCall = {
  name: string
  status: 'pending' | 'going' | 'not_now'
  /** O esporte do jogo: "corrida", "luta" no lugar de "jogo". */
  sportSlug: string | null
}

/**
 * Os chamados que `me` fez para o jogo (rodada 3, ingresso): "Marina e
 * Rafael foram chamados", e "Marina vai também" quando ela aceita com a
 * presença de pé. "Agora não" não chega a quem chamou: volta como pendente.
 */
export async function readSentCalls(
  me: string,
  eventId: string
): Promise<SentCall[]> {
  const rows = await db.execute<{
    name: string
    status: SentCall['status']
    sport_slug: string | null
  }>(
    sql`
      SELECT u.name,
        (SELECT s.slug FROM event e JOIN sport s ON s.id = e.sport_id
          WHERE e.id = c.event_id) AS sport_slug,
        CASE WHEN c.status = 'going' AND EXISTS (
          SELECT 1 FROM attendance a
          WHERE a.user_id = c.to_user_id AND a.event_id = c.event_id
        ) THEN 'going' ELSE 'pending' END AS status
      FROM friend_call c
      JOIN "user" u ON u.id = c.to_user_id AND u.banned IS NOT TRUE
      WHERE c.from_user_id = ${me} AND c.event_id = ${eventId}
      ORDER BY c.created_at
    `
  )
  return rows.rows.map((row) => ({
    name: row.name,
    status: row.status,
    sportSlug: row.sport_slug
  }))
}
