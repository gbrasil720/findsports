import { afterEach, describe, expect, mock, test } from 'bun:test'
import { weeklyGamesMode, weeklyGamesWeek } from './catalog'
import {
  calendarOnlyCodes,
  cfPost,
  extractionInput,
  footballDataCodes
} from './sources'

const cf = { accountId: 'acc', token: 't', gatewayId: 'g' }
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

describe('jogos da semana', () => {
  test('pedido com json_object leva "json" minúsculo numa mensagem de entrada', () => {
    const { input } = extractionInput(
      'página',
      'https://x',
      'NBA',
      ['2026-12-03'],
      '2026-12-03'
    )
    expect(input.response_format).toEqual({ type: 'json_object' })
    const user = input.messages.find((m) => m.role === 'user')
    expect(user?.content).toContain('json')
  })

  test('passada: sem catálogo monta em qualquer dia; com catálogo, quinta procura canal', () => {
    expect(weeklyGamesMode('cron', 1, false)).toBe('catalog')
    expect(weeklyGamesMode('cron', 2, false)).toBe('catalog')
    expect(weeklyGamesMode('cron', 4, true)).toBe('channels')
    expect(weeklyGamesMode('cron', 2, true)).toBeNull()
    expect(weeklyGamesMode('houdini', 2, true)).toBe('channels')
  })

  test('semana: domingo o cron monta a seguinte; o Houdini fica na atual', () => {
    const domingo = new Date('2026-12-27T04:00:00Z')
    expect(weeklyGamesWeek('cron', domingo)).toMatchObject({
      monday: '2026-12-28',
      weekday: 0,
      today: '2026-12-27'
    })
    expect(weeklyGamesWeek('houdini', domingo).monday).toBe('2026-12-21')
    const segunda = new Date('2026-12-28T04:00:00Z')
    expect(weeklyGamesWeek('cron', segunda).monday).toBe('2026-12-28')
  })

  test('Champions, Premier e La Liga vêm do calendário quando o escopo não as traz', () => {
    expect([...calendarOnlyCodes(['Copa do Brasil'])]).toEqual([
      ['CL', 'Champions League'],
      ['PL', 'Premier League'],
      ['PD', 'La Liga']
    ])
    // A do bar vale pelo escopo, com o nome que ele deu.
    const names = ['Campeonato Inglês', 'Champions League Feminina']
    expect([...footballDataCodes(names)]).toEqual([['PL', 'Campeonato Inglês']])
    expect([...calendarOnlyCodes(names).keys()]).toEqual(['CL', 'PD'])
  })

  test('Cloudflare: 5xx tenta de novo, 4xx não', async () => {
    const calls: number[] = []
    const answers = [500, 200]
    globalThis.fetch = mock(async () => {
      const status = answers[calls.length] ?? 200
      calls.push(status)
      return new Response(
        JSON.stringify({ success: status < 400, result: {} }),
        { status }
      )
    }) as unknown as typeof fetch
    await cfPost(cf, '/ai/websearch/', {}, [0, 0])
    expect(calls).toEqual([500, 200])

    calls.length = 0
    answers.splice(0, 2, 400, 200)
    await expect(cfPost(cf, '/ai/websearch/', {}, [0, 0])).rejects.toThrow(
      '400'
    )
    expect(calls).toEqual([400])
  })

  test('Cloudflare: 200 com corpo quebrado tenta de novo, não vira busca vazia', async () => {
    let n = 0
    globalThis.fetch = mock(async () => {
      n++
      return n === 1
        ? new Response('{"success": tr', { status: 200 })
        : new Response(
            JSON.stringify({
              success: true,
              result: { items: [{ url: 'u' }] }
            }),
            { status: 200 }
          )
    }) as unknown as typeof fetch
    const { json } = await cfPost(cf, '/ai/websearch/', {}, [0])
    expect(n).toBe(2)
    expect(json.result).toEqual({ items: [{ url: 'u' }] })
  })
})
