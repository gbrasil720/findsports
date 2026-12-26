import { and, db, eq, sql } from '@findsports_oficial/db'
import { jobRun } from '@findsports_oficial/db/schema/houdini'
import { captureException, captureMessage } from '@sentry/core'

import { closeStaleRuns } from './ai/stale-runs'
import { reconcileBarPlans } from './bar-plan-sync'
import { runScheduledAnalyticsRetention } from './commercial-analytics/retention'

/**
 * As rotinas do cron diário (WEB-389). O Bastidores do Houdini lê o rastro
 * delas em `job_run` e roda qualquer uma na hora pelo mesmo caminho.
 */
export const JOB_NAMES = [
  'bar_plans',
  'analytics_retention',
  'ai_stale_runs',
  'bar_notices',
  'area_alerts',
  'weekly_games',
  'media_cleanup'
] as const
export type JobName = (typeof JOB_NAMES)[number]
export type JobTrigger = 'cron' | 'houdini'

const JOBS: Record<JobName, (trigger: JobTrigger) => Promise<unknown>> = {
  bar_plans: () => reconcileBarPlans(),
  // `analytics_retention_run` tem o próprio registro, que chama de `admin`
  // quem não é o cron.
  analytics_retention: (trigger) =>
    runScheduledAnalyticsRetention(trigger === 'cron' ? 'cron' : 'admin'),
  // Execução da IA presa em `running` (WEB-430).
  ai_stale_runs: () => closeStaleRuns(),
  // Resumo da semana e grade vazia por e-mail (WEB-441). Roda todo dia e só
  // manda às segundas, depois dos planos: o resumo lê `bar.plan` em dia.
  // Importado aqui dentro: o `worker.ts` carrega este arquivo na subida, e
  // `bar-notices` puxa `env/server`, que valida as variáveis ao ser
  // importado. No Worker elas não existem nesse momento, e ele não sobe.
  // Também o lembrete do Pix escolhido no teste e o aviso do fim do teste
  // sem contratação (PRO-7), que saem em qualquer dia.
  bar_notices: async () => {
    const notices = await import('./bar-notices')
    const results = await Promise.allSettled([
      notices.sendWeeklyBarNotices(),
      notices.sendPixTrialReminders(),
      notices.sendTrialEndNotices()
    ])
    // As falhas vão juntas ao `job_run`, nenhuma esconde a outra.
    const failures = results
      .filter((r) => r.status === 'rejected')
      .map((r) => {
        const reason = (r as PromiseRejectedResult).reason
        return reason instanceof Error ? reason.message : String(reason)
      })
    if (failures.length) throw new Error(failures.join(' | '))
    return Object.assign(
      {},
      ...results.map((r) => (r as PromiseFulfilledResult<object>).value)
    )
  },
  // O "Avisar quando tiver" do Explorar que não saiu na hora (WEB-578):
  // faltou cota de e-mail ou o provedor falhou. Importado aqui dentro pelo
  // mesmo motivo do `bar_notices`.
  area_alerts: async () => (await import('./area-alerts')).retryAreaAlerts(),
  // Jogos da semana com onde passa (WEB-433): monta aos domingos a
  // semana que começa, procura o canal que faltou às quintas, nos outros dias
  // não faz nada. Importado aqui dentro pelo mesmo motivo do `bar_notices`.
  weekly_games: async (trigger) =>
    (await import('./weekly-games/catalog')).runWeeklyGames(
      trigger === 'cron' ? 'cron' : 'houdini'
    ),
  // Arquivo assinado há mais de 24 h que nunca virou foto do bar nem avatar
  // sai do bucket. Importado aqui dentro pelo mesmo motivo do `bar_notices`.
  media_cleanup: async () =>
    (
      await import('@findsports_oficial/auth/media-upload-record')
    ).cleanupPendingMedia()
}

/**
 * Roda `fn` e grava a execução, com sucesso ou falha. A falha é relançada:
 * o cron precisa dela para marcar a invocação como falha. Se o próprio
 * registro da falha falhar, vai ao log e o erro original segue.
 */
export async function recordJobRun<T>(
  job: JobName,
  trigger: JobTrigger,
  fn: () => Promise<T>
): Promise<T> {
  const startedAt = new Date()
  let result: T
  try {
    result = await fn()
  } catch (error) {
    // Aqui, e não no `scheduled()`: lá só chega o erro da última rotina que
    // falhou, e a fila engole o dela.
    captureException(error, { tags: { job, trigger } })
    const message = error instanceof Error ? error.message : String(error)
    await db
      .insert(jobRun)
      .values({ job, trigger, startedAt, ok: false, error: message })
      .catch((recordError: unknown) =>
        console.error(
          JSON.stringify({
            evt: 'job_run_record_failed',
            job,
            message:
              recordError instanceof Error
                ? recordError.message
                : String(recordError)
          })
        )
      )
    throw error
  }
  await db
    .insert(jobRun)
    .values({ job, trigger, startedAt, ok: true, result: result ?? null })
  if (ranWithErrors({ ok: true, startedAt, result }))
    captureMessage(`Rotina ${job} rodou com erros`, {
      level: 'warning',
      tags: { job, trigger },
      extra: { result }
    })
  return result
}

export function runJob(job: JobName, trigger: JobTrigger) {
  return recordJobRun(job, trigger, () => JOBS[job](trigger))
}

/**
 * O que o `scheduled()` do Worker roda. Os `finally` garantem que uma falha
 * numa rotina não pule as seguintes, e a falha ainda marca a invocação.
 */
export async function runScheduledJobs() {
  try {
    await runJob('bar_plans', 'cron')
  } finally {
    try {
      await runJob('analytics_retention', 'cron')
    } finally {
      try {
        await runJob('ai_stale_runs', 'cron')
      } finally {
        // O catálogo da semana antes do resumo da segunda, que leva os
        // jogos da semana pra você (WEB-433).
        try {
          await runJob('weekly_games', 'cron')
        } finally {
          try {
            await runJob('bar_notices', 'cron')
          } finally {
            // Depois dos avisos dos bares, que dividem a cota do dia com eles.
            try {
              await runJob('area_alerts', 'cron')
            } finally {
              await runJob('media_cleanup', 'cron')
            }
          }
        }
      }
    }
  }
}

export type Health = 'ok' | 'warn' | 'bad'

/** A execução mais recente de uma rotina, ou nada se ela nunca rodou. */
export async function lastJobRun(job: JobName) {
  const [row] = await db
    .select()
    .from(jobRun)
    .where(eq(jobRun.job, job))
    .orderBy(sql`${jobRun.startedAt} DESC`)
    .limit(1)
  return row ?? null
}

/**
 * A última execução que trabalhou: sem as do cron diário que só dizem
 * `skipped` (fora do dia, chave desligada). Sem isso, a falha de segunda some
 * atrás do "fora do dia" de terça.
 */
export async function lastJobWork(job: JobName) {
  const [row] = await db
    .select()
    .from(jobRun)
    .where(
      and(
        eq(jobRun.job, job),
        sql`(${jobRun.result} IS NULL OR NOT (${jobRun.result} ? 'skipped'))`
      )
    )
    .orderBy(sql`${jobRun.startedAt} DESC`)
    .limit(1)
  return row ?? null
}

/** Um dia e duas horas de folga: o cron atrasado não acende o alerta. */
const STALE_AFTER_MS = 26 * 60 * 60 * 1000

type RunLike = { ok: boolean; startedAt: Date; result?: unknown }

/**
 * Rodou sem lançar erro, mas não fez o que devia: anotou erros no caminho
 * (`result.errors`) ou buscou e o modelo não leu nada (`searches` > 0 e
 * `extractions` 0, os jogos da semana de 30/11/2026, 0 de 30 páginas).
 */
export function ranWithErrors(run: RunLike | null) {
  if (!run?.ok) return false
  const result = (run.result ?? {}) as {
    errors?: unknown
    searches?: unknown
    extractions?: unknown
  }
  if (Array.isArray(result.errors) && result.errors.length) return true
  return (
    typeof result.searches === 'number' &&
    result.searches > 0 &&
    result.extractions === 0
  )
}

export type RunOutcome = 'ok' | 'errors' | 'skipped' | 'failed'

/** Como uma execução aparece nas barrinhas do Bastidores. */
export function runOutcome(run: RunLike): RunOutcome {
  if (!run.ok) return 'failed'
  if (ranWithErrors(run)) return 'errors'
  const result = run.result as { skipped?: unknown } | null | undefined
  return result && typeof result === 'object' && 'skipped' in result
    ? 'skipped'
    : 'ok'
}

/** Quantas execuções o Bastidores mostra em barrinhas, por rotina. */
export const RECENT_RUNS = 14

/** As últimas `RECENT_RUNS` execuções de cada rotina, da mais nova à mais velha. */
export async function recentJobRuns() {
  const { rows } = await db.execute<{
    id: string
    job: string
    trigger: JobTrigger
    started_at: string
    finished_at: string
    ok: boolean
    result: unknown
    error: string | null
  }>(sql`
    SELECT id, job, trigger, started_at, finished_at, ok, result, error
    FROM (
      SELECT *, row_number() OVER (PARTITION BY job ORDER BY started_at DESC, finished_at DESC) AS n
      FROM job_run
    ) r
    WHERE n <= ${RECENT_RUNS}
    ORDER BY job, started_at DESC, finished_at DESC
  `)
  const byJob = new Map<string, ReturnType<typeof toRun>[]>()
  function toRun(r: (typeof rows)[number]) {
    const run = {
      id: r.id,
      trigger: r.trigger,
      startedAt: new Date(r.started_at),
      finishedAt: new Date(r.finished_at),
      ok: r.ok,
      result: r.result,
      error: r.error
    }
    return { ...run, outcome: runOutcome(run) }
  }
  for (const r of rows) {
    const list = byJob.get(r.job) ?? []
    list.push(toRun(r))
    byJob.set(r.job, list)
  }
  return byJob
}

/**
 * Situação de uma rotina no Bastidores: a última execução que trabalhou com
 * erro = falhou; rodou com erros anotados = atenção; nenhuma execução nas
 * últimas 26 h (ou nunca) = atenção; senão, em ordem.
 */
export function jobHealth(
  lastRun: RunLike | null,
  now = new Date(),
  lastWork: RunLike | null = lastRun
): Health {
  if ((lastRun && !lastRun.ok) || (lastWork && !lastWork.ok)) return 'bad'
  if (!lastRun || now.getTime() - lastRun.startedAt.getTime() > STALE_AFTER_MS)
    return 'warn'
  if (ranWithErrors(lastWork)) return 'warn'
  return 'ok'
}

/**
 * Próxima execução do cron `0 4 * * *` do wrangler.jsonc: 04:00 UTC, que é
 * 01:00 em São Paulo.
 */
export function nextScheduledRun(now = new Date()) {
  const next = new Date(now)
  next.setUTCHours(4, 0, 0, 0)
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1)
  return next
}
