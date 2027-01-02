import { expect, test } from 'bun:test'
import { and, eq, gte, inArray, sql } from '@findsports_oficial/db'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import {
  analyticsRetentionRun,
  barCommercialDailyRollup,
  barCommercialEvent,
  barCommercialEventDailyRollup
} from '@findsports_oficial/db/schema/analytics'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  event,
  sport,
  subscription
} from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { TRPCError } from '@trpc/server'
import { recordCommercialEvent } from '../lib/commercial-analytics/recorder'
import type { CommercialEventType } from '../lib/commercial-analytics/types'
import {
  contextFor,
  inAMonth,
  load,
  refusal,
  seedBar
} from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest(
  'WEB-96: serializa registros paralelos e não aceita o 31º evento na janela',
  async () => {
    const { db } = await load()
    const fanUserId = crypto.randomUUID()
    const pubUserId = crypto.randomUUID()
    const barId = crypto.randomUUID()
    const sportId = crypto.randomUUID()
    const now = new Date()

    await db.insert(user).values([
      {
        id: fanUserId,
        name: 'Fan de integração',
        email: `${fanUserId}@integration.invalid`,
        emailVerified: true,
        role: 'fan',
        onboardingCompleted: true
      },
      {
        id: pubUserId,
        name: 'Pub de integração',
        email: `${pubUserId}@integration.invalid`,
        emailVerified: true,
        role: 'pub',
        onboardingCompleted: true
      }
    ])

    try {
      await db.insert(sport).values({
        id: sportId,
        name: `Esporte ${sportId}`,
        slug: `integration-${sportId}`
      })
      await db.insert(bar).values({
        id: barId,
        userId: pubUserId,
        name: 'Pub de integração',
        address: 'Rua descartável, 1',
        neighborhood: 'Teste',
        city: 'Teste',
        latitude: '-23.55052000',
        longitude: '-46.63330800',
        isActive: true
      })

      // Mais de 30 combinações deduplicáveis de tipo/jogo: cada jogo é um
      // `source_event_id` distinto, então nenhuma das 31 chamadas empata na
      // deduplicação diária — só o rate limit por minuto pode barrar.
      const sourceEvents = Array.from({ length: 31 }, (_, index) => ({
        id: crypto.randomUUID(),
        barId,
        sportId,
        championship: `Jogo ${index + 1}`,
        startsAt: new Date(now.getTime() + index * 60_000)
      }))
      await db.insert(event).values(sourceEvents)

      const ctx = contextFor(fanUserId, 'fan', now)
      const results = await Promise.allSettled(
        sourceEvents.map((ev) =>
          recordCommercialEvent(ctx, {
            pubId: barId,
            type: 'profile_view',
            sourceEventId: ev.id
          })
        )
      )

      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected'
      )

      expect(fulfilled).toHaveLength(30)
      expect(rejected).toHaveLength(1)
      const reason = rejected[0]?.reason
      expect(reason).toBeInstanceOf(TRPCError)
      expect((reason as TRPCError).code).toBe('TOO_MANY_REQUESTS')

      const stored = await db
        .select()
        .from(barCommercialEvent)
        .where(
          and(
            eq(barCommercialEvent.actorUserId, fanUserId),
            eq(barCommercialEvent.barId, barId)
          )
        )
      expect(stored).toHaveLength(30)
    } finally {
      await db.delete(user).where(inArray(user.id, [fanUserId, pubUserId]))
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

// WEB-110: a consolidação não varre mais a tabela de brutos inteira — cada
// projeção começa no primeiro dia que ela própria ainda não fechou. O piso é o
// MENOR dia pendente, não o maior dia já consolidado: um dia antigo pendente
// continua sendo consolidado mesmo com dia mais novo já finalizado. E o dia já
// finalizado que cai dentro da faixa segue protegido pelo `ON CONFLICT`.
integrationTest(
  'WEB-110: o piso da consolidação é o dia pendente mais antigo, e não reescreve dia já fechado',
  async () => {
    const [{ db }, { runAnalyticsRetention }] = await Promise.all([
      import('@findsports_oficial/db'),
      import('../lib/commercial-analytics/retention')
    ])

    const dia = (offsetDias: number): Date => {
      const d = new Date()
      d.setUTCHours(12, 0, 0, 0)
      d.setUTCDate(d.getUTCDate() + offsetDias)
      return d
    }
    const iso = (d: Date) => d.toISOString().slice(0, 10)

    const diaPendente = dia(-10)
    const diaFechado = dia(-3)

    const barId = crypto.randomUUID()
    const pubUserId = crypto.randomUUID()
    const jogoId = crypto.randomUUID()
    const fanIds = [crypto.randomUUID(), crypto.randomUUID()] as const

    const rawRow = (
      actorUserId: string,
      type: CommercialEventType,
      occurredAt: Date,
      sourceEventId?: string
    ) => ({
      id: crypto.randomUUID(),
      barId,
      actorUserId,
      type,
      sourceEventId,
      occurredAt,
      commercialDay: brasiliaDay(occurredAt),
      createdAt: occurredAt
    })

    try {
      await db.insert(user).values([
        {
          id: pubUserId,
          name: 'Pub WEB-110',
          email: `pub-${pubUserId}@web110.invalid`,
          emailVerified: true,
          role: 'pub' as const,
          onboardingCompleted: true
        },
        ...fanIds.map((id, i) => ({
          id,
          name: `Fan WEB-110 ${i}`,
          email: `fan-${id}@web110.invalid`,
          emailVerified: true,
          role: 'fan' as const,
          onboardingCompleted: true
        }))
      ])
      await db.insert(bar).values({
        id: barId,
        userId: pubUserId,
        name: 'Bar WEB-110',
        address: 'Rua Central, 110',
        neighborhood: 'Centro',
        city: 'São Paulo',
        latitude: '-23.55000000',
        longitude: '-46.63000000',
        isActive: true
      })

      await db
        .insert(barCommercialEvent)
        .values([
          rawRow(fanIds[0], 'profile_view', diaPendente),
          rawRow(fanIds[0], 'phone_clicked', diaPendente, jogoId),
          rawRow(fanIds[1], 'profile_view', diaPendente, jogoId),
          rawRow(fanIds[1], 'profile_view', diaFechado)
        ])

      // Dia antigo pendente, como o gravador o deixa; dia mais novo já
      // fechado, com contador propositalmente errado para provar que a
      // consolidação não o reescreve mesmo caindo dentro da faixa varrida.
      await db.insert(barCommercialDailyRollup).values([
        { barId, commercialDay: iso(diaPendente), isFinalized: false },
        {
          barId,
          commercialDay: iso(diaFechado),
          profileViews: 99,
          uniqueVisitors: 99,
          isFinalized: true
        }
      ])
      await db.insert(barCommercialEventDailyRollup).values({
        barId,
        eventId: jogoId,
        commercialDay: iso(diaPendente),
        isFinalized: false
      })

      await runAnalyticsRetention({ retentionDays: 365 })

      const [pendente] = await db
        .select()
        .from(barCommercialDailyRollup)
        .where(
          and(
            eq(barCommercialDailyRollup.barId, barId),
            eq(barCommercialDailyRollup.commercialDay, iso(diaPendente))
          )
        )
      expect(pendente?.isFinalized).toBe(true)
      expect(pendente?.profileViews).toBe(2)
      expect(pendente?.phoneClicked).toBe(1)
      expect(pendente?.uniqueVisitors).toBe(2)
      expect(pendente?.interestedPeople).toBe(1)
      expect(pendente?.highIntentActions).toBe(1)

      const [porJogo] = await db
        .select()
        .from(barCommercialEventDailyRollup)
        .where(eq(barCommercialEventDailyRollup.barId, barId))
      expect(porJogo?.isFinalized).toBe(true)
      expect(porJogo?.profileViews).toBe(1)
      expect(porJogo?.phoneClicked).toBe(1)

      const [fechado] = await db
        .select()
        .from(barCommercialDailyRollup)
        .where(
          and(
            eq(barCommercialDailyRollup.barId, barId),
            eq(barCommercialDailyRollup.commercialDay, iso(diaFechado))
          )
        )
      expect(fechado?.profileViews).toBe(99)
      expect(fechado?.uniqueVisitors).toBe(99)
    } finally {
      await db
        .delete(barCommercialEventDailyRollup)
        .where(eq(barCommercialEventDailyRollup.barId, barId))
      await db
        .delete(barCommercialDailyRollup)
        .where(eq(barCommercialDailyRollup.barId, barId))
      await db
        .delete(barCommercialEvent)
        .where(eq(barCommercialEvent.barId, barId))
      await db.delete(user).where(inArray(user.id, [pubUserId, ...fanIds]))
    }
  }
)

// WEB-110: `commercial_day` é gravado em America/Sao_Paulo e o servidor roda em
// UTC. Com `CURRENT_DATE` como teto, das 21h à meia-noite de São Paulo o dia
// corrente já contava como fechado e era consolidado enquanto ainda recebia
// evento. O teto passou a ser o dia comercial do instante de referência.
integrationTest(
  'WEB-110: o teto da consolidação é o dia comercial, não a data UTC do servidor',
  async () => {
    const [{ db }, { runAnalyticsRetention }] = await Promise.all([
      import('@findsports_oficial/db'),
      import('../lib/commercial-analytics/retention')
    ])

    // meio-dia UTC = 09h em São Paulo: mesmo dia comercial do offset
    const dia = (offsetDias: number): Date => {
      const d = new Date()
      d.setUTCHours(12, 0, 0, 0)
      d.setUTCDate(d.getUTCDate() + offsetDias)
      return d
    }

    const diaCorrente = brasiliaDay(dia(-2))
    const diaAnterior = brasiliaDay(dia(-3))
    // 22h30 em São Paulo do dia corrente = 01h30 UTC do dia seguinte. É a
    // janela em que a data do servidor e o dia comercial discordam.
    const agora = new Date(`${diaCorrente}T22:30:00.000-03:00`)

    const barId = crypto.randomUUID()
    const pubUserId = crypto.randomUUID()
    const fanId = crypto.randomUUID()

    const rawRow = (occurredAt: Date) => ({
      id: crypto.randomUUID(),
      barId,
      actorUserId: fanId,
      type: 'profile_view' as const,
      occurredAt,
      commercialDay: brasiliaDay(occurredAt),
      createdAt: occurredAt
    })

    try {
      await db.insert(user).values([
        {
          id: pubUserId,
          name: 'Pub WEB-110 fuso',
          email: `pub-${pubUserId}@web110tz.invalid`,
          emailVerified: true,
          role: 'pub' as const,
          onboardingCompleted: true
        },
        {
          id: fanId,
          name: 'Fan WEB-110 fuso',
          email: `fan-${fanId}@web110tz.invalid`,
          emailVerified: true,
          role: 'fan' as const,
          onboardingCompleted: true
        }
      ])
      await db.insert(bar).values({
        id: barId,
        userId: pubUserId,
        name: 'Bar WEB-110 fuso',
        address: 'Rua Central, 111',
        neighborhood: 'Centro',
        city: 'São Paulo',
        latitude: '-23.55000000',
        longitude: '-46.63000000',
        isActive: true
      })
      await db
        .insert(barCommercialEvent)
        .values([rawRow(dia(-3)), rawRow(dia(-2))])
      await db.insert(barCommercialDailyRollup).values([
        { barId, commercialDay: diaAnterior, isFinalized: false },
        { barId, commercialDay: diaCorrente, isFinalized: false }
      ])

      await runAnalyticsRetention({ retentionDays: 365, agora })

      const rollups = await db
        .select()
        .from(barCommercialDailyRollup)
        .where(eq(barCommercialDailyRollup.barId, barId))
      const anterior = rollups.find((r) => r.commercialDay === diaAnterior)
      const corrente = rollups.find((r) => r.commercialDay === diaCorrente)

      // Dia já fechado às 22h30 de São Paulo: consolidado.
      expect(anterior?.isFinalized).toBe(true)
      expect(anterior?.profileViews).toBe(1)
      // Dia ainda em curso naquele instante: intocado, mesmo com a data UTC
      // do servidor já apontando para depois dele.
      expect(corrente?.isFinalized).toBe(false)
      expect(corrente?.profileViews).toBe(0)
    } finally {
      await db
        .delete(barCommercialDailyRollup)
        .where(eq(barCommercialDailyRollup.barId, barId))
      await db
        .delete(barCommercialEvent)
        .where(eq(barCommercialEvent.barId, barId))
      await db.delete(user).where(inArray(user.id, [pubUserId, fanId]))
    }
  }
)

// WEB-98: depois de podar eventos brutos, o painel continua servido pelos
// rollups diários finalizados. Antes desta correção, `getMyAnalyticsOverview`
// lia só `bar_commercial_event`, e um período podado voltava zerado mesmo com
// o rollup consolidado no banco.
integrationTest(
  'WEB-98: consolidação, poda e leitura do mesmo período — o painel volta pelos rollups',
  async () => {
    const [dbPkg, retention, queries] = await Promise.all([
      import('@findsports_oficial/db'),
      import('../lib/commercial-analytics/retention'),
      import('../lib/commercial-analytics/queries')
    ])
    const { db } = dbPkg
    const { runAnalyticsRetention } = retention
    const { getMyAnalyticsOverview, getMyEventAnalytics } = queries

    // meio-dia UTC = 09h em São Paulo, mesmo dia comercial do offset
    const dia = (offsetDias: number): Date => {
      const d = new Date()
      d.setUTCHours(12, 0, 0, 0)
      d.setUTCDate(d.getUTCDate() + offsetDias)
      return d
    }
    const iso = (d: Date) => d.toISOString().slice(0, 10)

    const oldDay = dia(-10)
    const recentDay = dia(-3)
    const from = new Date(`${iso(dia(-20))}T00:00:00.000-03:00`)
    const to = new Date(
      new Date(`${iso(dia(1))}T00:00:00.000-03:00`).getTime() - 1
    )

    const barId = crypto.randomUUID()
    const pubUserId = crypto.randomUUID()
    const otherBarId = crypto.randomUUID()
    const otherPubUserId = crypto.randomUUID()
    const sportId = crypto.randomUUID()
    const oldEventId = crypto.randomUUID()
    const recentEventId = crypto.randomUUID()
    // Conjuntos de visitantes disjuntos por dia, para o total distinto do
    // período continuar exato mesmo com o dia podado vindo do rollup.
    // 0,1 atuam no dia podado; 3,4 no dia recente; 2 e 5 atribuem os eventos.
    const fanIds: [string, string, string, string, string, string] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID()
    ]

    const rawRow = (
      actorUserId: string,
      type: CommercialEventType,
      occurredAt: Date,
      sourceEventId?: string
    ) => ({
      id: crypto.randomUUID(),
      barId,
      actorUserId,
      type,
      sourceEventId,
      sourceEventChampionship: sourceEventId ? 'Torneio WEB-98' : null,
      sourceEventStartsAt: sourceEventId
        ? sourceEventId === oldEventId
          ? oldDay
          : recentDay
        : null,
      occurredAt,
      commercialDay: brasiliaDay(occurredAt),
      createdAt: occurredAt
    })

    try {
      const users: Array<{
        id: string
        name: string
        email: string
        emailVerified: boolean
        role: 'fan' | 'pub'
        onboardingCompleted: boolean
      }> = [
        {
          id: pubUserId,
          name: 'Pub WEB-98',
          email: `pub-${pubUserId}@web98.invalid`,
          emailVerified: true,
          role: 'pub',
          onboardingCompleted: true
        },
        {
          id: otherPubUserId,
          name: 'Outro pub WEB-104',
          email: `pub-${otherPubUserId}@web104.invalid`,
          emailVerified: true,
          role: 'pub',
          onboardingCompleted: true
        },
        ...fanIds.map((id, i) => ({
          id,
          name: `Fan WEB-98 ${i}`,
          email: `fan-${id}@web98.invalid`,
          emailVerified: true,
          role: 'fan' as const,
          onboardingCompleted: true
        }))
      ]
      await db.insert(user).values(users)
      await db.insert(sport).values({
        id: sportId,
        name: 'Futebol WEB-98',
        slug: `web98-${sportId}`
      })
      await db.insert(bar).values([
        {
          id: barId,
          userId: pubUserId,
          name: 'Bar WEB-98',
          address: 'Rua Central, 100',
          neighborhood: 'Centro',
          city: 'São Paulo',
          latitude: '-23.55000000',
          longitude: '-46.63000000',
          isActive: true
        },
        {
          id: otherBarId,
          userId: otherPubUserId,
          name: 'Outro bar WEB-104',
          address: 'Rua Isolada, 104',
          neighborhood: 'Centro',
          city: 'São Paulo',
          latitude: '-23.55100000',
          longitude: '-46.63100000',
          isActive: true
        }
      ])
      await db
        .insert(subscription)
        .values({ barId, plan: 'elite', status: 'active' })
      await db.insert(event).values([
        {
          id: oldEventId,
          barId,
          sportId,
          championship: 'Torneio WEB-98',
          startsAt: oldDay
        },
        {
          id: recentEventId,
          barId,
          sportId,
          championship: 'Torneio WEB-98',
          startsAt: recentDay
        }
      ])

      await db.insert(barCommercialEvent).values([
        // Dia que será podado (10 dias atrás): 5 ações, 3 visitantes distintos
        rawRow(fanIds[0], 'profile_view', oldDay),
        rawRow(fanIds[0], 'phone_clicked', oldDay, oldEventId),
        rawRow(fanIds[1], 'profile_view', oldDay),
        rawRow(fanIds[1], 'directions_opened', oldDay),
        rawRow(fanIds[2], 'profile_view', oldDay, oldEventId),
        // Dia que sobrevive (3 dias atrás): 4 ações, 3 visitantes distintos
        rawRow(fanIds[3], 'profile_view', recentDay),
        rawRow(fanIds[4], 'profile_view', recentDay),
        rawRow(fanIds[4], 'whatsapp_opened', recentDay),
        rawRow(fanIds[5], 'profile_view', recentDay, recentEventId)
      ])

      // WEB-110: em produção a linha do rollup nasce no mesmo comando do
      // evento bruto, e a consolidação passou a começar no primeiro dia que
      // cada projeção ainda não fechou. O fixture insere bruto direto, então
      // registra os dias do mesmo jeito que o gravador faria — sem finalizar,
      // que é justamente o que a retenção abaixo vai fazer.
      await db.execute(sql`
        INSERT INTO bar_commercial_daily_rollup (bar_id, commercial_day, is_finalized)
        SELECT DISTINCT bar_id, commercial_day, false
        FROM bar_commercial_event
        WHERE bar_id = ${barId}
        ON CONFLICT (bar_id, commercial_day) DO NOTHING
      `)
      await db.execute(sql`
        INSERT INTO bar_commercial_event_daily_rollup (
          bar_id, event_id, commercial_day, is_finalized
        )
        SELECT DISTINCT bar_id, source_event_id, commercial_day, false
        FROM bar_commercial_event
        WHERE bar_id = ${barId}
          AND source_event_id IS NOT NULL
        ON CONFLICT (bar_id, event_id, commercial_day) DO NOTHING
      `)

      // ------------------------- Fase A: leitura exata --------------------
      const antes = await getMyAnalyticsOverview(barId, from, to)
      expect(antes.profileViews).toBe(6)
      expect(antes.uniqueVisitors).toBe(6)
      expect(antes.interestedPeople).toBe(3)
      expect(antes.directionsOpened).toBe(1)
      expect(antes.phoneClicked).toBe(1)
      expect(antes.whatsappOpened).toBe(1)
      expect(
        antes.dailyProfileViews.find((p) => p.date === iso(oldDay))?.value
      ).toBe(3)
      expect(
        antes.dailyProfileViews.find((p) => p.date === iso(recentDay))?.value
      ).toBe(3)

      const antesEventos = await getMyEventAnalytics(barId, from, to)
      const velhoAntes = antesEventos.events.find(
        (e) => e.eventId === oldEventId
      )
      const novoAntes = antesEventos.events.find(
        (e) => e.eventId === recentEventId
      )
      expect(velhoAntes?.profileViews).toBe(1)
      expect(novoAntes?.profileViews).toBe(1)
      // WEB-251: a taxa por jogo divide pessoas por pessoas.
      expect(velhoAntes?.uniqueVisitors).toBe(1)
      expect(velhoAntes?.interestedPeople).toBe(1)
      expect(novoAntes?.interestedPeople).toBe(0)

      // ----------------- Fase B: consolidação + poda ----------------------
      const resultado = await runAnalyticsRetention({
        retentionDays: 5,
        apagarEventosBrutos: true
      })
      expect(resultado.podou).toBe(true)
      expect(resultado.eventosApagados).toBeGreaterThan(0)

      // Os 5 brutos do dia podado sumiram; os 4 do dia recente sobreviveram.
      const brutosRestantes = await db
        .select({ id: barCommercialEvent.id })
        .from(barCommercialEvent)
        .where(eq(barCommercialEvent.barId, barId))
      expect(brutosRestantes).toHaveLength(4)

      // O rollup do dia podado está finalizado — é ele que sustenta a leitura.
      const rollupPodado = await db
        .select({ isFinalized: barCommercialDailyRollup.isFinalized })
        .from(barCommercialDailyRollup)
        .where(
          and(
            eq(barCommercialDailyRollup.barId, barId),
            eq(barCommercialDailyRollup.commercialDay, iso(oldDay))
          )
        )
      expect(rollupPodado).toHaveLength(1)
      expect(rollupPodado[0]?.isFinalized).toBe(true)

      // Mesmo event_id em outra barra não pode contaminar a atribuição deste
      // bar; a dimensão de tenant é parte da chave da projeção.
      await db.insert(barCommercialEventDailyRollup).values({
        barId: otherBarId,
        eventId: oldEventId,
        commercialDay: iso(oldDay),
        profileViews: 99,
        isFinalized: true
      })

      // ------------------- Fase C: leitura do mesmo período ---------------
      const depois = await getMyAnalyticsOverview(barId, from, to)
      expect(depois.from).toBe(iso(from))
      expect(depois.to).toBe(iso(dia(0)))
      expect(depois.profileViews).toBe(6)
      expect(depois.directionsOpened).toBe(1)
      expect(depois.phoneClicked).toBe(1)
      expect(depois.whatsappOpened).toBe(1)
      // Conjuntos disjuntos por dia: o total distinto permanece exato após a
      // poda (a perda de precisão documentada só aparece com visitante nos
      // dois lados do limite).
      expect(depois.uniqueVisitors).toBe(6)
      expect(depois.interestedPeople).toBe(3)
      expect(depois.limitations).toEqual([
        'distinct_counts_are_daily_sums_after_retention'
      ])
      // O dia podado volta na série diária vindo do rollup finalizado.
      expect(
        depois.dailyProfileViews.find((p) => p.date === iso(oldDay))?.value
      ).toBe(3)
      expect(
        depois.dailyProfileViews.find((p) => p.date === iso(recentDay))?.value
      ).toBe(3)

      // Quebra por evento: o evento antigo continua listado e as métricas
      // voltam da projeção por jogo mesmo depois da poda.
      const depoisEventos = await getMyEventAnalytics(barId, from, to)
      const velhoDepois = depoisEventos.events.find(
        (e) => e.eventId === oldEventId
      )
      const novoDepois = depoisEventos.events.find(
        (e) => e.eventId === recentEventId
      )
      // Jogo sem times nem texto livre: o campeonato é o nome (WEB-258).
      expect(velhoDepois?.eventName).toBe('Torneio WEB-98')
      expect(velhoDepois?.profileViews).toBe(1)
      expect(velhoDepois?.phoneClicked).toBe(1)
      // Pessoas distintas saem só dos brutos: a projeção por jogo não as tem.
      expect(velhoDepois?.interestedPeople).toBe(0)
      expect(novoDepois?.profileViews).toBe(1)
    } finally {
      await db
        .delete(barCommercialEventDailyRollup)
        .where(
          inArray(barCommercialEventDailyRollup.barId, [barId, otherBarId])
        )
      await db
        .delete(barCommercialDailyRollup)
        .where(eq(barCommercialDailyRollup.barId, barId))
      await db
        .delete(barCommercialEvent)
        .where(eq(barCommercialEvent.barId, barId))
      await db
        .delete(user)
        .where(inArray(user.id, [pubUserId, otherPubUserId, ...fanIds]))
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

integrationTest(
  'WEB-103: comparação fica isolada no bar e mascara canais do Pro',
  async () => {
    const { db, appRouter } = await load()
    const pubUserId = crypto.randomUUID()
    const otherPubUserId = crypto.randomUUID()
    const fanUserId = crypto.randomUUID()
    const barId = crypto.randomUUID()
    const otherBarId = crypto.randomUUID()
    const sportId = crypto.randomUUID()
    const firstEventId = crypto.randomUUID()
    const secondEventId = crypto.randomUUID()
    const foreignEventId = crypto.randomUUID()
    const now = new Date()
    // Datas de hoje para trás: o Pro só vê os últimos 365 dias.
    const daysAgo = (days: number) =>
      new Date(now.getTime() - days * 86_400_000)
    const firstStartsAt = daysAgo(12)
    const secondStartsAt = daysAgo(10)
    const foreignStartsAt = daysAgo(8)

    try {
      await db.insert(user).values([
        {
          id: pubUserId,
          name: 'Pub WEB-103',
          email: `pub-${pubUserId}@web103.invalid`,
          emailVerified: true,
          role: 'pub',
          onboardingCompleted: true
        },
        {
          id: otherPubUserId,
          name: 'Outro pub WEB-103',
          email: `pub-${otherPubUserId}@web103.invalid`,
          emailVerified: true,
          role: 'pub',
          onboardingCompleted: true
        },
        {
          id: fanUserId,
          name: 'Fan WEB-103',
          email: `fan-${fanUserId}@web103.invalid`,
          emailVerified: true,
          role: 'fan',
          onboardingCompleted: true
        }
      ])
      await db.insert(sport).values({
        id: sportId,
        name: 'Futebol WEB-103',
        slug: `web103-${sportId}`
      })
      await db.insert(bar).values([
        {
          id: barId,
          userId: pubUserId,
          name: 'Bar WEB-103',
          address: 'Rua WEB-103, 1',
          neighborhood: 'Centro',
          city: 'São Paulo',
          latitude: '-23.55000000',
          longitude: '-46.63000000',
          isActive: true
        },
        {
          id: otherBarId,
          userId: otherPubUserId,
          name: 'Outro bar WEB-103',
          address: 'Rua WEB-103, 2',
          neighborhood: 'Centro',
          city: 'São Paulo',
          latitude: '-23.55010000',
          longitude: '-46.63010000',
          isActive: true
        }
      ])
      await db.insert(subscription).values([
        { barId, plan: 'pro', status: 'active' },
        { barId: otherBarId, plan: 'pro', status: 'active' }
      ])
      await db.insert(event).values([
        {
          id: firstEventId,
          barId,
          sportId,
          championship: 'WEB-103 A',
          startsAt: firstStartsAt
        },
        {
          id: secondEventId,
          barId,
          sportId,
          championship: 'WEB-103 B',
          startsAt: secondStartsAt
        },
        {
          id: foreignEventId,
          barId: otherBarId,
          sportId,
          championship: 'WEB-103 externo',
          startsAt: foreignStartsAt
        }
      ])
      await db.insert(barCommercialEvent).values([
        {
          id: crypto.randomUUID(),
          barId,
          actorUserId: fanUserId,
          type: 'profile_view',
          sourceEventId: firstEventId,
          sourceEventChampionship: 'WEB-103 A',
          sourceEventStartsAt: firstStartsAt,
          occurredAt: firstStartsAt,
          commercialDay: brasiliaDay(firstStartsAt)
        },
        {
          id: crypto.randomUUID(),
          barId,
          actorUserId: fanUserId,
          type: 'directions_opened',
          sourceEventId: firstEventId,
          sourceEventChampionship: 'WEB-103 A',
          sourceEventStartsAt: firstStartsAt,
          occurredAt: firstStartsAt,
          commercialDay: brasiliaDay(firstStartsAt)
        },
        {
          id: crypto.randomUUID(),
          barId,
          actorUserId: fanUserId,
          type: 'phone_clicked',
          sourceEventId: firstEventId,
          sourceEventChampionship: 'WEB-103 A',
          sourceEventStartsAt: firstStartsAt,
          occurredAt: firstStartsAt,
          commercialDay: brasiliaDay(firstStartsAt)
        },
        {
          id: crypto.randomUUID(),
          barId,
          actorUserId: fanUserId,
          type: 'profile_view',
          sourceEventId: secondEventId,
          sourceEventChampionship: 'WEB-103 B',
          sourceEventStartsAt: secondStartsAt,
          occurredAt: secondStartsAt,
          commercialDay: brasiliaDay(secondStartsAt)
        },
        {
          id: crypto.randomUUID(),
          barId: otherBarId,
          actorUserId: fanUserId,
          type: 'profile_view',
          sourceEventId: foreignEventId,
          sourceEventChampionship: 'WEB-103 externo',
          sourceEventStartsAt: foreignStartsAt,
          occurredAt: foreignStartsAt,
          commercialDay: brasiliaDay(foreignStartsAt)
        }
      ])

      const result = await appRouter
        .createCaller(contextFor(pubUserId, 'pub', now))
        .commercialAnalytics.getMyEventAnalytics({
          from: brasiliaDay(daysAgo(20)),
          to: brasiliaDay(now),
          comparisonTarget: {
            type: 'events',
            eventIds: [firstEventId, secondEventId, foreignEventId]
          }
        })

      expect(result.comparison?.events.map((item) => item.eventId)).toEqual([
        firstEventId,
        secondEventId
      ])
      expect(result.comparison?.events[0]?.directionsOpened).toBe(1)
      expect(result.comparison?.events[0]?.phoneClicked).toBe(1)
      expect(result.comparison?.events[0]?.uniqueVisitors).toBe(1)
    } finally {
      await db
        .delete(barCommercialEvent)
        .where(inArray(barCommercialEvent.barId, [barId, otherBarId]))
      await db
        .delete(subscription)
        .where(inArray(subscription.barId, [barId, otherBarId]))
      await db
        .delete(event)
        .where(inArray(event.id, [firstEventId, secondEventId, foreignEventId]))
      await db.delete(bar).where(inArray(bar.id, [barId, otherBarId]))
      await db
        .delete(user)
        .where(inArray(user.id, [pubUserId, otherPubUserId, fanUserId]))
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

// WEB-117: cada execução deixa uma linha em `analytics_retention_run` — é
// por ela que se sabe se a rotina rodou. Nenhum outro teste grava a tabela
// (os demais chamam `runAnalyticsRetention` direto), então o recorte por
// `started_at` isola as linhas deste.
integrationTest(
  'WEB-117: execução da retenção fica registrada, com sucesso ou falha',
  async () => {
    const [{ db }, { runAndRecordAnalyticsRetention }] = await Promise.all([
      import('@findsports_oficial/db'),
      import('../lib/commercial-analytics/retention')
    ])
    const desde = new Date()

    try {
      const resultado = await runAndRecordAnalyticsRetention({
        trigger: 'cron',
        retentionDays: 395,
        apagarEventosBrutos: false
      })
      // Data inválida quebra antes do SQL: basta para exercitar a falha.
      await expect(
        runAndRecordAnalyticsRetention({
          trigger: 'admin',
          retentionDays: 30,
          apagarEventosBrutos: false,
          agora: new Date(Number.NaN)
        })
      ).rejects.toThrow()

      const [sucesso, falha, ...resto] = await db
        .select()
        .from(analyticsRetentionRun)
        .where(gte(analyticsRetentionRun.startedAt, desde))
        .orderBy(analyticsRetentionRun.startedAt)
      expect(resto).toHaveLength(0)
      expect(sucesso).toMatchObject({
        trigger: 'cron',
        retentionDays: 395,
        ok: true,
        diasFinalizados: resultado.diasFinalizados,
        eventosPodaveis: resultado.eventosPodaveis,
        eventosApagados: 0,
        error: null
      })
      expect(falha).toMatchObject({
        trigger: 'admin',
        retentionDays: 30,
        ok: false,
        diasFinalizados: null
      })
      expect(falha?.error).toBeTruthy()
    } finally {
      await db
        .delete(analyticsRetentionRun)
        .where(gte(analyticsRetentionRun.startedAt, desde))
    }
  }
)

integrationTest(
  'trial vencido não mantém as analytics do plano contratado',
  async () => {
    const ontem = new Date(Date.now() - 24 * 3_600_000)
    const vencido = await seedBar('elite', 'trialing', ontem)
    const vigente = await seedBar('elite', 'trialing', inAMonth())
    try {
      const doVencido =
        await vencido.owner.commercialAnalytics.getMyEntitlements()
      const doVigente =
        await vigente.owner.commercialAnalytics.getMyEntitlements()
      expect(doVencido.plan).toBe('starter')
      expect(doVigente.plan).toBe('elite')
    } finally {
      await vencido.cleanup()
      await vigente.cleanup()
    }
  }
)

// O dia da semana do jogo é o de Brasília: o de sábado às 22h (domingo no
// UTC) se compara com os sábados. Antes, `starts_at AT TIME ZONE` lia a
// coluna UTC como hora de Brasília e o jogo das 21h–23h59 caía no dia seguinte.
integrationTest(
  'comparação por dia da semana usa o dia de Brasília do jogo',
  async () => {
    const seed = await seedBar('elite', 'active', inAMonth())
    const saturdayNight = new Date('2026-09-13T01:00:00.000Z') // sáb 12/09, 22h
    const wednesday = new Date('2026-09-16T23:00:00.000Z') // qua 16/09, 20h
    const pastSaturday = new Date('2026-08-15T18:00:00.000Z') // sáb 15/08, 15h
    try {
      const current = await seed.seedGame({ startsAt: saturdayNight })
      const other = await seed.seedGame({ startsAt: wednesday })
      const past = await seed.seedGame({ startsAt: pastSaturday })
      await seed.db.insert(barCommercialEvent).values(
        [
          [current, saturdayNight],
          [other, wednesday],
          [past, pastSaturday]
        ].map(([eventId, at]) => ({
          id: crypto.randomUUID(),
          barId: seed.barId,
          actorUserId: seed.fanId,
          type: 'profile_view' as const,
          sourceEventId: eventId as string,
          sourceEventChampionship: 'Campeonato de integração',
          sourceEventStartsAt: at as Date,
          occurredAt: at as Date,
          commercialDay: brasiliaDay(at as Date)
        }))
      )

      const result = await seed.owner.commercialAnalytics.getMyEventAnalytics({
        from: '2026-09-01',
        to: '2026-09-30',
        comparisonTarget: { type: 'event_to_bar', eventId: current }
      })

      const weekdays = result.comparison?.benchmarks
        ?.filter((item) => item.scope === 'weekday')
        .map((item) => item.weekday)
      expect(weekdays?.length).toBeGreaterThan(0)
      expect(new Set(weekdays)).toEqual(new Set([6]))
    } finally {
      await seed.db
        .delete(barCommercialEvent)
        .where(eq(barCommercialEvent.barId, seed.barId))
      await seed.cleanup()
    }
  }
)

// O `pg` manda `Date` no fuso do processo ("…23:59:59.999-03:00"), e o
// Postgres, ao comparar com `timestamp` sem fuso, descarta o deslocamento:
// numa máquina em Brasília o fim do dia virava 20:59 UTC e o jogo das 21h
// sumia do período. No Worker e no CI (UTC) o erro não aparece.
integrationTest(
  'jogo da noite entra no período com o processo no fuso de Brasília',
  async () => {
    const tz = process.env.TZ
    process.env.TZ = 'America/Sao_Paulo'
    const seed = await seedBar('elite', 'active', inAMonth())
    try {
      const noite = await seed.seedGame({
        startsAt: new Date('2026-09-17T00:30:00.000Z') // qua 16/09, 21h30
      })
      const result = await seed.owner.commercialAnalytics.getMyEventAnalytics({
        from: '2026-09-16',
        to: '2026-09-16'
      })
      expect(result.events.map((item) => item.eventId)).toEqual([noite])
    } finally {
      if (tz === undefined) delete process.env.TZ
      else process.env.TZ = tz
      await seed.cleanup()
    }
  }
)

// WEB-449: a série diária é de todos os planos. O Starter não vê os canais um
// a um, então os contatos chegam somados, como o `highIntentActions`.
integrationTest(
  'WEB-449: Starter recebe a série diária com os contatos somados',
  async () => {
    const seed = await seedBar('starter', 'active', inAMonth())
    const at = new Date(Date.now() - 60_000)
    try {
      await seed.db.insert(barCommercialEvent).values(
        (['profile_view', 'whatsapp_opened', 'directions_opened'] as const).map(
          (type) => ({
            barId: seed.barId,
            actorUserId: seed.fanId,
            type,
            occurredAt: at,
            commercialDay: brasiliaDay(at)
          })
        )
      )
      const hoje = brasiliaDay(at)
      const overview =
        await seed.owner.commercialAnalytics.getMyAnalyticsOverview({
          from: brasiliaDay(at, -29),
          to: hoje
        })
      expect(overview.whatsappOpened).toBeNull()
      expect(overview.dailyProfileViews).toHaveLength(30)
      expect(
        overview.dailyProfileViews.find((p) => p.date === hoje)?.value
      ).toBe(1)
      expect(
        overview.dailyHighIntentActions.find((p) => p.date === hoje)?.value
      ).toBe(2)
    } finally {
      await seed.cleanup()
    }
  }
)

integrationTest(
  'WEB-449: interesse de hoje contra o normal do mesmo dia da semana',
  async () => {
    const now = new Date()
    const seed = await seedBar('starter', 'active', inAMonth(), {
      createdAt: new Date(now.getTime() - 60 * 24 * 3_600_000)
    })
    const fans = Array.from({ length: 3 }, () => crypto.randomUUID())
    await seed.db.insert(user).values(
      fans.map((id) => ({
        id,
        name: 'Torcedor de integração',
        email: `${id}@integration.invalid`,
        emailVerified: true,
        role: 'fan' as const,
        onboardingCompleted: true
      }))
    )
    const hoje = brasiliaDay(now)
    const inicio = brasiliaDayStart(hoje).getTime()
    const passo = Math.min(1000, (now.getTime() - inicio) / 2)
    const semana = (k: number) => inicio - k * 7 * 24 * 3_600_000 + passo
    const [a, b, c] = fans as [string, string, string]
    // Hoje 3 pessoas; nas quatro semanas antes, 2, 2, 1 e 1 (normal 1,5).
    const interesse: [number, string][] = [
      [semana(0), a],
      [semana(0), b],
      [semana(0), c],
      [semana(1), a],
      [semana(1), b],
      [semana(2), a],
      [semana(2), c],
      [semana(3), b],
      [semana(4), c],
      // Fora da janela: a véspera da semana passada não conta.
      [semana(1) - 2 * passo, c]
    ]
    try {
      await seed.db.insert(barCommercialEvent).values([
        ...interesse.map(([ms, actor]) => ({
          barId: seed.barId,
          actorUserId: actor,
          type: 'whatsapp_opened' as const,
          occurredAt: new Date(ms),
          commercialDay: brasiliaDay(ms)
        })),
        // Abrir o perfil não é interesse.
        {
          barId: seed.barId,
          actorUserId: seed.fanId,
          type: 'profile_view' as const,
          occurredAt: new Date(semana(1)),
          commercialDay: brasiliaDay(semana(1))
        }
      ])

      expect(
        await seed.owner.commercialAnalytics.getMyWeekdayInterest({
          day: hoje
        })
      ).toEqual({
        day: hoje,
        interestedPeople: 3,
        normal: 1.5,
        changePercent: 100,
        weeks: 4
      })
      const amanha = refusal(
        seed.owner.commercialAnalytics.getMyWeekdayInterest({
          day: brasiliaDay(now, 1)
        })
      )
      expect((await amanha).code).toBe('BAD_REQUEST')
      // Quatro semanas antes de três dias atrás passam dos 30 do Starter.
      const antigo = refusal(
        seed.owner.commercialAnalytics.getMyWeekdayInterest({
          day: brasiliaDay(now, -3)
        })
      )
      expect((await antigo).code).toBe('FORBIDDEN')
    } finally {
      await seed.db.delete(user).where(inArray(user.id, fans))
      await seed.cleanup()
    }
  }
)
