/*
 * Envia o .ipa à Apple pelo `altool`, ou só pede a validação dela, com corte por
 * tentativa: ele às vezes fica preso sem terminar.
 *
 *   ASC_KEY_ID=… ASC_ISSUER_ID=… \
 *     bun apps/mobile/scripts/release/send-ipa.ts <arquivo.ipa> [--validate-app]
 *
 * O `xcrun altool` abre outros processos, então o corte vale para todos eles e
 * termina em SIGKILL, que não dá para ignorar. O `alarm` do perl mandava um
 * SIGALRM só para o primeiro e o envio passou do corte (WEB-583).
 */
import { spawn } from 'node:child_process'

/** O normal são 2 min. */
const CUT_MS = 8 * 60_000
/** Do SIGTERM ao SIGKILL. */
const GRACE_MS = 10_000
const ATTEMPTS = 2

export type Outcome = { code: number | null; cut: boolean; seconds: number }

/**
 * O processo e todos os que ele abriu. O sinal ao grupo não basta: o `altool`
 * abre o Transporter por NSTask, que dá a cada filho um grupo só dele.
 *
 * Nada de `spawnSync`: até o bun 1.4.2 ele às vezes não vê o processo acabar e
 * gira para sempre (oven-sh/bun#34069). O fim que se espera aqui é o da saída do
 * `ps`, não o dele.
 */
async function family(root: number): Promise<number[]> {
  const ps = Bun.spawn(['ps', '-axo', 'pid=', '-o', 'ppid='])
  const table = await new Response(ps.stdout).text()
  const rows = table.split('\n').map((line) => line.trim().split(/\s+/))
  const found = [root]
  for (const parent of found)
    for (const [pid, ppid] of rows)
      if (Number(ppid) === parent) found.push(Number(pid))
  return found
}

export function runWithCut(
  command: string[],
  cutMs: number,
  graceMs: number
): Promise<Outcome> {
  const [file, ...args] = command
  if (!file) throw new Error('comando vazio')
  return new Promise((resolve, reject) => {
    const started = Date.now()
    // `detached`: grupo próprio, para o sinal chegar também aos filhos.
    const child = spawn(file, args, { stdio: 'inherit', detached: true })
    let cut = false
    let killer: Timer | undefined
    // Quem perde o pai sai da árvore: os já vistos continuam na conta.
    const seen = new Set<number>()
    const kill = (name: NodeJS.Signals) => {
      if (child.pid === undefined) return
      for (const pid of [-child.pid, ...seen]) {
        try {
          process.kill(pid, name)
        } catch {
          // Já acabou.
        }
      }
    }
    const killFamily = async (name: NodeJS.Signals) => {
      if (child.pid === undefined) return
      for (const pid of await family(child.pid)) seen.add(pid)
      kill(name)
    }
    let cutting: Promise<void> | undefined
    const timer = setTimeout(() => {
      cut = true
      cutting = killFamily('SIGTERM')
      killer = setTimeout(() => {
        cutting = killFamily('SIGKILL')
      }, graceMs)
    }, cutMs)
    // Grupo próprio não recebe o cancelamento do job: repassa.
    const cancelled = () => {
      cutting = killFamily('SIGKILL').finally(() => process.exit(1))
    }
    process.once('SIGINT', cancelled)
    process.once('SIGTERM', cancelled)
    const finish = () => {
      clearTimeout(timer)
      clearTimeout(killer)
      process.off('SIGINT', cancelled)
      process.off('SIGTERM', cancelled)
    }
    child.once('error', (error) => {
      finish()
      reject(error)
    })
    child.once('exit', async (code) => {
      finish()
      // Acabou no meio de um corte: a listagem ainda pode trazer filhos.
      await cutting
      // O primeiro processo acabou; filho que sobrou não segue enviando junto
      // com a tentativa seguinte.
      kill('SIGKILL')
      resolve({ code, cut, seconds: Math.round((Date.now() - started) / 1000) })
    })
  })
}

/** Repetir é seguro: a Apple recusa o mesmo build number duas vezes. */
export async function send(
  command: string[],
  { attempts = ATTEMPTS, cutMs = CUT_MS, graceMs = GRACE_MS } = {}
): Promise<boolean> {
  for (let n = 1; n <= attempts; n++) {
    console.log(
      `tentativa ${n}/${attempts}: começou ${new Date().toISOString()}`
    )
    const { code, cut, seconds } = await runWithCut(command, cutMs, graceMs)
    const how = cut ? 'cortado por tempo' : `saída ${code}`
    console.log(`tentativa ${n}/${attempts}: ${how}, ${seconds}s`)
    if (code === 0 && !cut) return true
  }
  return false
}

if (import.meta.main) {
  const [ipa, action = '--upload-app'] = process.argv.slice(2)
  const { ASC_KEY_ID, ASC_ISSUER_ID } = process.env
  if (!ipa || !['--upload-app', '--validate-app'].includes(action))
    throw new Error('uso: send-ipa.ts <arquivo.ipa> [--validate-app]')
  if (!ASC_KEY_ID || !ASC_ISSUER_ID)
    throw new Error('faltam ASC_KEY_ID ou ASC_ISSUER_ID')
  const sent = await send([
    ...['xcrun', 'altool', action, '-f', ipa, '-t', 'ios'],
    ...['--api-key', ASC_KEY_ID, '--api-issuer', ASC_ISSUER_ID]
  ])
  process.exit(sent ? 0 : 1)
}
