import { env } from '@findsports_oficial/env/server'

/** Organização do Sentry, na nuvem europeia (`de.`). */
const ORG = 'onside'
const LIMIT = 5

type Issue = {
  id: string
  title: string
  culprit: string | null
  permalink: string
  /** Texto: o Sentry manda o número entre aspas. */
  count: string
  lastSeen: string
  project: { slug: string }
}

/**
 * Erros sem resolver que apareceram em produção nas últimas 24 h, do mais
 * frequente ao menos, para o Bastidores. Nulo sem `SENTRY_API_TOKEN` (dev,
 * preview); Sentry fora do ar lança, e a tela diz que não leu.
 */
export async function readSentryIssues() {
  if (!env.SENTRY_API_TOKEN) return null
  const query = new URLSearchParams({
    query: 'is:unresolved',
    environment: 'production',
    statsPeriod: '24h',
    sort: 'freq',
    limit: String(LIMIT),
    project: '-1'
  })
  const response = await fetch(
    `https://de.sentry.io/api/0/organizations/${ORG}/issues/?${query}`,
    {
      headers: { Authorization: `Bearer ${env.SENTRY_API_TOKEN}` },
      signal: AbortSignal.timeout(5000)
    }
  )
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Sentry respondeu ${response.status}`)
  }
  const issues = (await response.json()) as Issue[]
  return {
    // `X-Hits` é o total da busca; a lista para em `LIMIT`.
    total: Number(response.headers.get('X-Hits') ?? issues.length),
    issues: issues.map((issue) => ({
      id: issue.id,
      title: issue.title,
      where: [issue.project.slug, issue.culprit].filter(Boolean).join(' · '),
      url: issue.permalink,
      count: Number(issue.count),
      lastSeen: new Date(issue.lastSeen)
    }))
  }
}
