import { expect, test } from 'bun:test'
import { isTransientError } from '@findsports_oficial/api/lib/transient-error'
import { retryable, settleAuth } from './auth-attempt'
import { type RecentsFile, recentsStore } from './recents-store'
import {
  accountWithoutData,
  authFetch,
  cacheOwner,
  isSessionBody,
  isSignedOut,
  isVisitor,
  restorable,
  sessionAccount,
  sessionStep,
  sessionToKeep
} from './stored-session'

type SessionState = { data: unknown; error: unknown; isPending: boolean }

// Vencida há dias: o plugin do Expo não a usa na partida. O formato é o do
// `/get-session` do better-auth (sem `token`).
const stored = JSON.stringify({
  user: { id: 'u1', name: 'Ana' },
  session: { id: 's1', userId: 'u1', expiresAt: '2026-11-01T00:00:00.000Z' }
})
const failed = (error: unknown) => ({ data: null, error, isPending: false })

test('sem rede, timeout ou 5xx: fica com a guardada', () => {
  for (const error of [
    new TypeError('Network request failed'),
    new Error('The request timed out.'),
    { status: 502, statusText: 'Bad Gateway' },
    { status: 503, statusText: 'Service Unavailable' },
    { status: 0, statusText: '' }
  ])
    expect(sessionToKeep(failed(error), stored)?.user.id).toBe('u1')
})

test('o servidor respondeu: 401 ou 200 sem sessão tiram da conta', () => {
  expect(
    sessionToKeep(failed({ status: 401, statusText: 'Unauthorized' }), stored)
  ).toBeNull()
  expect(
    sessionToKeep({ data: null, error: null, isPending: false }, stored)
  ).toBeNull()
})

test('recusa que não é passageira não ressuscita a sessão', () => {
  expect(
    sessionToKeep(failed({ status: 403, statusText: 'Forbidden' }), stored)
  ).toBeNull()
})

test('nada guardado, guardado vazio ou estragado: segue visitante', () => {
  const offline = failed(new TypeError('Network request failed'))
  expect(sessionToKeep(offline, null)).toBeNull()
  expect(sessionToKeep(offline, '{}')).toBeNull()
  expect(sessionToKeep(offline, 'null')).toBeNull()
  expect(sessionToKeep(offline, '{quebrado')).toBeNull()
})

test('lendo, ou já com sessão, não mexe', () => {
  const offline = new TypeError('Network request failed')
  expect(
    sessionToKeep({ data: null, error: offline, isPending: true }, stored)
  ).toBeNull()
  expect(
    sessionToKeep(
      { data: { user: {} }, error: offline, isPending: false },
      stored
    )
  ).toBeNull()
})

test('passo: falha passageira põe a guardada no lugar', () => {
  const step = sessionStep(
    failed(new TypeError('Network request failed')),
    stored,
    null
  )
  expect(step.set?.user.id).toBe('u1')
  expect(step.restored).toBe(step.set ?? null)
  expect(step.clearCache).toBe(false)
})

test('passo: 401 apaga o cache e não ressuscita', () => {
  const step = sessionStep(
    failed({ status: 401, statusText: 'Unauthorized' }),
    stored,
    null
  )
  expect(step).toEqual({ restored: null, clearCache: true })
})

test('passo: 403 depois de restaurar tira a restaurada', () => {
  const restored = sessionToKeep(
    failed({ status: 502, statusText: '' }),
    stored
  )
  const step = sessionStep(
    {
      data: restored,
      error: { status: 403, statusText: 'Forbidden' },
      isPending: false
    },
    stored,
    restored
  )
  expect(step.set).toBeNull()
  expect(step.restored).toBeNull()
})

test('passo: outra queda mantém a restaurada; sessão do servidor zera', () => {
  const restored = sessionToKeep(
    failed({ status: 502, statusText: '' }),
    stored
  )
  const again = sessionStep(
    {
      data: restored,
      error: { status: 503, statusText: '' },
      isPending: false
    },
    stored,
    restored
  )
  expect(again.set).toBeUndefined()
  expect(again.restored).toBe(restored)
  const fresh = { user: { id: 'u1' }, session: { id: 's2' } }
  expect(
    sessionStep(
      { data: fresh, error: null, isPending: false },
      stored,
      restored
    ).restored
  ).toBeNull()
})

const NOW = Date.parse('2026-11-18T12:00:00.000Z')
const cookie = (expires: string | null, name = 'better-auth.session_token') =>
  JSON.stringify({ [name]: { value: 'tok.sig', expires } })
const offline = failed(new TypeError('Network request failed'))

test('cookie válido e falha passageira: conta sem dados, não visitante', () => {
  const valid = cookie('2026-11-25T00:00:00.000Z')
  for (const error of [
    new TypeError('Network request failed'),
    { status: 502, statusText: 'Bad Gateway' },
    { status: 0, statusText: '' }
  ])
    expect(accountWithoutData(failed(error), valid, false, NOW)).toBe(true)
  // Em https o cookie leva o prefixo `__Secure-`; sem `expires`, de sessão.
  expect(
    accountWithoutData(
      offline,
      cookie(null, '__Secure-better-auth.session_token'),
      false,
      NOW
    )
  ).toBe(true)
})

test('o servidor respondeu: 401, 200 sem sessão ou recusa tiram da conta', () => {
  const valid = cookie('2026-11-25T00:00:00.000Z')
  const no401 = failed({ status: 401, statusText: 'Unauthorized' })
  expect(accountWithoutData(no401, valid, true, NOW)).toBe(false)
  const empty = { data: null, error: null, isPending: false }
  expect(accountWithoutData(empty, valid, true, NOW)).toBe(false)
  const no403 = failed({ status: 403, statusText: 'Forbidden' })
  expect(accountWithoutData(no403, valid, false, NOW)).toBe(false)
})

test('sem cookie de sessão válido segue visitante', () => {
  for (const raw of [
    null,
    '{}',
    'null',
    '{quebrado',
    cookie('2026-11-17T00:00:00.000Z'),
    cookie('2026-11-25T00:00:00.000Z', 'better-auth.dont_remember'),
    JSON.stringify({ 'better-auth.session_token': { value: '' } })
  ])
    expect(accountWithoutData(offline, raw, false, NOW)).toBe(false)
})

test('visitante: sem cookie válido ou com 401, nunca a conta sem dados', () => {
  const valid = cookie('2026-11-25T00:00:00.000Z')
  const reading = { data: null, error: null, isPending: true }
  // Aparelho sem conta: já na primeira leitura, sem esperar o servidor.
  expect(isVisitor(reading, null, NOW)).toBe(true)
  expect(isVisitor(reading, '{}', NOW)).toBe(true)
  expect(isVisitor(reading, cookie('2026-11-17T00:00:00.000Z'), NOW)).toBe(true)
  expect(isVisitor(failed({ status: 401 }), valid, NOW)).toBe(true)
  // Com o cookie válido: lendo, ou sem resposta do servidor (WEB-538).
  expect(isVisitor(reading, valid, NOW)).toBe(false)
  expect(isVisitor(offline, valid, NOW)).toBe(false)
  const signedIn = { data: { user: {} }, error: null, isPending: false }
  expect(isVisitor(signedIn, null, NOW)).toBe(false)
})

test('visitante: 200 sem sessão, mesmo com o cookie ainda válido', () => {
  const valid = cookie('2026-11-25T00:00:00.000Z')
  // Assinatura recusada: o servidor responde vazio e não apaga o cookie.
  expect(isVisitor(failed(null), valid, NOW)).toBe(true)
  // Logo depois do login o cookie já existe e a sessão ainda está vindo.
  expect(
    isVisitor({ data: null, error: null, isPending: true }, valid, NOW)
  ).toBe(false)
})

test('saiu da conta: só quando o servidor respondeu sem sessão', () => {
  expect(isSignedOut(failed(null))).toBe(true)
  expect(isSignedOut(failed({ status: 401 }))).toBe(true)
  // Lendo, sem resposta ou recusa de outra coisa: o código guardado continua.
  expect(isSignedOut({ data: null, error: null, isPending: true })).toBe(false)
  for (const error of [
    new TypeError('Network request failed'),
    { status: 502 },
    { status: 429 }
  ])
    expect(isSignedOut(failed(error))).toBe(false)
  expect(isSignedOut({ ...failed(null), data: { user: {} } })).toBe(false)
})

test('relendo, mantém a resposta anterior; com sessão, não é o caso', () => {
  const valid = cookie(null)
  const reading = { data: null, error: null, isPending: true }
  expect(accountWithoutData(reading, valid, true, NOW)).toBe(true)
  expect(accountWithoutData(reading, valid, false, NOW)).toBe(false)
  const withData = {
    data: { user: {} },
    error: offline.error,
    isPending: false
  }
  expect(accountWithoutData(withData, valid, true, NOW)).toBe(false)
})

const reply = (body: string, init?: ResponseInit) => async () =>
  new Response(body, init)
// Aceita a conexão e não responde: só para quando cancelam.
const silent = (_: unknown, init?: RequestInit) =>
  new Promise<Response>((_, reject) =>
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError'))
    )
  )
const call = (
  impl: Parameters<typeof authFetch>[0],
  path: string,
  ms = 1000,
  init?: RequestInit
) =>
  authFetch(impl, { session: ms, other: ms })(
    `http://api/api/auth${path}`,
    init
  )
const get = (impl: Parameters<typeof authFetch>[0], ms?: number) =>
  call(impl, '/get-session', ms)

test('portal de Wi-Fi: 200 com HTML na sessão é falha passageira', async () => {
  const error = await get(
    reply('<html>Entre no Wi-Fi</html>', {
      headers: { 'content-type': 'text/html' }
    })
  ).catch((e) => e)
  expect(error).toBeInstanceOf(TypeError)
  expect(isTransientError(error)).toBe(true)
  expect(sessionToKeep(failed(error), stored)?.user.id).toBe('u1')
})

test('só passa null, vazio ou a sessão inteira do better-auth', async () => {
  expect(isSessionBody('null')).toBe(true)
  expect(isSessionBody('')).toBe(true)
  expect(isSessionBody(stored)).toBe(true)
  const session = { id: 's1', userId: 'u1', expiresAt: '2026-11-25T00:00:00Z' }
  for (const body of [
    { ok: true },
    'texto',
    [],
    { session: {}, foo: 1 },
    { session: null, user: null },
    { session, user: null },
    { session, user: [] },
    { session, user: { id: '' } },
    { session, user: { id: 7 } },
    { session: { ...session, id: undefined }, user: { id: 'u1' } },
    { session: { ...session, userId: 'u2' }, user: { id: 'u1' } },
    { session: { ...session, expiresAt: undefined }, user: { id: 'u1' } },
    { session: { ...session, expiresAt: 'amanhã' }, user: { id: 'u1' } }
  ])
    expect(isSessionBody(JSON.stringify(body))).toBe(false)
  const response = await get(reply('null'))
  expect(await response.text()).toBe('null')
})

test('corpo fora do formato vira falha passageira e mantém a guardada', async () => {
  const error = await get(reply('{"session":{},"foo":1}')).catch((e) => e)
  expect(error).toBeInstanceOf(TypeError)
  expect(isTransientError(error)).toBe(true)
  expect(sessionToKeep(failed(error), stored)?.user.id).toBe('u1')
})

test('erro do servidor segue como resposta (401 tira da conta)', async () => {
  const response = await get(reply('{}', { status: 401 }))
  expect(response.status).toBe(401)
})

test('servidor que não responde: estoura no teto como falha passageira', async () => {
  const error = await get(silent, 20).catch((e) => e)
  expect(isTransientError(error)).toBe(true)
  expect(sessionToKeep(failed(error), stored)?.user.id).toBe('u1')
})

test('cancelada por quem chamou não vira timeout, em toda rota', async () => {
  for (const path of ['/get-session', '/sign-in/email']) {
    const outer = new AbortController()
    const pending = call(silent, path, 1000, { signal: outer.signal }).catch(
      (e) => e
    )
    outer.abort()
    expect((await pending).name).toBe('AbortError')
  }
})

test('login, cadastro e o resto também têm teto, sem repetir', async () => {
  for (const path of [
    '/sign-in/email',
    '/sign-up/email',
    '/send-verification-email',
    '/request-password-reset',
    '/two-factor/verify-totp',
    '/app-session/redeem'
  ]) {
    let calls = 0
    const counted = (input: unknown, init?: RequestInit) => {
      calls++
      return silent(input, init)
    }
    const error = await call(counted, path, 20, { method: 'POST' }).catch(
      (e) => e
    )
    expect(error).toBeInstanceOf(TypeError)
    expect(error.message).toBe('Network request timed out')
    expect(isTransientError(error)).toBe(true)
    expect(calls).toBe(1)
  }
})

test('as outras rotas usam o teto delas, não o da sessão', async () => {
  const slow = (ms: number) => async () => {
    await new Promise((r) => setTimeout(r, ms))
    return new Response('{"ok":true}')
  }
  const fetchWith = authFetch(slow(40), { session: 10, other: 200 })
  const ok = await fetchWith('http://api/api/auth/sign-in/email')
  expect(await ok.json()).toEqual({ ok: true })
  const late = await fetchWith('http://api/api/auth/get-session').catch(
    (e) => e
  )
  expect(late.message).toBe('Network request timed out')
})

test('outras rotas: JSON passa, portal com HTML vira falha passageira', async () => {
  const json = await call(reply('{"redirect":false}'), '/sign-in/email')
  expect(await json.json()).toEqual({ redirect: false })
  const empty = await call(reply(''), '/sign-out')
  expect(await empty.text()).toBe('')
  const error = await call(reply('<html/>'), '/sign-in/email').catch((e) => e)
  expect(error).toBeInstanceOf(TypeError)
  expect(isTransientError(error)).toBe(true)
  // Erro do servidor (a página de 502 da borda) segue como resposta.
  const bad = await call(reply('<html/>', { status: 502 }), '/sign-in/email')
  expect(bad.status).toBe(502)
})

test('na tela de conta, o teto vira a falha de sem conexão e "Tentar de novo"', async () => {
  const result = await settleAuth(call(silent, '/sign-in/email', 20))
  expect('error' in result && result.error.status).toBe(0)
  expect(retryable('error' in result ? result.error : null)).toBe(true)
})

test('o cache sai com a conta: sair, sessão recusada ou outra conta', () => {
  const ana = { data: { user: { id: 'u1' } }, error: null, isPending: false }
  const bia = { data: { user: { id: 'u2' } }, error: null, isPending: false }
  expect(cacheOwner(ana, null)).toEqual({ owner: 'u1', forget: false })
  expect(cacheOwner(ana, 'u1')).toEqual({ owner: 'u1', forget: false })
  // Sair (o plugin zera a sessão antes da resposta), 401 ou 200 sem sessão.
  expect(cacheOwner(failed(null), 'u1')).toEqual({ owner: null, forget: true })
  expect(cacheOwner(failed({ status: 401 }), 'u1').forget).toBe(true)
  // Outra conta pelo link do e-mail ou pelo 2FA.
  expect(cacheOwner(bia, 'u1')).toEqual({ owner: 'u2', forget: true })
})

test('o cache fica: lendo, queda, conta sem dados e visitante que entra', () => {
  const ana = { data: { user: { id: 'u1' } }, error: null, isPending: false }
  for (const error of [
    new TypeError('Network request failed'),
    { status: 502 },
    { status: 429 }
  ])
    expect(cacheOwner(failed(error), 'u1')).toEqual({
      owner: 'u1',
      forget: false
    })
  expect(cacheOwner({ ...failed(null), isPending: true }, 'u1').forget).toBe(
    false
  )
  expect(cacheOwner({ ...failed(null), isRefetching: true }, 'u1')).toEqual({
    owner: 'u1',
    forget: false
  })
  // Visitante que entra, e o visitante que segue visitante.
  expect(cacheOwner(ana, null).forget).toBe(false)
  expect(cacheOwner(failed(null), null).forget).toBe(false)
  // Conta sem dados: a sessão que chega é a do cookie; o servidor que diz
  // "sem sessão" leva o que a conta leu.
  const fell = cacheOwner(failed(new TypeError('Network request failed')), null)
  expect(fell).toEqual({ owner: '', forget: false })
  expect(cacheOwner(ana, fell.owner).forget).toBe(false)
  expect(cacheOwner(failed(null), fell.owner).forget).toBe(true)
})

test('sessão que uma leitura sem resposta adotaria', () => {
  expect(restorable(stored)).toBe(true)
  // Sair grava `{}` no lugar.
  expect(restorable('{}')).toBe(false)
  expect(restorable(null)).toBe(false)
  expect(restorable('não é JSON')).toBe(false)
})

const signedIn = (id: string): SessionState => ({
  data: { user: { id } },
  error: null,
  isPending: false
})
const pendingState: SessionState = { data: null, error: null, isPending: true }
const signedOut: SessionState = { data: null, error: null, isPending: false }

/** O aparelho: o arquivo das conversas e o app que abre sobre ele. */
function device(text: string | null) {
  const disk = { text, deleteFails: false }
  const file: RecentsFile = {
    get exists() {
      return disk.text !== null
    },
    textSync: () => disk.text ?? '',
    create: () => {
      disk.text = ''
    },
    write: (next) => {
      disk.text = next
    },
    delete: () => {
      if (disk.deleteFails) throw new Error('EPERM')
      disk.text = null
    }
  }
  // O passo da sessão do `auth-client`: a conta lida e a limpeza na troca.
  const open = () => {
    const store = recentsStore<string>(() => file)
    let cacheOf: string | null = null
    const tick = (state: SessionState) => {
      store.setAccount(sessionAccount(state))
      const step = cacheOwner(state, cacheOf)
      cacheOf = step.owner
      if (step.forget) store.forget()
    }
    return { store, tick }
  }
  return { disk, open }
}

test('A sai, apagar falha, B entra e reabre o app: B não lê nada', () => {
  const { disk, open } = device(null)
  disk.deleteFails = true
  let app = open()
  app.tick(signedIn('A'))
  app.store.write(['conversa de A'])
  expect(app.store.read()).toEqual(['conversa de A'])
  app.tick(signedOut)
  expect(app.store.read()).toEqual([])
  app.tick(signedIn('B'))
  expect(app.store.read()).toEqual([])

  // O app reabre com B: a busca com IA lê antes de a sessão chegar.
  app = open()
  expect(app.store.read()).toEqual([])
  app.tick(pendingState)
  expect(app.store.read()).toEqual([])
  app.store.write(['escrita sem sessão'])
  expect(disk.text).toContain('conversa de A')
  app.tick(signedIn('B'))
  expect(app.store.read()).toEqual([])
  // A primeira gravação de B troca o arquivo: o de A sai junto.
  app.store.write(['conversa de B'])
  expect(app.store.read()).toEqual(['conversa de B'])
  expect(disk.text).not.toContain('conversa de A')
})

test('A gravou, B entra com o app fechado e reabre: B não lê, sem apagar nada', () => {
  const { disk, open } = device(null)
  let app = open()
  app.tick(signedIn('A'))
  app.store.write(['conversa de A'])
  // B entrou com o app fechado (outro aparelho, link do e-mail): nada apagou.
  app = open()
  app.tick(signedIn('B'))
  expect(disk.text).toContain('conversa de A')
  expect(app.store.read()).toEqual([])
  // E A, de volta, lê as dela.
  app = open()
  app.tick(signedIn('A'))
  expect(app.store.read()).toEqual(['conversa de A'])
})

test('reabrir sem rede com a mesma conta: o histórico aparece com a sessão recuperada', () => {
  const { open } = device(null)
  let app = open()
  app.tick(signedIn('A'))
  app.store.write(['conversa de A'])
  app = open()
  app.tick(pendingState)
  expect(app.store.read()).toEqual([])
  // A leitura falhou sem resposta e a sessão guardada de A foi adotada.
  app.tick({
    data: { user: { id: 'A' } },
    error: { status: 0 },
    isPending: false
  })
  expect(app.store.read()).toEqual(['conversa de A'])
})

test('arquivo do formato antigo, sem dono, lê vazio', () => {
  const { open } = device(JSON.stringify(['conversa sem dono']))
  const app = open()
  app.tick(signedIn('A'))
  expect(app.store.read()).toEqual([])
})
