/*
 * O que sai para o Sentry, igual no Worker, no navegador e no app. Puro: os
 * três importam daqui, cada um com a sua versão do SDK.
 *
 * A regra é a do log (`observability.ts`): nada de entrada do usuário nem de
 * identificador de pessoa. O erro do Drizzle traz os parâmetros da consulta
 * na mensagem (`\nparams: …`), e a URL do tRPC leva a entrada inteira, com a
 * localização: os dois saem antes do envio.
 */

/** Texto sem parâmetros de SQL, query de URL, token do reset, e-mail nem id de pessoa. */
export function limparTexto(texto: string): string {
  return texto
    .replace(/\nparams:[\s\S]*$/, '\nparams: [apagado]')
    .replace(/((?:https?:\/|onside:\/)?\/[^\s?#"']*)[?#]\S*/g, '$1')
    .replace(/(\/reset-password\/)[^\s/?#"']+/g, '$1[token]')
    .replace(/\b(users|pessoas)\/[\w-]+/g, '$1/[id]')
    .replace(/\bcus_\w+/g, '[cliente]')
    .replace(/[^\s@"'<>()=:,]+@[^\s@"'<>()=:,]+\.[a-z]{2,}/gi, '[e-mail]')
}

/** Campos de log que dizem quem é a pessoa: a linha vai sem eles. */
const ID_DE_PESSOA =
  /^(user|target|customer|actor|admin|fan|owner|viewer|friend|person)_?id$/i

/** Limpa todo texto dentro de um valor de JSON e tira os ids de pessoa. */
function limpar<T>(valor: T, nivel = 0): T {
  if (typeof valor === 'string') return limparTexto(valor) as T
  if (typeof valor !== 'object' || valor === null || nivel > 6) return valor
  if (Array.isArray(valor)) return valor.map((v) => limpar(v, nivel + 1)) as T
  return Object.fromEntries(
    Object.entries(valor)
      .filter(([k]) => !ID_DE_PESSOA.test(k))
      .map(([k, v]) => [k, limpar(v, nivel + 1)])
  ) as T
}

type Evento = {
  message?: string
  transaction?: string
  fingerprint?: string[]
  exception?: {
    values?: Array<{ value?: string; mechanism?: { synthetic?: boolean } }>
  }
  request?: { url?: string; method?: string; headers?: Record<string, string> }
  user?: unknown
  extra?: Record<string, unknown>
  breadcrumbs?: Array<{ message?: string; data?: Record<string, unknown> }>
}

/**
 * Exceção de verdade. O SDK põe uma `synthetic` em todo `console.error` sem
 * `Error`, só para dar a pilha.
 */
function temExcecao(evento: Evento): boolean {
  return (evento.exception?.values ?? []).some((v) => !v.mechanism?.synthetic)
}

/**
 * As linhas `console.error(JSON.stringify({ evt, … }))` do servidor viram um
 * problema por nome (`evt`, `event` ou `msg`), com o resto em `extra`.
 */
function porNome(evento: Evento): string | undefined {
  if (temExcecao(evento) || !evento.message?.startsWith('{')) return undefined
  try {
    const linha = JSON.parse(evento.message) as Record<string, unknown>
    const nome = linha.evt ?? linha.event ?? linha.msg
    if (typeof nome !== 'string') return undefined
    evento.message = nome
    evento.fingerprint = [nome]
    evento.extra = linha
    for (const v of evento.exception?.values ?? []) v.value = nome
    return nome
  } catch {
    return undefined
  }
}

/** `beforeSend`: limpa o evento, ou o descarta com `null`. */
export function limparEventoSentry<T extends object>(original: T): T | null {
  const evento = original as Evento
  // A falha do tRPC já foi enviada com a pilha (`index.ts`); esta é a linha
  // de log dela.
  if (porNome(evento) === 'trpc') return null
  // O better-auth escreve senha errada e conta inexistente como erro, com o
  // e-mail junto. A falha de verdade dele vem com a exceção.
  if (!temExcecao(evento) && evento.message?.includes('[Better Auth]'))
    return null

  if (evento.message) evento.message = limparTexto(evento.message)
  if (evento.transaction) evento.transaction = limparTexto(evento.transaction)
  for (const erro of evento.exception?.values ?? [])
    if (erro.value) erro.value = limparTexto(erro.value)
  if (evento.extra) evento.extra = limpar(evento.extra)
  if (evento.breadcrumbs) evento.breadcrumbs = limpar(evento.breadcrumbs)
  if (evento.request) {
    const { url, method, headers } = evento.request
    // O navegador é lido do `User-Agent`; o resto (cookie, IP) não vai.
    const ua = headers?.['User-Agent'] ?? headers?.['user-agent']
    evento.request = {
      url: url && limparTexto(url),
      method,
      ...(ua ? { headers: { 'User-Agent': ua } } : {})
    }
  }
  delete evento.user
  return original
}
