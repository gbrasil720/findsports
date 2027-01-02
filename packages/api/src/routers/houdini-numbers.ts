import { paysWith, pixMonthlyReais } from '@findsports_oficial/auth/stripe-plan'
import { db, eq, type SQL, sql } from '@findsports_oficial/db'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  brasiliaDaySql,
  brasiliaDayStartSql,
  brasiliaTodaySql,
  utcNowSql
} from '@findsports_oficial/db/event-window-sql'
import { barCommercialDailyRollup } from '@findsports_oficial/db/schema/analytics'
import { attendance } from '@findsports_oficial/db/schema/attendance'
import {
  session,
  stripeSubscription,
  user
} from '@findsports_oficial/db/schema/auth'
import { signupOrigin } from '@findsports_oficial/db/schema/marketing'
import {
  bar,
  event,
  subscription
} from '@findsports_oficial/db/schema/platform'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { visit } from '../lib/visits'

/*
 * Números da Onside inteira (redesign do Houdini, 03/12/2026): o gráfico do
 * Desempenho do bar, mas de todos. Tudo sai do banco, sem estimativa.
 */

export const NUMBER_PERIODS = [7, 30, 90, 365] as const

/** Coluna `timestamptz` como o `timestamp` UTC que as regras do relógio leem. */
const utc = (column: Parameters<typeof sql>[1]) =>
  sql`(${column} AT TIME ZONE 'UTC')`

type Daily = { day: string; n: number }

/** Os `days` dias de Brasília até hoje, com zero onde não houve nada. */
export function fillDays(rows: Daily[], days: number, now = new Date()) {
  const byDay = new Map(rows.map((row) => [String(row.day), row.n]))
  return Array.from({ length: days }, (_, i) => {
    const day = brasiliaDay(now, i - days + 1)
    return { day, n: byDay.get(day) ?? 0 }
  })
}

/** Contagem por dia de Brasília de `ts`, desde `start` (UTC). */
function perDay(
  ts: SQL,
  from: Parameters<typeof sql>[1],
  start: SQL,
  where?: SQL
) {
  const day = brasiliaDaySql(ts)
  return (
    db
      .select({ day: sql<string>`${day}::text`, n: sql<number>`count(*)::int` })
      .from(sql`${from}`)
      .where(sql`${ts} >= ${start}${where ? sql` AND ${where}` : sql``}`)
      // Pela posição: a expressão do dia leva o fuso como parâmetro, e o
      // Postgres não reconhece a repetida no GROUP BY como a mesma.
      .groupBy(sql`1`)
  )
}

/** Assinatura paga: ativa e contratada no Stripe ou no Pix (teste não conta). */
export const isPaying = sql`${subscription.status} = 'active' AND ${subscription.externalSubscriptionId} IS NOT NULL`

/** As colunas de `subscription` que `mrrOf` lê. */
export const payingColumns = {
  plan: subscription.plan,
  provider: subscription.provider,
  discount: subscription.monthlyDiscountReais,
  pixInterval: subscription.billingInterval,
  // Uma linha por assinatura: o plugin pode gravar a mesma
  // assinatura do Stripe duas vezes (eventos simultâneos).
  cardInterval: sql<string | null>`${sql`(
    select ${stripeSubscription.billingInterval} from ${stripeSubscription}
    where ${stripeSubscription.stripeSubscriptionId} = ${subscription.externalSubscriptionId}
      and ${stripeSubscription.billingInterval} is not null
    limit 1
  )`}`
}

type Paying = {
  plan: 'starter' | 'pro' | 'elite'
  provider: 'stripe' | 'abacatepay' | 'app_store' | null
  discount: number | null
  pixInterval: 'month' | 'year'
  cardInterval: string | null
}

/** Intervalo cobrado: o do plugin do Stripe, senão o da linha da assinatura. */
export const intervalOf = (row: Paying) =>
  row.provider === 'abacatepay'
    ? row.pixInterval
    : (row.cardInterval ?? row.pixInterval)

/**
 * O que a assinatura paga por mês, em reais: no anual, o ano em 12, menos o
 * desconto gravado da fatura (no cartão, a soma dos cupons: fundador é 28 no
 * mensal e 280 no anual, e outro cupom desconta o que vale).
 */
export function mrrOf(row: Paying) {
  return pixMonthlyReais(
    row.plan,
    row.discount ?? 0,
    intervalOf(row) === 'year'
  )
}

/** "sao paulo|sp": a mesma cidade no perfil do torcedor e no bar. */
const cityKey = (name: string, uf: string | null) =>
  `${name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()}|${(uf ?? '').toLowerCase()}`

// ponytail: as 10 cidades com mais torcedores; o resto não aparece.
const CITY_LIMIT = 10

export const houdiniNumbersRouter = router({
  overview: adminProcedure
    .input(
      z.object({
        days: z
          .number()
          .int()
          .refine((d) => (NUMBER_PERIODS as readonly number[]).includes(d))
          .default(30)
      })
    )
    .query(async ({ input }) => {
      const { days } = input
      const start = brasiliaDayStartSql(brasiliaTodaySql(), 1 - days)
      const weekAgo = sql`${utcNowSql()} - interval '7 days'`
      const isFan = sql`${user.role} = 'fan'`

      const [
        [fans],
        [active],
        newFans,
        newBars,
        attendances,
        visits,
        interest,
        origins,
        [funnel],
        paying,
        fanCities,
        barCities
      ] = await Promise.all([
        db
          .select({
            total: sql<number>`count(*)::int`,
            novos: sql<number>`(count(*) filter (where ${user.createdAt} >= ${start}))::int`,
            onboarded: sql<number>`(count(*) filter (where ${user.onboardingCompleted}))::int`
          })
          .from(user)
          .where(isFan),
        // Ativo: sessão usada nos últimos 7 dias (o better-auth regrava o
        // `updated_at` quando renova a sessão).
        db
          .select({ n: sql<number>`count(distinct ${session.userId})::int` })
          .from(session)
          .innerJoin(user, eq(user.id, session.userId))
          .where(sql`${isFan} AND ${session.updatedAt} >= ${weekAgo}`),
        perDay(sql`${user.createdAt}`, user, start, isFan),
        perDay(sql`${bar.createdAt}`, bar, start),
        perDay(utc(attendance.createdAt), attendance, start),
        perDay(utc(visit.visitedAt), visit, start),
        // Interesse pelo consolidado diário: o evento bruto sai pela retenção.
        db
          .select({
            day: sql<string>`${barCommercialDailyRollup.commercialDay}::text`,
            n: sql<number>`sum(${barCommercialDailyRollup.highIntentActions})::int`
          })
          .from(barCommercialDailyRollup)
          .where(
            sql`${barCommercialDailyRollup.commercialDay} >= ${brasiliaTodaySql()} - ${days - 1}::int`
          )
          .groupBy(barCommercialDailyRollup.commercialDay),
        // De onde vieram os torcedores novos: sem etiqueta é direto.
        db
          .select({
            source: signupOrigin.source,
            campaign: signupOrigin.campaign,
            landingPath: sql<string | null>`min(${signupOrigin.landingPath})`,
            n: sql<number>`count(*)::int`
          })
          .from(user)
          .leftJoin(signupOrigin, eq(signupOrigin.userId, user.id))
          .where(sql`${isFan} AND ${user.createdAt} >= ${start}`)
          .groupBy(signupOrigin.source, signupOrigin.campaign)
          .orderBy(sql`count(*) DESC`)
          .limit(6),
        // Do cadastro ao pagamento, dos bares criados no período.
        db
          .select({
            created: sql<number>`count(*)::int`,
            live: sql<number>`(count(*) filter (where ${bar.isActive} OR ${subscription.id} IS NOT NULL))::int`,
            published: sql<number>`(count(*) filter (where exists (
              select 1 from ${event} where ${event.barId} = ${bar.id} and ${event.publishedAt} is not null
            )))::int`,
            chosePlan: sql<number>`(count(*) filter (where ${bar.trialPlanChosenAt} is not null or ${subscription.externalSubscriptionId} is not null))::int`,
            paying: sql<number>`(count(*) filter (where ${subscription.status} = 'active' and ${subscription.externalSubscriptionId} is not null))::int`
          })
          .from(bar)
          .leftJoin(subscription, eq(subscription.barId, bar.id))
          .where(sql`${bar.createdAt} >= ${start}`),
        db.select(payingColumns).from(subscription).where(isPaying),
        db
          .select({
            name: user.searchCityName,
            uf: user.searchCityUf,
            n: sql<number>`count(*)::int`
          })
          .from(user)
          .where(sql`${isFan} AND ${user.searchCityName} IS NOT NULL`)
          .groupBy(user.searchCityName, user.searchCityUf),
        db
          .select({
            name: bar.city,
            uf: bar.uf,
            bars: sql<number>`(count(*) filter (where ${bar.isActive}))::int`,
            // Subconsulta num `sql` próprio: no select de uma tabela só o
            // Drizzle tira o nome da tabela das colunas do campo, e
            // `bar_id = id` viraria `event.bar_id = event.id`.
            games: sql<number>`coalesce(sum(${sql`(
              select count(*) from ${event}
              where ${event.barId} = ${bar.id} and ${event.publishedAt} is not null
                and ${event.startsAt} >= ${brasiliaDayStartSql(brasiliaTodaySql(), -29)}
                and ${event.startsAt} < ${brasiliaDayStartSql(brasiliaTodaySql(), 1)}
            )`}), 0)::int`
          })
          .from(bar)
          .groupBy(bar.city, bar.uf)
      ])

      const cities = new Map<
        string,
        {
          name: string
          uf: string | null
          fans: number
          bars: number
          games: number
        }
      >()
      for (const c of fanCities) {
        if (!c.name) continue
        const key = cityKey(c.name, c.uf)
        const row = cities.get(key) ?? {
          name: c.name,
          uf: c.uf,
          fans: 0,
          bars: 0,
          games: 0
        }
        row.fans += c.n
        cities.set(key, row)
      }
      for (const c of barCities) {
        const key = cityKey(c.name, c.uf)
        const row = cities.get(key) ?? {
          name: c.name,
          uf: c.uf,
          fans: 0,
          bars: 0,
          games: 0
        }
        row.bars += c.bars
        row.games += c.games
        cities.set(key, row)
      }

      const mrr = paying.map(mrrOf)
      return {
        days,
        fans: {
          total: fans?.total ?? 0,
          novos: fans?.novos ?? 0,
          active: active?.n ?? 0,
          onboarded: fans?.onboarded ?? 0
        },
        series: {
          fans: fillDays(newFans, days),
          bars: fillDays(newBars, days),
          attendances: fillDays(attendances, days),
          visits: fillDays(visits, days),
          interest: fillDays(interest, days)
        },
        origins,
        funnel: {
          created: funnel?.created ?? 0,
          live: funnel?.live ?? 0,
          published: funnel?.published ?? 0,
          chosePlan: funnel?.chosePlan ?? 0,
          paying: funnel?.paying ?? 0
        },
        // ponytail: só a receita de hoje; o histórico por mês pede uma foto
        // mensal gravada (as assinaturas encerradas no Pix não deixam data).
        revenue: {
          monthly: Math.round(mrr.reduce((a, b) => a + b, 0)),
          card: paying.filter((p) => paysWith(p.provider) === 'cartão').length,
          pix: paying.filter((p) => p.provider === 'abacatepay').length,
          appStore: paying.filter((p) => p.provider === 'app_store').length,
          annual: paying.filter((p) => intervalOf(p) === 'year').length,
          byPlan: (['starter', 'pro', 'elite'] as const).map((plan) => ({
            plan,
            count: paying.filter((p) => p.plan === plan).length,
            monthly: Math.round(
              paying
                .filter((p) => p.plan === plan)
                .reduce((a, p) => a + mrrOf(p), 0)
            )
          }))
        },
        cities: [...cities.values()]
          .sort((a, b) => b.fans - a.fans || b.bars - a.bars)
          .slice(0, CITY_LIMIT)
      }
    })
})
