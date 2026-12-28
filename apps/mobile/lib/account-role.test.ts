import { expect, test } from 'bun:test'
import {
  accountKind,
  devScreenOpen,
  leavesRoute,
  needsAccount,
  roleToStore
} from './account-role'

test('com sessão, o papel é o do servidor, não o guardado', () => {
  expect(accountKind('fan', 'pub', false)).toBe('fan')
  expect(accountKind('pub', 'fan', true)).toBe('pub')
  expect(accountKind('admin', 'fan', false)).toBe('fan')
})

test('conta sem dados: vale o papel guardado da última sessão boa', () => {
  expect(accountKind(undefined, 'fan', true)).toBe('fan')
  expect(accountKind(undefined, 'pub', true)).toBe('pub')
})

test('conta sem dados e sem papel guardado: nenhum, sem chutar', () => {
  expect(accountKind(undefined, null, true)).toBeNull()
  expect(accountKind(undefined, 'admin', true)).toBeNull()
})

test('visitante não herda o papel guardado', () => {
  expect(accountKind(undefined, 'fan', false)).toBeNull()
  expect(accountKind(undefined, 'pub', false)).toBeNull()
})

const offline = new TypeError('Network request failed')

test('sessão boa grava o papel', () => {
  const state = (role: string) => ({
    data: { user: { role } },
    error: null,
    isPending: false
  })
  expect(roleToStore(state('fan'))).toBe('fan')
  expect(roleToStore(state('pub'))).toBe('pub')
  expect(roleToStore(state('admin'))).toBe('fan')
  expect(roleToStore(state('outro'))).toBeNull()
})

test('o servidor tirou da conta: apaga', () => {
  expect(roleToStore({ data: null, error: null, isPending: false })).toBeNull()
  expect(
    roleToStore({
      data: null,
      error: { status: 401, statusText: 'Unauthorized' },
      isPending: false
    })
  ).toBeNull()
})

test('lendo, ou sem resposta do servidor: deixa como está', () => {
  expect(
    roleToStore({ data: null, error: null, isPending: true })
  ).toBeUndefined()
  expect(
    roleToStore({
      data: null,
      error: null,
      isPending: false,
      isRefetching: true
    })
  ).toBeUndefined()
  expect(
    roleToStore({ data: null, error: offline, isPending: false })
  ).toBeUndefined()
  expect(
    roleToStore({
      data: null,
      error: { status: 502, statusText: 'Bad Gateway' },
      isPending: false
    })
  ).toBeUndefined()
})

test('bar sem dados em tela do torcedor volta à abertura', () => {
  for (const segment of ['(fan)', 'avisos', 'amigos', 'vou', 'hoje'])
    expect(leavesRoute('pub', true, segment)).toBe(true)
})

test('torcedor sem dados em tela do bar volta à abertura', () => {
  for (const segment of ['(bar)', 'comanda', 'novo-jogo'])
    expect(leavesRoute('fan', true, segment)).toBe(true)
})

test('cada papel fica nas suas telas e nas dos dois', () => {
  expect(leavesRoute('fan', true, '(fan)')).toBe(false)
  expect(leavesRoute('pub', true, '(bar)')).toBe(false)
  for (const segment of [undefined, 'bar', 'configuracoes', 'legal'])
    for (const kind of ['fan', 'pub'] as const)
      expect(leavesRoute(kind, true, segment)).toBe(false)
})

test('papel desconhecido só fica na abertura e nas telas dos dois', () => {
  expect(leavesRoute(null, true, '(fan)')).toBe(true)
  expect(leavesRoute(null, true, '(bar)')).toBe(true)
  expect(leavesRoute(null, true, 'bar')).toBe(false)
})

test('com a sessão, cada papel também volta das telas do outro', () => {
  expect(leavesRoute('pub', false, '(fan)')).toBe(true)
  expect(leavesRoute('fan', false, 'comanda')).toBe(true)
  expect(leavesRoute('fan', false, '(fan)')).toBe(false)
  expect(leavesRoute('pub', false, 'bar')).toBe(false)
})

test('visitante fica nas telas do torcedor', () => {
  expect(leavesRoute(null, false, '(fan)')).toBe(false)
  expect(leavesRoute(null, false, 'hoje')).toBe(false)
})

test('admin usa o app como torcedor e abre todas as telas', () => {
  expect(accountKind('admin', null, false)).toBe('fan')
  expect(
    roleToStore({
      data: { user: { role: 'admin' } },
      error: null,
      isPending: false
    })
  ).toBe('fan')
  expect(leavesRoute('fan', false, '(bar)', true)).toBe(false)
  expect(leavesRoute('fan', false, '(bar)')).toBe(true)
})

test('só com conta: a pilha do Você, a medalha e o perfil de amigo', () => {
  for (const screen of [
    'perfil',
    'conquistas',
    'amigos',
    'ranking',
    'ranking-cidade'
  ])
    expect(needsAccount(['(fan)', 'voce', screen])).toBe(true)
  expect(needsAccount(['conquista', '[id]'])).toBe(true)
  expect(needsAccount(['amigo', '[id]'])).toBe(true)
})

test('só com conta: Avisos, o nível, o pós-jogo e o código de convite', () => {
  for (const segments of [
    ['avisos'],
    ['nivel'],
    ['pos-jogo', '[eventId]'],
    ['meu-codigo']
  ])
    expect(needsAccount(segments)).toBe(true)
})

test('só com conta: Seus bares, as sugestões, amigos, a IA e a conta', () => {
  expect(needsAccount(['(fan)', 'favoritos'])).toBe(true)
  expect(needsAccount(['(fan)', 'agenda'])).toBe(true)
  for (const root of [
    'bares-pra-voce',
    'por-que',
    'contatos',
    'amigos-busca',
    'busca-ia',
    'configuracoes',
    'aparelhos',
    'senha',
    'duas-etapas'
  ])
    expect(needsAccount([root])).toBe(true)
})

test('cidade, raio, filtros, termos e o convite seguem sem conta', () => {
  for (const root of ['cidade', 'filtros', 'atalhos', 'legal', 'busca'])
    expect(needsAccount([root])).toBe(false)
  expect(needsAccount(['convite', '[code]'])).toBe(false)
})

test('o código do balcão pede conta, menos guardado no aparelho', () => {
  expect(needsAccount(['codigo', '[eventId]'])).toBe(true)
  expect(needsAccount(['codigo', '[eventId]'], true)).toBe(false)
  // O código guardado só abre a tela dele.
  expect(needsAccount(['avisos'], true)).toBe(true)
  expect(needsAccount(['(fan)', 'voce', 'conquistas'], true)).toBe(true)
})

test('o menu Você, o Explorar e a página do bar abrem sem conta', () => {
  for (const segments of [
    [],
    ['(fan)', 'voce'],
    ['(fan)', 'explore'],
    ['bar', '[id]'],
    ['entrar']
  ])
    expect(needsAccount(segments)).toBe(false)
})

test('navegador DEV: o dublê da IA e os estados abrem sem conta, só em DEV', () => {
  expect(devScreenOpen('busca-ia', { dubla: '1' }, true)).toBe(true)
  expect(devScreenOpen('bares-pra-voce', { estado: 'vazio' }, true)).toBe(true)
  expect(devScreenOpen('busca-ia', {}, true)).toBe(false)
  expect(devScreenOpen('bares-pra-voce', { dubla: '1' }, true)).toBe(false)
  expect(devScreenOpen('senha', { dubla: '1', estado: 'x' }, true)).toBe(false)
  // Em produção, nada muda.
  expect(devScreenOpen('busca-ia', { dubla: '1' }, false)).toBe(false)
  expect(devScreenOpen('bares-pra-voce', { estado: 'vazio' }, false)).toBe(
    false
  )
})
