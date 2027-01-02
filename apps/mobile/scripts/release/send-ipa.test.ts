import { describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runWithCut, send } from './send-ipa'

const sh = (script: string, ...args: string[]) => [
  'bash',
  '-c',
  script,
  'bash',
  ...args
]
/** O corte num processo à parte: dá para cancelar de fora e trocar o PATH. */
const job = (command: string[], cutMs: number, graceMs: number, env = {}) =>
  Bun.spawn(
    [
      process.execPath,
      '-e',
      `import { runWithCut } from '${import.meta.dir}/send-ipa'
      const cut = await runWithCut(${JSON.stringify(command)}, ${cutMs}, ${graceMs})
      console.log(JSON.stringify(cut))`
    ],
    { env: { ...process.env, ...env } }
  )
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

  test('acabou no meio da listagem: o filho que ela traz também morre', async () => {
    await withFile(async (file) => {
      const dir = dirname(file)
      // `ps` de mentira: só responde depois que o primeiro processo acabou, e ele
      // só acaba depois de o `ps` ser chamado. Nada aqui conta tempo: com a
      // máquina cheia, qualquer prazo falha ao acaso.
      writeFileSync(
        join(dir, 'ps'),
        `#!/bin/bash
        cd "\${0%/*}"; touch asked
        while [ ! -s log ] || kill -0 "$(cat root)" 2> /dev/null; do sleep 0.02; done
        echo "$(cat log) $(cat root)"`,
        { mode: 0o755 }
      )
      const script = `cd "\${1%/*}"; echo $$ > root; set -m
        (trap '' TERM; exec sleep 30 > /dev/null) & echo $! > log
        until [ -e asked ]; do sleep 0.02; done`
      const slow = job(sh(script, file), 200, 5000, {
        PATH: `${dir}:${process.env.PATH}`
      })
      const outcome = JSON.parse(await new Response(slow.stdout).text())
      expect(outcome).toMatchObject({ code: 0, cut: true })
      await Bun.sleep(100)
      expect(alive(Number(readFileSync(file, 'utf8')))).toBe(false)
    })
  })

  test('job cancelado encerra também o filho com grupo próprio', async () => {
    await withFile(async (file) => {
      const script = `set -m; trap '' INT TERM; sleep 30 & echo $! > "$1"; while :; do wait; done`
      const running = job(sh(script, file), 30_000, 100)
      while (!existsSync(file) || !readFileSync(file, 'utf8'))
        await Bun.sleep(20)
      running.kill('SIGINT')
      expect(await running.exited).toBe(1)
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
