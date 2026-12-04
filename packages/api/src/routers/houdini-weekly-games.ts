import { db, desc, eq, sql } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { brasiliaDayStart } from '@findsports_oficial/db/event-window'
import { aiRun } from '@findsports_oficial/db/schema/ai'
import { jobRun } from '@findsports_oficial/db/schema/houdini'
import {
  type WeeklyGameSource,
  weeklyGame
} from '@findsports_oficial/db/schema/weekly-games'
import { env } from '@findsports_oficial/env/server'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { adminProcedure, router } from '../index'
import { brasiliaWindows } from '../lib/ai/limits'
import { getAppConfig } from '../lib/app-config'
import { sameGame } from '../lib/game-suggestions/catalog'
import { runOutcome } from '../lib/jobs'
import { utcIso } from '../lib/utc-timestamp'
import type {
  ChampionshipRun,
  WeeklyGamesResult
} from '../lib/weekly-games/catalog'
import { brasiliaWeekOf } from '../lib/weekly-games/merge'

/** Bares no ar que já publicaram cada jogo da semana (mesma junção das sugestões). */
async function barsPublished(weekStart: string) {
  const { rows } = await db.execute<{ id: string; bars: number }>(sql`
    SELECT w.id, (
      SELECT count(DISTINCT e.bar_id)::int
      FROM event e
      JOIN bar b ON b.id = e.bar_id
      WHERE b.is_active AND e.published_at IS NOT NULL AND ${sameGame}
    ) AS bars
    FROM weekly_game w
    WHERE w.week_start = ${weekStart}
  `)
  return new Map(rows.map((r) => [r.id, r.bars]))
}

type RunResult = Partial<Extract<WeeklyGamesResult, { mode: string }>> & {
  skipped?: string
}

/*
 * A tela "Jogos da semana" do Houdini (WEB-433): o catálogo da semana como a
 * rotina gravou, com as fontes, e o gasto do mês contra o teto. Rodar e mudar
 * o teto vão pelo Bastidores (`bastidores.run`) e pelos Feitiços
 * (`weekly_games.config`), que escrevem no Grimório. Conferir o canal de um
 * jogo é daqui (`confirmChannels`).
 */
export const houdiniWeeklyGamesRouter = router({
  overview: adminProcedure.query(async () => {
    const now = new Date()
    const week = brasiliaWeekOf(now)
    const window = brasiliaWindows(now)
    const [config, games, bars, spent, runs] = await Promise.all([
      getAppConfig('weekly_games.config'),
      db
        .select()
        .from(weeklyGame)
        .where(eq(weeklyGame.weekStart, week.monday))
        .orderBy(weeklyGame.startsAt, weeklyGame.title),
      barsPublished(week.monday),
      db
        .select({ usd: sql<number>`coalesce(sum(${aiRun.costUsd}), 0)::float` })
        .from(aiRun)
        .where(
          sql`${aiRun.feature} = 'weekly_games' AND ${aiRun.createdAt} >= ${window.monthStart} AND ${aiRun.createdAt} < ${window.nextMonth}`
        ),
      // As execuções que trabalharam neste mês e nesta semana (o "fora do
      // dia" do cron não diz nada).
      db
        .select()
        .from(jobRun)
        .where(
          sql`${jobRun.job} = 'weekly_games' AND ${jobRun.startedAt} >= ${new Date(Math.min(window.monthStart.getTime(), brasiliaDayStart(week.monday).getTime()))} AND (${jobRun.result} IS NULL OR NOT (${jobRun.result} ? 'skipped'))`
        )
        .orderBy(desc(jobRun.startedAt))
        .limit(20)
    ])
    // Campeonatos: a montagem mais recente desta semana. Execução antiga, de
    // antes do `byChampionship`, não tem a lista.
    const built = runs.find((r) => {
      const result = r.result as RunResult | null
      return (
        r.ok && result?.mode === 'catalog' && result.weekStart === week.monday
      )
    })
    const championships =
      (built?.result as RunResult | undefined)?.byChampionship ?? null
    return {
      weekStart: week.monday,
      weekEnd: week.days[6] ?? week.monday,
      config,
      footballData: Boolean(env.FOOTBALL_DATA_API_KEY),
      monthUsd: Number(spent[0]?.usd ?? 0),
      championships: championships as ChampionshipRun[] | null,
      runs: runs.map((r) => {
        const result = (r.result ?? {}) as RunResult
        return {
          id: r.id,
          trigger: r.trigger,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
          ok: r.ok,
          error: r.error,
          outcome: runOutcome(r),
          mode: result.mode ?? null,
          games: result.games ?? null,
          pages: result.pages ?? null,
          costUsd: result.costUsd ?? null,
          stoppedByBudget: Boolean(result.stoppedByBudget)
        }
      }),
      games: games.map((g) => ({
        id: g.id,
        title: g.title,
        championship: g.championship,
        startsAt: utcIso(g.startsAt),
        channels: g.channels,
        channelConfirmed: g.channelConfirmed,
        matchedTeams: Boolean(g.homeTeamId && g.awayTeamId),
        sources: g.sources,
        bars: bars.get(g.id) ?? 0
      }))
    }
  }),

  /**
   * "Confirmar" (os canais que já estão) e "Trocar canais" (os digitados): o
   * jogo fica conferido, com a fonte `houdini`, e a próxima montagem ou
   * procura de canal não o regrava (`checkedByHand` em `catalog.ts`).
   */
  confirmChannels: adminProcedure
    .input(
      z.object({
        id: z.string().min(1),
        channels: z.array(z.string().trim().min(1).max(40)).min(1).max(8)
      })
    )
    .mutation(async ({ ctx, input }) => {
      const channels = [...new Set(input.channels)]
      return db.transaction(async (tx) => {
        const [game] = await tx
          .select()
          .from(weeklyGame)
          .where(eq(weeklyGame.id, input.id))
          .for('update')
        if (!game)
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Esse jogo não está mais no catálogo.'
          })
        const sources: WeeklyGameSource[] = [
          ...game.sources.filter((s) => s.kind !== 'houdini'),
          {
            kind: 'houdini',
            url: null,
            channels,
            by: ctx.session.user.name,
            at: new Date().toISOString()
          }
        ]
        await tx
          .update(weeklyGame)
          .set({
            channels,
            channelConfirmed: true,
            sources,
            updatedAt: new Date()
          })
          .where(eq(weeklyGame.id, game.id))
        await recordAdminAction(
          {
            kind: 'weekly_game.confirm_channels',
            actorId: ctx.session.user.id,
            actorName: ctx.session.user.name,
            targetType: 'weekly_game',
            targetId: game.id,
            targetLabel: game.title,
            before: {
              channels: game.channels,
              channelConfirmed: game.channelConfirmed
            },
            after: { channels, channelConfirmed: true }
          },
          tx
        )
        return { id: game.id, channels }
      })
    })
})
