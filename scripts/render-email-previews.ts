/**
 * Gera os e-mails transacionais com dados de exemplo, em HTML e texto puro,
 * para abrir no navegador ou colar num teste de entregabilidade.
 *
 *   bun scripts/render-email-previews.ts [pasta]   # padrão: ../email-previews
 *
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { config } from 'dotenv'

// `verification-email` valida o env do servidor ao ser importado. Nada é
// enviado aqui, então basta o env falso dos testes (como o test-env.preload).
config({ path: resolve(import.meta.dir, '../.env.test'), quiet: true })
const { createResetPasswordEmail } = await import(
  '../packages/auth/src/reset-password-email'
)
const { createVerificationEmail } = await import(
  '../packages/auth/src/verification-email'
)

const { createWeeklySummaryEmail } = await import(
  '../packages/api/src/lib/bar-notices'
)

const BASE_URL = 'https://www.onside.sh'
const outDir = resolve(
  process.argv[2] ?? resolve(import.meta.dir, '../../email-previews')
)

const previews: Record<
  string,
  { subject: string; html: string; text: string }
> = {
  verification: createVerificationEmail({
    name: 'Ana',
    verificationUrl: `${BASE_URL}/api/auth/verify-email?token=exemplo&callbackURL=%2Fonboarding`
  }),
  'reset-password': createResetPasswordEmail({
    name: 'Ana',
    resetUrl: `${BASE_URL}/api/auth/reset-password/exemplo?callbackURL=%2Freset-password`
  })
}

// Resumo semanal do bar: semana anterior 02/11–08/11, atual 09/11–15/11 (2026).
const week = (start: string) => {
  const s = new Date(`${start}T03:00:00Z`)
  return { start: s, end: new Date(s.getTime() + 7 * 86_400_000) }
}
const game = (
  id: string,
  title: string,
  iso: string,
  championship: string
) => ({
  id,
  title,
  startsAt: new Date(iso),
  championship
})
const games = [
  game('1', 'Corinthians × Palmeiras', '2026-11-11T22:30:00Z', 'Brasileirão'),
  game('2', 'Flamengo × Vasco', '2026-11-12T22:00:00Z', 'Copa do Brasil'),
  game('3', 'Real Madrid × Barcelona', '2026-11-14T19:00:00Z', 'La Liga'),
  game('4', 'São Paulo × Santos', '2026-11-14T22:00:00Z', 'Brasileirão'),
  game('5', 'Brasil × Argentina', '2026-11-15T20:00:00Z', 'Eliminatórias')
]
const sug = (i: number, title: string, iso: string, extra: object = {}) => ({
  key: `k${i}`,
  title,
  sportId: 'soccer',
  championship: 'Brasileirão',
  startsAt: iso,
  participantIds: [],
  participantFreeText: null,
  channels: ['Premiere'],
  fansInCity: 1204,
  barsInNeighborhood: 6,
  catalogId: `cat${i}`,
  ...extra
})
const suggestions = [
  sug(1, 'Corinthians × Palmeiras', '2026-11-11T22:30:00Z', {
    featured: true,
    classic: true,
    houseTeam: 'Corinthians',
    reason: 'Seus clientes já marcaram presença em jogos do Corinthians'
  }),
  sug(2, 'Flamengo × Vasco', '2026-11-12T22:00:00Z', { channels: null }),
  sug(3, 'São Paulo × Santos', '2026-11-14T22:00:00Z'),
  sug(4, 'Grêmio × Inter', '2026-11-15T19:00:00Z', { fansInCity: null })
]
const weekly = (elite: boolean, withGames: boolean, withSuggestions: boolean) =>
  createWeeklySummaryEmail({
    owner: 'Carlos',
    barName: 'Bar do Zé',
    previous: week('2026-11-02'),
    current: week('2026-11-09'),
    numbers: { going: 38, validatedCodes: 12, profileViews: 1204 },
    elite,
    games: withGames ? games : [],
    suggestions: withSuggestions ? suggestions : [],
    neighborhood: 'Pinheiros'
  })
for (const elite of [true, false])
  for (const withGames of [true, false])
    for (const withSuggestions of [true, false])
      previews[
        `weekly-${elite ? 'elite' : 'basico'}-${withGames ? 'jogos' : 'semjogos'}-${withSuggestions ? 'sugestoes' : 'semsugestoes'}`
      ] = weekly(elite, withGames, withSuggestions)

await mkdir(outDir, { recursive: true })
for (const [name, email] of Object.entries(previews)) {
  await writeFile(resolve(outDir, `${name}.html`), email.html)
  await writeFile(
    resolve(outDir, `${name}.txt`),
    `Assunto: ${email.subject}\n\n${email.text}\n`
  )
  console.log(`${name}: ${email.subject}`)
}
console.log(`\nPrévias em ${outDir}`)
