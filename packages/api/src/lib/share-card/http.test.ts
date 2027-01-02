import { afterEach, describe, expect, test } from 'bun:test'
import { CODE_ALPHABET } from '@findsports_oficial/db/reservation-code'
import { DEFAULT_SHARE_CARD } from '@findsports_oficial/db/share-card'

import { linkCode } from '../../routers/share'
import { buildShareCard, type Child, type ShareCardData } from './card'
import { FONT_BASE64 } from './fonts.generated'
import { PREVIEW_BOT, pngResponse } from './http'
import { readFontMetrics } from './metrics'

const holder = globalThis as { caches?: unknown }
const realCaches = holder.caches
afterEach(() => {
  holder.caches = realCaches
})

/** O cache da borda como dublê: o que sai dele vem com os headers travados. */
function fakeEdge() {
  const stored = new Map<string, Response>()
  holder.caches = {
    default: {
      match: async (key: Request) => {
        const hit = stored.get(key.url)?.clone()
        if (hit)
          Object.assign(hit.headers, {
            set() {
              throw new TypeError("Can't modify immutable headers.")
            }
          })
        return hit
      },
      put: async (key: Request, response: Response) => {
        stored.set(key.url, response)
      }
    }
  }
}

test('a imagem é guardada pelo que mostra, não pelo endereço', async () => {
  fakeEdge()
  let drawn = 0
  const ask = (url: string, content: unknown) =>
    pngResponse(new Request(`https://www.onside.sh${url}`), content, async () =>
      Uint8Array.of(++drawn)
    )
  const at2130 = { when: 'Hoje · 21:30' }
  await ask('/api/share/card.png?e=a', at2130)
  // Parâmetro inventado não faz desenhar de novo.
  const again = await ask('/api/share/card.png?e=a&x=1', at2130)
  expect(drawn).toBe(1)
  // O `start.ts` acrescenta headers a toda resposta, também à guardada.
  again.headers.set('X-Robots-Tag', 'noindex')
  expect(again.headers.get('content-type')).toBe('image/png')
  expect(new Uint8Array(await again.arrayBuffer())).toEqual(Uint8Array.of(1))
  // O bar mudou a hora: a imagem nova sai na hora, no mesmo endereço.
  await ask('/api/share/card.png?e=a', { when: 'Hoje · 19:00' })
  expect(drawn).toBe(2)
})

describe('quem conta como abertura do link', () => {
  test('robô de prévia não conta', () => {
    for (const agent of [
      'WhatsApp/2.24.20.79 A',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
      'TelegramBot (like TwitterBot)',
      'Twitterbot/1.0',
      'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
      'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5',
      'Mozilla/5.0 (compatible; vkShare; +http://vk.com/dev/Share)',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)'
    ])
      expect([agent, PREVIEW_BOT.test(agent)]).toEqual([agent, true])
  })

  test('gente conta, mesmo no navegador de dentro de uma rede', () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
    for (const agent of [
      '',
      `${iphone} Safari/604.1`,
      `${iphone} Instagram 340.0.0.22.108`,
      `${iphone} [FBAN/FBIOS;FBAV/485.0.0.0.0]`,
      `${iphone} Twitter for iPhone/10.60`,
      `${iphone} [LinkedInApp]/9.30.2`,
      `${iphone} [Pinterest/iOS]`,
      'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 Telegram-Android/11.2.3 (Samsung SM-S911B; Android 14; SDK 34; HIGH)'
    ])
      expect([agent, PREVIEW_BOT.test(agent)]).toEqual([agent, false])
  })
})

test('o código do link começa por letra: só algarismos viram número na URL', () => {
  for (let i = 0; i < 2000; i++) {
    const code = linkCode()
    expect(code).toMatch(/^[A-Z][A-Z2-9]{6}$/)
    for (const symbol of code) expect(CODE_ALPHABET).toContain(symbol)
  }
})

const face = (base64: string) =>
  readFontMetrics(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
const metrics = {
  anton: face(FONT_BASE64.anton),
  archivo: face(FONT_BASE64.archivo700),
  mono: face(FONT_BASE64.mono600)
}

/** Tudo o que está escrito no cartaz. */
function written(node: Child | Child[] | undefined): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(written).join(' ')
  return written(node.props.children as Child | Child[])
}

test('cartaz de outro dia não diz "Hoje tem jogo aqui"', () => {
  const game: ShareCardData = {
    barName: 'Bar do Zé',
    neighborhood: 'Centro',
    address: 'Rua A, 1',
    photo: null,
    sides: ['Flamengo', 'Palmeiras'],
    title: 'Flamengo × Palmeiras',
    championship: 'Brasileirão',
    when: 'Hoje · 21:30',
    whenLong: 'Hoje, às 21:30',
    onBigScreen: true,
    withSound: true,
    going: null,
    houseOffer: null
  }
  const poster = (data: ShareCardData) =>
    written(
      buildShareCard(
        data,
        { ...DEFAULT_SHARE_CARD, role: 'bar', call: 1 },
        'feed',
        metrics
      ).node
    ).toLowerCase()
  expect(poster(game)).toContain('hoje tem jogo aqui')
  const saturday = poster({
    ...game,
    when: 'Sáb 28/11 · 17:00',
    whenLong: 'Sábado, 28/11, às 17:00',
    withSound: false
  })
  expect(saturday).not.toContain('hoje tem jogo aqui')
  expect(saturday).not.toContain('telão e som')
  expect(saturday).toContain('chama a galera')
})
