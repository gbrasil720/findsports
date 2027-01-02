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
import { brasiliaDaySql } from '@findsports_oficial/db/event-window-sql'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import { user } from '@findsports_oficial/db/schema/auth'
import { bar, event } from '@findsports_oficial/db/schema/platform'
import {
  ACTIVE_RESERVATION_STATUSES,
  reservation,
  reservationCode,
  reservationCodeUse
} from '@findsports_oficial/db/schema/reservation'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { pubProcedure, router } from '../index'
import { issuesCounterCode } from '../lib/current-plan'
import { participantNames } from '../lib/game-participants'
import { effectiveHouseOffer } from '../lib/house-offer'
import {
  assertCanEnableReservations,
  canManageReservations,
  hasOpenReservations,
  validationOpen
} from '../lib/reservation-intake'
import { visit } from '../lib/visits'

/**
 * Visitas da pessoa a ESTE bar (`visits.ts`) até o jogo da linha, contando
 * ele, e só os jogos que passam em `extra`. Conta pela data do jogo, não pela
 * do lançamento: o bar que confirma pela comanda lança até 48 h depois
 * (WEB-412). Visita a outro bar nunca entra.
 */
const visitsHere = (extra: SQL) =>
  sql<number>`(
    SELECT count(*)::int FROM ${visit}
    JOIN event ve ON ve.id = ${visit.eventId}
    WHERE ${visit.userId} = ${user.id}
      AND ${visit.barId} = ${event.barId}
      AND ve.starts_at <= ${event.startsAt}
      AND ${extra}
  )`

/** O mesmo mês de Brasília do jogo da linha. */
const sameMonth = sql`date_trunc('month', ${brasiliaDaySql(sql`ve.starts_at`)}) = date_trunc('month', ${brasiliaDaySql(event.startsAt)})`

/**
 * A chegada no "Chegaram agora" (1j): se o código levava oferta, se é a
 * primeira visita da pessoa a este bar e a quantas ela chegou no mês.
 */
type Arrival = { offer: boolean; firstVisit: boolean; visitsThisMonth: number }

/**
 * "Quem vai" do bar (seção 17 do design): por jogo, quem marcou "Vou assistir
 * aqui" e quem já validou o código no balcão. Substituiu a fila de pedidos
 * de reserva quando a reserva de mesa saiu do produto (16/10/2026). Quem
 * marca já recebe o código: o bar não aprova ninguém.
 *
 * Nenhuma entrada carrega `barId`: o bar sai da sessão. Do torcedor, só o
 * nome e, de quem validou, as visitas a este bar (WEB-450); telefone e
 * e-mail não saem daqui. É recurso do Elite, e continua
 * para quem perdeu o plano com código em aberto, que precisa honrar a oferta
 * (WEB-341).
 */

const barProcedure = pubProcedure.use(async ({ ctx, next }) => {
  const ownBar = await db.query.bar.findFirst({
    where: eq(bar.userId, ctx.session.user.id),
    columns: { id: true },
    with: { subscription: true }
  })
  if (!ownBar) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Bar não encontrado para este usuário.'
    })
  }
  return next({
    ctx: { ...ctx, barId: ownBar.id, subscription: ownBar.subscription ?? null }
  })
})

/** Elite vigente, ou código em aberto para honrar. */
const ownerProcedure = barProcedure.use(async ({ ctx, next }) => {
  if (!(await canManageReservations(ctx.barId, ctx.subscription))) {
    assertCanEnableReservations(ctx.subscription)
  }
  return next()
})

export const barReservationsRouter = router({
  /**
   * Há reserva pendente ou confirmada de jogo que ainda não acabou. É o que
   * mantém a aba Quem vai e a validação no painel de quem não recebe mais
   * pedido novo (WEB-341). Sem guarda de plano: só diz o que desenhar.
   */
  hasOpen: barProcedure.query(({ ctx }) => hasOpenReservations(ctx.barId)),

  /**
   * O mesmo, até a janela de validação fechar: é o que `/admin/validate`
   * desenha para quem não tem Elite. Quem decide é `reservationValidation`.
   */
  hasValidatable: barProcedure.query(({ ctx }) =>
    hasOpenReservations(ctx.barId, validationOpen)
  ),

  /**
   * Os jogos com a validação ainda aberta, do mais próximo ao mais distante,
   * cada um com quem vai e quando validou. Quem validou primeiro, e dentro de
   * cada grupo, quem marcou antes.
   */
  going: ownerProcedure.query(({ ctx }) =>
    readGoingGames(
      ctx.barId,
      and(
        validationOpen,
        // Ninguém vai ao jogo que o bar tirou do ar.
        isNotNull(event.publishedAt),
        // Sem Elite, só quem tem código a honrar: a lista inteira é do
        // Elite, e um código num jogo distante não a reabre.
        issuesCounterCode(ctx.subscription)
          ? undefined
          : isNotNull(reservation.id)
      )
    )
  ),

  /**
   * O mesmo de `going` para um jogo só, com a janela de validação já fechada:
   * o jogo encerrado aberto em Jogos mostra quem marcou e quem validou. Só no
   * Elite vigente; sem ele, nulo (o bar que só honra código em aberto vê os
   * jogos de `going`).
   */
  goingForGame: barProcedure
    .input(z.object({ eventId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      if (!issuesCounterCode(ctx.subscription)) return null
      const [game] = await readGoingGames(
        ctx.barId,
        eq(event.id, input.eventId)
      )
      return game ?? null
    })
})

/**
 * Por jogo do bar que passa em `which`, quem vai e quando validou. Quem
 * validou primeiro, e dentro de cada grupo, quem marcou antes.
 */
async function readGoingGames(barId: string, which: SQL | undefined) {
  // ponytail: sem paginação; o volume é o de quem marca num bar só.
  const rows = await db
    .select({
      eventId: event.id,
      championship: event.championship,
      participantFreeText: event.participantFreeText,
      participants: participantNames(sql`${event.id}`),
      startsAt: event.startsAt,
      // O fim próprio do jogo (nulo deriva pelo esporte): o "ao vivo" do app.
      endsAt: event.endsAt,
      houseOffer: event.houseOffer,
      noHouseOffer: event.noHouseOffer,
      name: user.name,
      markedAt: attendance.createdAt,
      validatedAt: sql<Date | null>`max(${reservationCodeUse.usedAt})`,
      // O código levava oferta (copiada na emissão), não a oferta de agora.
      offer: sql<boolean>`coalesce(bool_or(${reservation.offerSnapshot} IS NOT NULL), false)`,
      visits: visitsHere(sql`true`),
      visitsThisMonth: visitsHere(sameMonth),
      // A chegada que vale, para o "Desfazer" do Quem vai
      // (`reservationValidation.undoArrival`, que confere o prazo).
      useId: sql<
        string | null
      >`(array_agg(${reservationCodeUse.id} ORDER BY ${reservationCodeUse.usedAt} DESC, ${reservationCodeUse.id} DESC) FILTER (WHERE ${reservationCodeUse.id} IS NOT NULL))[1]`
    })
    .from(attendance)
    .innerJoin(event, eq(event.id, attendance.eventId))
    .innerJoin(user, eq(user.id, attendance.userId))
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
      reservationCodeUse,
      and(
        eq(reservationCodeUse.codeId, reservationCode.id),
        isNull(reservationCodeUse.undoneAt)
      )
    )
    // Lista desligada no jogo (WEB-437): o painel não lista quem vai nele;
    // os códigos já emitidos continuam valendo no "Validar código".
    .where(
      and(eq(event.barId, barId), eq(event.attendanceEnabled, true), which)
    )
    .groupBy(event.id, user.id, attendance.createdAt)
    .orderBy(event.startsAt, event.id)

  const games = new Map<
    string,
    {
      id: string
      championship: string
      participantFreeText: string | null
      participants: string[]
      startsAt: Date
      endsAt: Date | null
      houseOffer: string | null
      noHouseOffer: boolean
      people: {
        name: string
        markedAt: Date
        validatedAt: Date | null
        useId: string | null
        arrival: Arrival | null
      }[]
    }
  >()
  for (const {
    eventId,
    name,
    markedAt,
    validatedAt,
    offer,
    visits,
    visitsThisMonth,
    useId,
    ...game
  } of rows) {
    const entry = games.get(eventId) ?? { id: eventId, ...game, people: [] }
    entry.people.push({
      name,
      markedAt,
      validatedAt: validatedAt ? new Date(validatedAt) : null,
      useId,
      // Só de quem validou: de quem só marcou, o bar não vê histórico.
      arrival: validatedAt
        ? { offer, firstVisit: visits === 1, visitsThisMonth }
        : null
    })
    games.set(eventId, entry)
  }
  // A oferta que vale em cada jogo (WEB-422): a do jogo, senão a padrão.
  const [own] = await db
    .select({ houseOffer: bar.houseOffer })
    .from(bar)
    .where(eq(bar.id, barId))
  return [...games.values()].map(({ noHouseOffer, ...game }) => ({
    ...game,
    houseOffer: effectiveHouseOffer(own?.houseOffer ?? null, {
      houseOffer: game.houseOffer,
      noHouseOffer
    }),
    people: game.people.sort(
      (a, b) =>
        Number(b.validatedAt !== null) - Number(a.validatedAt !== null) ||
        a.markedAt.getTime() - b.markedAt.getTime()
    ),
    validated: game.people.filter(({ validatedAt }) => validatedAt).length
  }))
}
