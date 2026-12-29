/*
 * Próxima versão de loja do app (CFBundleShortVersionString), pelos commits
 * desde a última tag `ios/v*`: algum `feat` (ou `!` de quebra) sobe o minor,
 * o resto sobe o patch. Na 0.x a quebra também é minor: a 1.0.0 é o
 * lançamento, e só sai pedindo `major` no workflow.
 *
 *   bun apps/mobile/scripts/release/next-version.ts [auto|patch|minor|major]
 *
 * Imprime só a versão. Sem tag ainda, parte do `version` do app.json.
 */
import { $ } from 'bun'

export type Bump = 'major' | 'minor' | 'patch'

// ponytail: só o que o app empacota de fora dele com frequência. Commit só em
// `packages/api/src/lib`, que ele também importa, não conta para a versão.
export const APP_PATHS = [
  'apps/mobile',
  'packages/legal',
  'packages/db/src/*.ts'
]

export function bumpFor(subjects: string[]): Bump {
  const minor = subjects.some((s) => {
    const m = /^(\w+)(\([^)]*\))?(!)?:/.exec(s)
    return m?.[1] === 'feat' || m?.[3] === '!'
  })
  return minor ? 'minor' : 'patch'
}

export function nextVersion(current: string, bump: Bump): string {
  const [major, minor, patch] = current.split('.').map(Number)
  if ([major, minor, patch].some((n) => !Number.isInteger(n)))
    throw new Error(`versão inválida: ${current}`)
  if (bump === 'major') return `${major + 1}.0.0`
  if (bump === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

if (import.meta.main) {
  const arg = process.argv[2] ?? 'auto'
  if (!['auto', 'patch', 'minor', 'major'].includes(arg))
    throw new Error(
      `uso: next-version.ts [auto|patch|minor|major], veio ${arg}`
    )
  const tags = await $`git tag --list ${'ios/v*'} --sort=-v:refname`.text()
  const last = tags.split('\n')[0]?.trim()
  const appJson = await Bun.file(
    new URL('../../app.json', import.meta.url)
  ).json()
  const base = last ? last.slice('ios/v'.length) : appJson.expo.version
  const range = last ? `${last}..HEAD` : 'HEAD'
  const log =
    await $`git log --format=%s ${range} -- ${APP_PATHS.map((p) => `:(glob)${p.includes('*') ? p : `${p}/**`}`)}`.text()
  const bump =
    arg === 'auto' ? bumpFor(log.split('\n').filter(Boolean)) : (arg as Bump)
  console.log(nextVersion(base, bump))
}
