import { afterEach, expect, it, spyOn } from 'bun:test'
import { env } from '@findsports_oficial/env/server'

import { readSentryIssues } from './sentry-issues'

const fetchSpy = spyOn(globalThis, 'fetch')
afterEach(() => {
  fetchSpy.mockReset()
  delete (env as Record<string, unknown>).SENTRY_API_TOKEN
})
const withToken = () =>
  Object.assign(env as object, { SENTRY_API_TOKEN: 'token-de-teste' })

it('sem token não chama o Sentry', async () => {
  expect(await readSentryIssues()).toBeNull()
  expect(fetchSpy).not.toHaveBeenCalled()
})

it('lê os erros e o total do cabeçalho', async () => {
  withToken()
  fetchSpy.mockResolvedValueOnce(
    Response.json(
      [
        {
          id: '1',
          title: 'Error: caiu',
          culprit: 'pubs.search',
          permalink: 'https://onside.sentry.io/issues/1/',
          count: '12',
          lastSeen: '2026-12-26T20:00:00Z',
          project: { slug: 'onside-web' }
        }
      ],
      { headers: { 'X-Hits': '7' } }
    )
  )
  expect(await readSentryIssues()).toMatchObject({
    total: 7,
    issues: [{ count: 12, where: 'onside-web · pubs.search' }]
  })
})

it('recusa do Sentry lança', async () => {
  withToken()
  fetchSpy.mockResolvedValueOnce(new Response('', { status: 401 }))
  expect(readSentryIssues()).rejects.toThrow('Sentry respondeu 401')
})
