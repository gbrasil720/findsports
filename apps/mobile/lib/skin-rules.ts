/*
 * "Entrar na pele" no app: as contas puras (o teste roda sem o cliente do
 * better-auth). O estado e as chamadas ficam em `lib/skin.ts`.
 */

/** A parte da faixa abaixo da barra de status. */
export const SKIN_BAND = 36

export type SkinTarget = { id: string; name: string }

/**
 * O que volta quando a pele acaba sozinha: a sessão do admin, tirada do
 * `onside_cookie` antes de entrar. Sem isto ela ficaria só no cookie
 * `admin_session`, que o servidor só lê com a sessão da pele ainda viva.
 */
export type SkinBackup = {
  cookies: string
  target: SkinTarget
  expiresAt: number
}

/**
 * Os cookies do admin a guardar: só o da sessão (o cache dela, `session_data`,
 * é relido e estouraria os 2 kB do Keychain). `null` sem sessão guardada.
 */
export function adminCookies(raw: string | null): string | null {
  try {
    const kept = Object.entries(JSON.parse(raw ?? '{}') ?? {}).filter(
      ([name]) =>
        name.endsWith('.session_token') || name.endsWith('.dont_remember')
    )
    return kept.some(([name]) => name.endsWith('.session_token'))
      ? JSON.stringify(Object.fromEntries(kept))
      : null
  } catch {
    return null
  }
}

/** `raw` (o `onside_cookie`) com mais um cookie, sem validade própria. */
export function withCookie(raw: string | null, name: string, value: string) {
  return JSON.stringify({
    ...JSON.parse(raw || '{}'),
    [name]: { value, expires: null }
  })
}

export function parseBackup(raw: string | null): SkinBackup | null {
  try {
    const backup = JSON.parse(raw || 'null')
    return typeof backup?.cookies === 'string' && backup.target?.id
      ? backup
      : null
  } catch {
    return null
  }
}

/** "em 42 min": arredonda para cima, nunca "0 min". */
export const minutesLeft = (expiresAt: number, now: number) =>
  Math.max(1, Math.ceil((expiresAt - now) / 60_000))

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** A frase da volta sozinha: venceu a hora, ou a sessão caiu antes dela. */
export function endedLine(backup: SkinBackup, now: number) {
  const name = firstName(backup.target.name)
  return now >= backup.expiresAt - 60_000
    ? `A pele de ${name} passou de 1 hora e saiu sozinha.`
    : `A pele de ${name} foi encerrada.`
}
