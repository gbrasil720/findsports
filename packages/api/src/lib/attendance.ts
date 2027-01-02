import { runInBackground } from '@findsports_oficial/auth/background'
import {
  and,
  db,
  eq,
  inArray,
  isNotNull,
  isNull,
  type SQL,
  sql
} from '@findsports_oficial/db'
import {
  getEventEnd,
  getValidationWindow,
  VALIDATION_WINDOW_MARGIN_HOURS
} from '@findsports_oficial/db/event-window'
import {
  eventEndedSql,
  eventEndSql,
  utcNowSql
} from '@findsports_oficial/db/event-window-sql'
import {
  attendance,
  attendanceReport
} from '@findsports_oficial/db/schema/attendance'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  event,
  subscription
} from '@findsports_oficial/db/schema/platform'
import {
  ACTIVE_RESERVATION_STATUSES,
  reservation,
  reservationCode,
  reservationCodeUse
} from '@findsports_oficial/db/schema/reservation'
import { TRPCError } from '@trpc/server'
import { actsAsFan } from './acts-as-fan'
import { ATTENDANCE_DISPLAY_FLOOR } from './attendance-floor'
import {
  issueTicket,
  readTicket,
  retireTicket,
  type Tx
} from './attendance-ticket'
import { gameFillingDue, notifyGameFilling } from './bar-notices'
import { issuesCounterCode } from './current-plan'
import { gameTitle, participantNames } from './game-participants'
import { effectiveHouseOffer } from './house-offer'
import { getLateEntryWindow, LATE_ENTRY_HOURS } from './reservation-validation'
import { visit } from './visits'

/**
 * Presença confirmada (WEB-127, ADR 0003). Os números daqui só saem do
 * servidor já resolvidos: o torcedor recebe a contagem a partir do piso; o
 * bar Elite recebe a contagem (Hoje e Plano e cobrança), os outros planos só o
 * sinal relativo.
 */

const eventEnd = eventEndSql()

export { ATTENDANCE_DISPLAY_FLOOR }

/**
 * Histórico suficiente para o sinal (WEB-122): jogos encerrados do bar com
 * pelo menos uma presença. Valor provisório da ADR.
 */
export const INTEREST_MIN_HISTORY = 5

/**
 * O jogo onde "Vou assistir aqui" ainda cabe: existe, o bar está no ar e não
 * começou (jogo começado vira histórico do sinal de interesse do bar e não
 * muda). É a precondição de marcar, desmarcar e chamar um amigo para o jogo.
 */
export async function attendableGame(
  eventId: string,
  now = new Date(),
  tx: Tx | typeof db = db
) {
  const game = await tx.query.event.findFirst({
    // Rascunho (WEB-436) é como jogo que não existe para o torcedor.
    where: and(eq(event.id, eventId), isNotNull(event.publishedAt)),
    columns: {
      startsAt: true,
      barId: true,
      attendanceEnabled: true,
      houseOffer: true,
      noHouseOffer: true
    },
    with: {
      bar: {
        columns: { isActive: true, houseOffer: true, confirmsCodesLater: true },
        with: {
          subscription: {
            columns: { plan: true, status: true, currentPeriodEnd: true }
          }
        }
      }
    }
  })
  if (!game?.bar.isActive) return { ok: false as const, reason: 'not_found' }
  if (game.startsAt <= now) return { ok: false as const, reason: 'started' }
  return { ok: true as const, game }
}

/** O bar desligou a lista de quem vai deste jogo (WEB-437). */
export const closedListError = () =>
  new TRPCError({
    code: 'PRECONDITION_FAILED',
    message: 'O bar não abriu a lista de quem vai desta vez.'
  })

/**
 * Marca ou desmarca "Vou assistir aqui" (WEB-127) de `userId`, que quem chama
 * já autorizou. Vale para bar de qualquer plano (ADR 0003, "Recorte de
 * plano"); no bar Elite, marcar também emite o código do balcão, que dá a
 * oferta da casa (`attendance-ticket.ts`), e desmarcar o aposenta. Repetir a
 * mesma marcação devolve o mesmo estado.
 *
 * Com `tx`, roda dentro da transação de quem chama (o "Vou também" grava o
 * chamado e a presença juntos); recusa lança `TRPCError` e desfaz tudo.
 */
export async function setAttendance(
  input: { userId: string; eventId: string; attending: boolean; now?: Date },
  tx?: Tx
): Promise<{
  attending: boolean
  barId: string
  /** O código do balcão, só em bar Elite e ao marcar. */
  code: string | null
  offer: string | null
  confirmsCodesLater: boolean
}> {
  if (!tx) return db.transaction((own) => setAttendance(input, own))
  const { userId, eventId, attending, now = new Date() } = input
  const found = await attendableGame(eventId, now, tx)
  if (!found.ok) {
    throw found.reason === 'not_found'
      ? new TRPCError({
          code: 'NOT_FOUND',
          message: 'Não está mais na agenda.'
        })
      : new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Já começou: não dá mais para marcar.'
        })
  }
  const { game } = found
  // Lista desligada neste jogo (WEB-437): quem já marcou fica e pode
  // desmarcar; marcação nova é recusada, como a de jogo começado.
  if (attending && !game.attendanceEnabled) {
    const already = await tx.query.attendance.findFirst({
      where: and(
        eq(attendance.userId, userId),
        eq(attendance.eventId, eventId)
      ),
      columns: { userId: true }
    })
    if (!already) throw closedListError()
  }
  let ticket: { code: string; offer: string | null } | null = null
  if (attending) {
    await tx
      .insert(attendance)
      .values({ userId, eventId })
      .onConflictDoUpdate({
        target: [attendance.userId, attendance.eventId],
        set: { source: 'manual' }
      })
    if (issuesCounterCode(game.bar.subscription ?? null, now)) {
      // A oferta deste jogo (WEB-422): a dele, a do bar ou nenhuma.
      await issueTicket(
        tx,
        userId,
        eventId,
        effectiveHouseOffer(game.bar.houseOffer, game)
      )
      ticket = await readTicket(tx, userId, eventId)
    }
    // "Jogo lotando" (WEB-441): a conta é feita aqui, que já vê esta
    // marcação; o e-mail sai depois da resposta e grava que saiu.
    if (await gameFillingDue(eventId, tx)) {
      runInBackground(notifyGameFilling(eventId))
    }
  } else {
    // O ingresso sai antes da presença: código validado recusa tudo.
    await retireTicket(tx, userId, eventId)
    await tx
      .delete(attendance)
      .where(
        and(eq(attendance.userId, userId), eq(attendance.eventId, eventId))
      )
  }
  return {
    attending,
    barId: game.barId,
    code: ticket?.code ?? null,
    offer: ticket?.offer ?? null,
    // O diálogo do código fala com o garçom (WEB-412).
    confirmsCodesLater: ticket ? game.bar.confirmsCodesLater : false
  }
}

/** Um amigo que marcou "Vou assistir aqui" (WEB-404). */
export type GoingFriend = { id: string; name: string; image: string | null }

/** Quem vai a um jogo, como o torcedor pode ver. */
export type Going = {
  /** `null` abaixo do piso (`ATTENDANCE_DISPLAY_FLOOR`). */
  count: number | null
  /** A inicial dos três que marcaram por último; vazio abaixo do piso. */
  initials: string[]
  /** Os amigos de quem vê que deixam amigos verem, do último ao primeiro. */
  friends: GoingFriend[]
}

/**
 * Quem vai a cada jogo, para o card do Explorar, o ingresso da página do bar
 * e a folha "Vou assistir aqui" (design 2g e 3d: "34 pessoas vão, entre elas
 * Marina e Rafael"). Vale também para jogo já começado: o botão não cabe
 * mais, a contagem sim.
 *
 * - Contagem e iniciais só a partir do piso. Só a primeira letra: mostra que
 *   é gente de verdade sem identificar ninguém.
 * - Com `viewerId`, os nomes dos amigos dele que vão (`readFriendsGoing`),
 *   mesmo abaixo do piso: nome não é número de jogo vazio.
 * - O mapa só tem o jogo que tem algo a mostrar: contagem ou amigo.
 */
export async function readGoing(
  eventIds: string[],
  viewerId?: string
): Promise<Map<string, Going>> {
  if (!eventIds.length) return new Map()
  const [rows, friends] = await Promise.all([
    db
      .select({
        eventId: attendance.eventId,
        count: sql<number>`count(*)::int`,
        initials: sql<
          (string | null)[]
        >`(array_agg(upper(left(trim(${user.name}), 1)) order by ${attendance.createdAt} desc))[1:3]`
      })
      .from(attendance)
      .innerJoin(user, eq(user.id, attendance.userId))
      .where(inArray(attendance.eventId, eventIds))
      .groupBy(attendance.eventId),
    viewerId ? readFriendsGoing(viewerId, eventIds) : new Map()
  ])
  const going = new Map<string, Going>()
  for (const row of rows) {
    const shown = row.count >= ATTENDANCE_DISPLAY_FLOOR
    const mine = friends.get(row.eventId) ?? []
    if (!shown && !mine.length) continue
    going.set(row.eventId, {
      count: shown ? row.count : null,
      initials: shown
        ? row.initials.filter((letter): letter is string => Boolean(letter))
        : [],
      friends: mine
    })
  }
  return going
}

/**
 * Os amigos de `viewerId` que marcaram presença em cada jogo (WEB-404). Só
 * entra quem é amigo aceito e deixa amigos verem a atividade (11i: "todos"
 * ou "amigos"); "ninguém" nunca aparece, e quem não é amigo nunca é nomeado,
 * nem com "todos". Ordem: quem marcou por último primeiro.
 */
export async function readFriendsGoing(
  viewerId: string,
  eventIds: string[]
): Promise<Map<string, GoingFriend[]>> {
  const going = new Map<string, GoingFriend[]>()
  if (!eventIds.length) return going
  const rows = await db
    .select({
      eventId: attendance.eventId,
      id: user.id,
      name: user.name,
      image: user.image
    })
    .from(attendance)
    .innerJoin(user, eq(user.id, attendance.userId))
    .where(
      and(
        inArray(attendance.eventId, eventIds),
        inArray(user.activityVisibility, ['everyone', 'friends']),
        sql`${user.banned} IS NOT TRUE`,
        sql`EXISTS (
          SELECT 1 FROM friendship f
          WHERE f.accepted_at IS NOT NULL
            AND ((f.requester_id = ${viewerId} AND f.addressee_id = ${user.id})
              OR (f.addressee_id = ${viewerId} AND f.requester_id = ${user.id}))
        )`
      )
    )
    .orderBy(sql`${attendance.createdAt} desc`)
  for (const { eventId, ...friend } of rows)
    going.set(eventId, [...(going.get(eventId) ?? []), friend])
  return going
}

export type FanAttendance = {
  attending: boolean
  /** `null` abaixo do piso. */
  count: number | null
  /** O código do balcão, só em bar Elite (`attendance-ticket.ts`). */
  code: string | null
  /** O bar já validou o código: a oferta saiu e não dá mais para desmarcar. */
  validated: boolean
}

/**
 * Estado de "Vou assistir aqui" por jogo, só onde o botão cabe: conta de
 * torcedor, jogo que não começou e lista de quem vai aberta (ou o torcedor já
 * marcou). Nos demais jogos, e para qualquer outra
 * conta, não há entrada: nem a prévia do dono recebe a contagem.
 */
export async function readFanAttendance(
  viewer: { id: string; role: string },
  games: { id: string; startsAt: Date; attendanceEnabled: boolean }[],
  now = new Date()
): Promise<Map<string, FanAttendance>> {
  const eventIds = games
    .filter((game) => game.startsAt > now)
    .map((game) => game.id)
  if (!actsAsFan(viewer.role) || !eventIds.length) return new Map()
  const [counts, tickets] = await Promise.all([
    db
      .select({
        eventId: attendance.eventId,
        count: sql<number>`count(*)::int`,
        attending: sql<boolean>`bool_or(${attendance.userId} = ${viewer.id})`
      })
      .from(attendance)
      .where(inArray(attendance.eventId, eventIds))
      .groupBy(attendance.eventId),
    db
      .select({
        eventId: reservation.eventId,
        code: reservationCode.code,
        usedCount: reservationCode.usedCount
      })
      .from(reservation)
      .innerJoin(
        reservationCode,
        and(
          eq(reservationCode.reservationId, reservation.id),
          isNull(reservationCode.retiredAt)
        )
      )
      .where(
        and(
          eq(reservation.userId, viewer.id),
          inArray(reservation.eventId, eventIds),
          inArray(reservation.status, ACTIVE_RESERVATION_STATUSES)
        )
      )
  ])
  const byEvent = new Map(counts.map((row) => [row.eventId, row]))
  const byTicket = new Map(tickets.map((row) => [row.eventId, row]))
  // Lista desligada (WEB-437): o botão só fica para quem já marcou, que vê o
  // "Você vai" e o código e ainda pode desmarcar.
  const closed = new Set(
    games.filter((game) => !game.attendanceEnabled).map((game) => game.id)
  )
  return new Map(
    eventIds
      .filter((id) => !closed.has(id) || byEvent.get(id)?.attending)
      .map((id) => {
        const row = byEvent.get(id)
        const ticket = byTicket.get(id)
        const count = row?.count ?? 0
        return [
          id,
          {
            attending: row?.attending ?? false,
            count: count >= ATTENDANCE_DISPLAY_FLOOR ? count : null,
            code: ticket?.code ?? null,
            validated: (ticket?.usedCount ?? 0) > 0
          }
        ]
      })
  )
}

// ponytail: sem paginação; o torcedor vê os 50 jogos mais recentes.
const MY_GAMES_LIMIT = 50

/** O esporte do jogo, para o cliente dizer "corrida" ou "luta" e não "jogo". */
const eventSportSlug = sql<string | null>`(
  SELECT s.slug FROM sport s WHERE s.id = ${event.sportId}
)`

/**
 * "Meus jogos": os jogos em que o torcedor marcou "Vou assistir aqui", com o
 * código do balcão onde há (bar Elite). O código só sai enquanto vale, até a
 * janela de validação fechar; depois, fica só se foi validado. `limit: null`
 * traz todos (o arquivo de "Baixar meus dados").
 */
export async function readMyGames(
  userId: string,
  now = new Date(),
  /** `null`: todos, para o arquivo de "Baixar meus dados" (WEB-418). */
  limit: number | null = MY_GAMES_LIMIT
) {
  const query = db
    .select({
      eventId: event.id,
      championship: event.championship,
      participantFreeText: event.participantFreeText,
      participants: participantNames(sql`${event.id}`),
      startsAt: event.startsAt,
      sportSlug: eventSportSlug,
      endsAt: event.endsAt,
      barId: bar.id,
      barName: bar.name,
      neighborhood: bar.neighborhood,
      photoUrl: bar.photoUrl,
      // Bar fora do ar segue na lista, sem perfil para abrir (WEB-360).
      barActive: bar.isActive,
      // O bar tirou este jogo do ar depois de a pessoa marcar.
      calledOff: sql<boolean>`${event.publishedAt} IS NULL`,
      // Bar que confirma pela comanda (WEB-412): o código vai anotado e o
      // dono lança depois, então só conta como perdido quando o prazo dele
      // acabar.
      confirmsCodesLater: bar.confirmsCodesLater,
      plan: subscription.plan,
      planStatus: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      offer: reservation.offerSnapshot,
      code: reservationCode.code,
      usedCount: reservationCode.usedCount,
      // A hora em que o balcão validou (o "validado 21:47" do ingresso): o
      // uso mais recente que não foi desfeito.
      validatedAt: sql<string | null>`(
        SELECT to_char(max(u.used_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        FROM reservation_code_use u
        WHERE u.code_id = ${reservationCode.id} AND u.undone_at IS NULL
      )`,
      // Presença confirmada (WEB-408): código validado ou check-in "Estou aqui".
      visited: sql<boolean>`${visit.eventId} is not null`,
      // Como a presença foi confirmada, para "código validado" ou "check-in"
      // na linha dos anteriores (rodada 4).
      checkedIn: sql<boolean>`EXISTS (
        SELECT 1 FROM attendance_checkin k
        WHERE k.user_id = ${attendance.userId} AND k.event_id = ${event.id}
      )`,
      // A nota que a pessoa deu ("★ 4") e o "Não fui" do pós-jogo.
      myStars: sql<number | null>`(
        SELECT r.stars FROM bar_rating r
        WHERE r.actor_user_id = ${attendance.userId} AND r.event_id = ${event.id}
        LIMIT 1
      )`,
      // Quantos vão ("34 vão" no mini ingresso), com o piso de sempre.
      goingTotal: sql<number>`(
        SELECT count(*)::int FROM attendance g WHERE g.event_id = ${event.id}
      )`,
      attended: sql<boolean | null>`(
        SELECT p.attended FROM attendance_report p
        WHERE p.user_id = ${attendance.userId} AND p.event_id = ${event.id}
      )`
    })
    .from(attendance)
    .innerJoin(event, eq(event.id, attendance.eventId))
    .innerJoin(bar, eq(bar.id, event.barId))
    .leftJoin(subscription, eq(subscription.barId, bar.id))
    .leftJoin(
      reservation,
      and(
        eq(reservation.userId, attendance.userId),
        eq(reservation.eventId, attendance.eventId),
        inArray(reservation.status, ACTIVE_RESERVATION_STATUSES)
      )
    )
    .leftJoin(
      reservationCode,
      and(
        eq(reservationCode.reservationId, reservation.id),
        isNull(reservationCode.retiredAt)
      )
    )
    .leftJoin(
      visit,
      and(eq(visit.userId, attendance.userId), eq(visit.eventId, event.id))
    )
    .where(eq(attendance.userId, userId))
    .orderBy(sql`${event.startsAt} desc`)
    .$dynamic()
  const rows = await (limit === null ? query : query.limit(limit))

  return rows.map(
    ({
      code,
      usedCount,
      goingTotal,
      endsAt,
      plan,
      planStatus,
      currentPeriodEnd,
      ...row
    }) => {
      const window = getValidationWindow({ startsAt: row.startsAt, endsAt })
      // Pela comanda só vale com o Elite: o bar que perdeu o plano não lança mais.
      const confirmsCodesLater =
        row.confirmsCodesLater &&
        issuesCounterCode(
          plan && planStatus
            ? { plan, status: planStatus, currentPeriodEnd }
            : null,
          now
        )
      const lastChance = confirmsCodesLater
        ? getLateEntryWindow({ startsAt: row.startsAt, endsAt }).closesAt
        : window.closesAt
      const validated = (usedCount ?? 0) > 0
      const end = getEventEnd({ startsAt: row.startsAt, endsAt })
      return {
        ...row,
        confirmsCodesLater,
        // O fim já resolvido (o informado pelo bar, senão o padrão): a agenda
        // do celular usa o mesmo que o servidor.
        endsAt: end,
        ended: end <= now,
        // `null`: bar sem Elite quando o torcedor marcou, janela fechada sem
        // validação, ou jogo que o bar tirou do ar (volta com ele).
        code:
          code && (validated || (!row.calledOff && window.closesAt >= now))
            ? code
            : null,
        window: code ? window : null,
        validated,
        goingCount: goingTotal >= ATTENDANCE_DISPLAY_FLOOR ? goingTotal : null,
        validatedAt: validated ? row.validatedAt : null,
        // Bar Elite que emitiu código e o jogo passou sem validação.
        missed:
          code !== null && !validated && !row.calledOff && lastChance < now
      }
    }
  )
}

/**
 * "Já fui" e "Bares" de Seus bares (17b, 17e do design): cada visita
 * (`visits.ts`), do jogo mais recente ao mais antigo. Bar fora do ar segue na
 * lista, sem perfil para abrir.
 */
export async function readVisitedGames(userId: string) {
  return db
    .select({
      eventId: event.id,
      championship: event.championship,
      participantFreeText: event.participantFreeText,
      participants: participantNames(sql`${event.id}`),
      startsAt: event.startsAt,
      sportSlug: eventSportSlug,
      validatedAt: visit.visitedAt,
      barId: bar.id,
      barName: bar.name,
      neighborhood: bar.neighborhood,
      // A aba "Bares" (17e) mostra a foto e a distância de quem já foi.
      photoUrl: bar.photoUrl,
      latitude: bar.latitude,
      longitude: bar.longitude,
      barActive: bar.isActive,
      // A nota dada a esta visita ("★ 5" em Já fui, rodada 4).
      myStars: sql<number | null>`(
        SELECT r.stars FROM bar_rating r
        WHERE r.actor_user_id = ${userId} AND r.event_id = ${event.id}
        LIMIT 1
      )`
    })
    .from(visit)
    .innerJoin(event, eq(event.id, visit.eventId))
    .innerJoin(bar, eq(bar.id, visit.barId))
    .where(eq(visit.userId, userId))
    .orderBy(sql`${event.startsAt} desc`, event.id)
}

export type InterestSignal =
  | { status: 'gathering' }
  | { status: 'ready'; events: { eventId: string; ratio: number }[] }

/**
 * Sinal de interesse (WEB-122): presenças do jogo divididas pela média dos
 * jogos encerrados do bar que tiveram presença. Sem histórico suficiente não
 * há número nem faixa. A razão sai com uma casa: é sinal, não medida.
 */
export function interestSignal(
  games: { eventId: string; ended: boolean; count: number }[]
): InterestSignal {
  const history = games.filter((game) => game.ended && game.count > 0)
  if (history.length < INTEREST_MIN_HISTORY) return { status: 'gathering' }
  const baseline =
    history.reduce((sum, game) => sum + game.count, 0) / history.length
  return {
    status: 'ready',
    events: games
      .filter((game) => !game.ended)
      .map((game) => ({
        eventId: game.eventId,
        ratio: Math.round((game.count / baseline) * 10) / 10
      }))
  }
}

// ponytail: lê a agenda inteira do bar; limitar a janela se a agenda crescer.
export async function readInterestSignal(
  barId: string
): Promise<InterestSignal> {
  const games = await db
    .select({
      eventId: event.id,
      ended: eventEndedSql(),
      count: sql<number>`count(${attendance.userId})::int`
    })
    .from(event)
    .leftJoin(attendance, eq(attendance.eventId, event.id))
    .where(and(eq(event.barId, barId), isNotNull(event.publishedAt)))
    .groupBy(event.id)
  return interestSignal(games)
}

/**
 * Por quanto tempo depois do jogo o torcedor ainda recebe a pergunta "você
 * foi?" (WEB-128). Mesma razão de `RATING_WINDOW_DAYS`: depois disso é
 * memória, não observação.
 */
export const ATTENDANCE_REPORT_WINDOW_DAYS = 14

/**
 * Jogos em que o padrão "torcedor diz que foi, bar não registrou" precisa se
 * repetir para o bar entrar no alerta interno. Palpite, como os números da
 * ADR 0003: um jogo isolado é ruído de resposta.
 */
export const UNREGISTERED_ALERT_MIN_GAMES = 3

/**
 * Códigos em vigor que um jogo precisa ter, nenhum validado, para entrar no
 * alerta de códigos sem validar. Palpite: abaixo disso, um bar pequeno pode só
 * não ter recebido quem marcou.
 */
export const UNVALIDATED_CODES_ALERT_MIN = 5

/**
 * Perguntas pós-jogo que o torcedor ainda pode responder: jogos em que ele
 * marcou presença (reserva também marca), já encerrados e dentro da janela.
 * `offer` vem da reserva confirmada com oferta congelada; sem ela, só se
 * pergunta se foi — presença nunca dá brinde.
 */
export async function readAttendanceQuestions(
  userId: string,
  eventId?: string
) {
  return db
    .select({
      eventId: event.id,
      championship: event.championship,
      participantFreeText: event.participantFreeText,
      participants: participantNames(sql`${event.id}`),
      startsAt: event.startsAt,
      sportSlug: eventSportSlug,
      barId: bar.id,
      barName: bar.name,
      neighborhood: bar.neighborhood,
      photoUrl: bar.photoUrl,
      offer: reservation.offerSnapshot,
      answered: sql<boolean>`${attendanceReport.userId} IS NOT NULL`,
      // A resposta gravada: quem disse que não foi não avalia (`post-game.ts`).
      attended: attendanceReport.attended
    })
    .from(attendance)
    .innerJoin(event, eq(event.id, attendance.eventId))
    .innerJoin(bar, eq(bar.id, event.barId))
    .leftJoin(
      reservation,
      and(
        eq(reservation.userId, attendance.userId),
        eq(reservation.eventId, attendance.eventId),
        eq(reservation.status, 'confirmed')
      )
    )
    .leftJoin(
      attendanceReport,
      and(
        eq(attendanceReport.userId, attendance.userId),
        eq(attendanceReport.eventId, attendance.eventId)
      )
    )
    .where(
      and(
        eq(attendance.userId, userId),
        eventId ? eq(attendance.eventId, eventId) : undefined,
        eq(bar.isActive, true),
        // O jogo que o bar tirou do ar não tem "Você foi?".
        isNotNull(event.publishedAt),
        eventEndedSql(),
        sql`${eventEnd} > ${utcNowSql()} - ${`${ATTENDANCE_REPORT_WINDOW_DAYS} days`}::interval`
      )
    )
    .orderBy(sql`${event.startsAt} desc`)
}

/**
 * Alerta interno (WEB-128): bares em que o torcedor diz que foi e o bar não
 * registrou, repetidamente. Só entra jogo com a janela de validação fechada —
 * antes disso o bar ainda pode registrar. Não julga nem sanciona: mostra o
 * cruzamento das quatro leituras por bar, sem nenhuma resposta individual.
 */
export function readUnregisteredAlerts(barId?: string) {
  const registered = sql`exists (
    select 1 from ${reservationCodeUse}
    join ${reservationCode} on ${reservationCode.id} = ${reservationCodeUse.codeId}
    where ${reservationCode.reservationId} = ${reservation.id}
      and ${reservationCodeUse.undoneAt} is null
  )`
  const went = attendanceReport.attended
  const tally = (reading: SQL) =>
    sql<number>`(count(*) filter (where ${reading}))::int`
  const unregisteredGames = sql<number>`(count(distinct ${event.id}) filter (where ${went} and not ${registered}))::int`
  const query = db
    .select({
      barId: bar.id,
      barName: bar.name,
      unregisteredGames,
      // O jogo mais recente em que o torcedor foi e o bar não registrou.
      lastGameAt:
        sql`max(${event.startsAt}) filter (where ${went} and not ${registered})`.mapWith(
          event.startsAt
        ) as SQL<Date | null>,
      bothRegistered: tally(sql`${went} and ${registered}`),
      unregistered: tally(sql`${went} and not ${registered}`),
      burned: tally(sql`not ${went} and ${registered}`),
      noShow: tally(sql`not ${went} and not ${registered}`)
    })
    .from(reservation)
    .innerJoin(
      attendanceReport,
      and(
        eq(attendanceReport.userId, reservation.userId),
        eq(attendanceReport.eventId, reservation.eventId)
      )
    )
    .innerJoin(event, eq(event.id, reservation.eventId))
    .innerJoin(bar, eq(bar.id, event.barId))
    .where(
      and(
        eq(reservation.status, 'confirmed'),
        sql`${eventEnd} + ${`${VALIDATION_WINDOW_MARGIN_HOURS} hours`}::interval < ${utcNowSql()}`,
        barId ? eq(bar.id, barId) : undefined
      )
    )
    .groupBy(bar.id)
    .orderBy(sql`${unregisteredGames} desc`, bar.name)
    .$dynamic()
  // Com o bar escolhido (a ficha dos Fantasmas), as quatro leituras saem
  // mesmo abaixo do piso: o alerta é a lista, a ficha mostra o cruzamento.
  return barId
    ? query
    : query.having(sql`${unregisteredGames} >= ${UNREGISTERED_ALERT_MIN_GAMES}`)
}

/**
 * Jogos encerrados com vários códigos em vigor e nenhum validado. Ao contrário
 * de `readUnregisteredAlerts`, não depende de o torcedor responder ao pós-jogo
 * nem de repetição: um jogo basta. Só entra com o prazo do bar vencido, que é
 * maior no bar que lança os códigos pela comanda.
 *
 * ponytail: a lista cresce com os jogos, sem corte de data. Com muitos bares,
 * cortar por período.
 */
export function readUnvalidatedCodeAlerts(barId?: string) {
  const codes = sql<number>`count(*)::int`
  const deadline = sql`(case when ${bar.confirmsCodesLater}
    then ${`${LATE_ENTRY_HOURS} hours`}
    else ${`${VALIDATION_WINDOW_MARGIN_HOURS} hours`} end)::interval`
  return db
    .select({
      eventId: event.id,
      barId: bar.id,
      barName: bar.name,
      game: gameTitle({
        id: sql`${event.id}`,
        participantFreeText: sql`${event.participantFreeText}`,
        championship: sql`${event.championship}`
      }),
      startsAt: event.startsAt,
      codes
    })
    .from(reservationCode)
    .innerJoin(reservation, eq(reservation.id, reservationCode.reservationId))
    .innerJoin(event, eq(event.id, reservation.eventId))
    .innerJoin(bar, eq(bar.id, event.barId))
    .leftJoin(
      reservationCodeUse,
      and(
        eq(reservationCodeUse.codeId, reservationCode.id),
        isNull(reservationCodeUse.undoneAt)
      )
    )
    .where(
      and(
        eq(reservation.status, 'confirmed'),
        isNull(reservationCode.retiredAt),
        isNotNull(event.publishedAt),
        sql`${eventEnd} + ${deadline} < (now() at time zone 'utc')`,
        barId ? eq(bar.id, barId) : undefined
      )
    )
    .groupBy(event.id, bar.id)
    .having(
      sql`${codes} >= ${UNVALIDATED_CODES_ALERT_MIN} and count(${reservationCodeUse.id}) = 0`
    )
    .orderBy(sql`${event.startsAt} desc`)
}

/**
 * Códigos emitidos nos jogos que começaram nos últimos `days` dias e quantos
 * o bar validou (uso não desfeito). Com `barId`, de um bar; sem, a soma dos
 * bares Elite (plano da assinatura, ativa ou em teste), que a ficha dos
 * Fantasmas usa para comparar: a parte validada de todos os códigos Elite,
 * não a média das porcentagens de cada bar (bar pequeno pesaria igual).
 */
export async function readCodeTally(days: number, barId?: string) {
  const [row] = await db
    .select({
      codes: sql<number>`count(distinct ${reservationCode.id})::int`,
      validated: sql<number>`(count(distinct ${reservationCode.id}) filter (where ${reservationCodeUse.id} is not null))::int`
    })
    .from(reservationCode)
    .innerJoin(reservation, eq(reservation.id, reservationCode.reservationId))
    .innerJoin(event, eq(event.id, reservation.eventId))
    .leftJoin(subscription, eq(subscription.barId, event.barId))
    .leftJoin(
      reservationCodeUse,
      and(
        eq(reservationCodeUse.codeId, reservationCode.id),
        isNull(reservationCodeUse.undoneAt)
      )
    )
    .where(
      and(
        eq(reservation.status, 'confirmed'),
        isNull(reservationCode.retiredAt),
        isNotNull(event.publishedAt),
        sql`${event.startsAt} > ${utcNowSql()} - make_interval(days => ${days})`,
        sql`${event.startsAt} <= ${utcNowSql()}`,
        barId
          ? eq(event.barId, barId)
          : and(
              eq(subscription.plan, 'elite'),
              inArray(subscription.status, ['active', 'trialing'])
            )
      )
    )
  return { codes: row?.codes ?? 0, validated: row?.validated ?? 0 }
}
