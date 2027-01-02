import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runWithCut, send } from './send-ipa'

const sh = (script: string, ...args: string[]) => [
  'bash',
  '-c',
  script,
  'bash',
  ...args
]
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function withFile(run: (file: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'send-ipa-'))
  try {
    await run(join(dir, 'log'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('runWithCut', () => {
  test('quem termina a tempo devolve a própria saída', async () => {
    expect(await runWithCut(sh('exit 3'), 5000, 100)).toMatchObject({
      code: 3,
      cut: false
    })
  })

  test('corta quem ignora SIGALRM e SIGTERM, e o filho junto', async () => {
    await withFile(async (file) => {
      const stubborn = `trap '' ALRM TERM; sleep 30 & echo $! > "$1"; while :; do wait; done`
      const outcome = await runWithCut(sh(stubborn, file), 500, 200)
      expect(outcome.cut).toBe(true)
      expect(outcome.seconds).toBeLessThan(5)
      await Bun.sleep(100)
      expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
    })
  })

  test('corta também o filho com grupo próprio, como os do NSTask', async () => {
    await withFile(async (file) => {
      // `set -m`: cada processo em segundo plano ganha o próprio grupo.
      const script = `set -m; trap '' TERM; sleep 30 & echo $! > "$1"; while :; do wait; done`
      const outcome = await runWithCut(sh(script, file), 500, 200)
      expect(outcome.cut).toBe(true)
      await Bun.sleep(100)
      expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
    })
  })

  test('filho que sobra do primeiro processo também morre', async () => {
    await withFile(async (file) => {
      await runWithCut(sh('sleep 30 & echo $! > "$1"', file), 5000, 100)
      await Bun.sleep(100)
      expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
    })
  })

  test('job cancelado encerra também o filho com grupo próprio', async () => {
    await withFile(async (file) => {
      const script = `set -m; trap '' INT TERM; sleep 30 & echo $! > "$1"; while :; do wait; done`
      const job = Bun.spawn([
        process.execPath,
        '-e',
        `import { runWithCut } from '${import.meta.dir}/send-ipa'
        await runWithCut(${JSON.stringify(sh(script, file))}, 30_000, 100)`
      ])
      while (!existsSync(file) || !readFileSync(file, 'utf8'))
        await Bun.sleep(20)
      job.kill('SIGINT')
      expect(await job.exited).toBe(1)
      await Bun.sleep(100)
      expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
    })
  })
})

describe('send', () => {
  const limits = { cutMs: 500, graceMs: 100 }

  test('presa na primeira, passa na segunda', async () => {
    await withFile(async (file) => {
      const script = `echo x >> "$1"; [ "$(wc -l < "$1")" -ge 2 ] || sleep 30`
      expect(await send(sh(script, file), limits)).toBe(true)
      expect(readFileSync(file, 'utf8')).toBe('x\nx\n')
    })
  })

  test('presa nas duas, falha sem uma terceira', async () => {
    await withFile(async (file) => {
      expect(await send(sh('echo x >> "$1"; sleep 30', file), limits)).toBe(
        false
      )
      expect(readFileSync(file, 'utf8')).toBe('x\nx\n')
    })
  })
})
