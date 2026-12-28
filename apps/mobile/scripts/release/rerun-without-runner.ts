/*
 * Relança a run do TestFlight que morreu porque o GitHub não entregou máquina
 * (`xcode-27`), até ela passar. Qualquer outro motivo fica vermelho e parado.
 *
 *   GH_REPO=gbrasil720/findsports \
 *     bun apps/mobile/scripts/release/rerun-without-runner.ts <id da run>
 *
 * Um processo só, que espera a run, em vez de um evento por tentativa: não
 * depende de o `workflow_run` disparar de novo para o que o GITHUB_TOKEN relança.
 */
import { $ } from 'bun'

const POLL_MS = 60_000
/** Respiro antes de voltar para a fila. */
const PAUSE_MS = 5 * 60_000
const MAX_ATTEMPTS = 12

type Run = { status: string; conclusion: string | null; run_attempt: number }

/** `failures`: as anotações de cada job que não passou, um item por job. */
export function decide(
  run: Run,
  failures: string[][],
  newest: boolean
): 'wait' | 'done' | 'rerun' | 'give-up' {
  if (run.status !== 'completed') return 'wait'
  // Run mais nova já leva este código, e relançar esta a cancelaria.
  if (run.conclusion === 'success' || !newest) return 'done'
  const noRunner =
    failures.length > 0 &&
    failures.every((notes) =>
      notes.some((note) => note.includes('not acquired by Runner'))
    )
  if (!noRunner) return 'done'
  return run.run_attempt < MAX_ATTEMPTS ? 'rerun' : 'give-up'
}

async function read(id: string) {
  const base = `repos/{owner}/{repo}/actions`
  const run = (await $`gh api ${`${base}/runs/${id}`}`.json()) as Run & {
    workflow_id: number
  }
  const latest = (
    await $`gh api ${`${base}/workflows/${run.workflow_id}/runs?per_page=1`} -q ${'.workflow_runs[0].id'}`.text()
  ).trim()
  const jobs = (
    (await $`gh api ${`${base}/runs/${id}/attempts/${run.run_attempt}/jobs`}`.json()) as {
      jobs: { id: number; conclusion: string | null }[]
    }
  ).jobs.filter(
    (j) => j.conclusion === 'failure' || j.conclusion === 'cancelled'
  )
  const failures = await Promise.all(
    jobs.map(async (job) => {
      const notes =
        (await $`gh api ${`repos/{owner}/{repo}/check-runs/${job.id}/annotations`}`.json()) as {
          message: string
        }[]
      return notes.map((n) => n.message)
    })
  )
  return { run, action: decide(run, failures, latest === id) }
}

if (import.meta.main) {
  const id = process.argv[2]
  if (!id) throw new Error('uso: rerun-without-runner.ts <id da run>')
  for (;;) {
    // API fora do ar por um instante vale como "ainda não".
    const state = await read(id).catch((error) => {
      console.warn(`não deu para ler a run: ${error}`)
      return undefined
    })
    if (state?.action === 'done') {
      console.log(`nada a relançar: ${state.run.conclusion}`)
      process.exit(0)
    }
    if (state?.action === 'give-up') {
      console.error(`sem máquina em ${MAX_ATTEMPTS} tentativas seguidas`)
      process.exit(1)
    }
    if (state?.action === 'rerun') {
      console.log(`tentativa ${state.run.run_attempt} sem máquina`)
      await Bun.sleep(PAUSE_MS)
      // Relê: na pausa pode ter entrado um merge novo ou alguém relançado à mão.
      const again = await read(id).catch(() => undefined)
      if (again?.action === 'rerun')
        await $`gh run rerun ${id} --failed`.nothrow()
    }
    await Bun.sleep(POLL_MS)
  }
}
