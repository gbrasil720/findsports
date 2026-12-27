import { getErrorStatus } from '@findsports_oficial/api/lib/transient-error'
import {
  IMPERSONATION_MODE_COOKIE,
  type ImpersonationMode,
  impersonationModeCookieValue,
  impersonationModeFrom,
  READ_ONLY_IMPERSONATION_MESSAGE
} from '@findsports_oficial/auth/impersonation-mode'
import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'
import { type AuthFailure, settleAuth } from './auth-attempt'
import {
  authClient,
  onAuthRefused,
  readCookies,
  sessionAtom,
  writeCookies
} from './auth-client'
import { queryClient } from './query-client'
import {
  adminCookies,
  endedLine,
  parseBackup,
  type SkinBackup,
  type SkinTarget,
  withCookie
} from './skin-rules'
import { isSignedOut } from './stored-session'

/*
 * "Entrar na pele" (impersonar) no app, como no Houdini: o admin entra na
 * conta de alguém, começa em "Só olhar" e volta para a dele. Quem manda é o
 * servidor: 2FA para entrar, 1 h de sessão, recusa de escrita em "Só olhar" e
 * a linha no Grimório. Aqui ficam a troca de sessão no aparelho e a volta
 * sozinha.
 */

/** O aviso no pé da tela: escrita recusada em "Só olhar", ou a volta. */
type Notice =
  | { kind: 'blocked' }
  | { kind: 'ended'; target: SkinTarget; line: string }
  | null

let notice: Notice = null
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const setNotice = (next: Notice) => {
  notice = next
  emit()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useSkinNotice = () => useSyncExternalStore(subscribe, () => notice)
export const clearSkinNotice = () => setNotice(null)

const current = () => {
  const data = sessionAtom.get().data
  return data?.session.impersonatedBy ? data : null
}
/** O modo mora no cookie, preso à sessão: sem ele, "Só olhar". */
const currentMode = (): ImpersonationMode => {
  const skin = current()
  // Fora da pele não abre o Keychain: `useStatusBar` passa aqui a cada
  // renderização de quase toda tela.
  return skin
    ? impersonationModeFrom(authClient.getCookie(), skin.session.id)
    : 'look'
}

/** A pele em que o admin está, ou `null` na própria conta. */
export function useSkin() {
  const data = authClient.useSession().data
  const mode = useSyncExternalStore(subscribe, currentMode)
  if (!data?.session.impersonatedBy) return null
  const { user, session } = data
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    mode,
    expiresAt: new Date(session.expiresAt).getTime()
  }
}

/**
 * A cor da barra de status: a da faixa na pele, senão a pedida pela tela. Na
 * renderização, passe o modo do `useSkin`: lido por dentro, o React Compiler
 * guardaria a resposta antiga.
 */
export function skinBarStyle<T extends string>(
  asked: T,
  mode: ImpersonationMode | null = current() ? currentMode() : null
) {
  return mode === null ? asked : mode === 'act' ? 'dark' : 'light'
}

const BACKUP_KEY = 'onside.pele'
const readBackup = () => parseBackup(SecureStore.getItem(BACKUP_KEY))

/** Espera a sessão que `test` aceita chegar; `false` se não veio em 10 s. */
function sessionArrived(test: (data: SessionData) => boolean) {
  return new Promise<boolean>((resolve) => {
    let stop = () => {}
    const finish = (arrived: boolean) => {
      clearTimeout(timer)
      // `subscribe` chama já na hora, antes de devolver o cancelamento.
      setTimeout(() => stop(), 0)
      resolve(arrived)
    }
    const timer = setTimeout(() => finish(false), 10_000)
    stop = sessionAtom.subscribe(({ data }) => {
      if (data && test(data)) finish(true)
    })
  })
}
type SessionData = NonNullable<ReturnType<typeof sessionAtom.get>['data']>

const SESSION_LOST: AuthFailure = {
  status: 0,
  statusText: '',
  message: 'A sessão não chegou.'
}

/** Entra na conta. Devolve a falha, ou `null` com a sessão nova já lida. */
export async function enterSkin(
  target: SkinTarget
): Promise<AuthFailure | null> {
  const cookies = adminCookies(readCookies())
  const result = await settleAuth(
    authClient.admin.impersonateUser({ userId: target.id })
  )
  if (result.error) return result.error as AuthFailure
  if (cookies && result.data)
    SecureStore.setItem(
      BACKUP_KEY,
      JSON.stringify({
        cookies,
        target,
        expiresAt: new Date(result.data.session.expiresAt).getTime()
      } satisfies SkinBackup)
    )
  clearSkinNotice()
  return (await sessionArrived((data) => data.user.id === target.id))
    ? null
    : SESSION_LOST
}

/** Volta para a conta do admin. Devolve a falha, ou `null`. */
export async function leaveSkin(): Promise<AuthFailure | null> {
  const result = await settleAuth(authClient.admin.stopImpersonating())
  if (result.error) {
    const failure = result.error as AuthFailure
    // Sem resposta, a pele segue viva no servidor: tentar de novo a encerra e
    // registra. Recusa é a sessão que já acabou: vale a cópia do aparelho.
    // 429 é só espera: a pele também segue viva.
    const status = getErrorStatus(failure) ?? 0
    const over = status >= 400 && status < 500 && status !== 429
    if (!over || !(await restoreAdmin())) return failure
  }
  return (await sessionArrived((data) => !data.session.impersonatedBy))
    ? null
    : SESSION_LOST
}

/** Troca "Só olhar" / "Pode agir": o servidor registra, depois o modo vale. */
export async function setSkinMode(
  mode: ImpersonationMode
): Promise<AuthFailure | null> {
  const skin = current()
  if (!skin) return null
  const result = await settleAuth(
    authClient.$fetch('/impersonation-mode', { method: 'POST', body: { mode } })
  )
  if (result.error) return result.error as AuthFailure
  await writeCookies(
    withCookie(
      readCookies(),
      IMPERSONATION_MODE_COOKIE,
      impersonationModeCookieValue(skin.session.id, mode)
    )
  )
  emit()
  return null
}

async function restoreAdmin() {
  const backup = readBackup()
  if (!backup) return null
  // Uma vez só: se a sessão do admin também acabou, a pessoa vira visitante.
  SecureStore.setItem(BACKUP_KEY, '')
  // Lendo, e não "sem sessão": o guarda de rotas não a trata como visitante.
  sessionAtom.set({
    ...sessionAtom.get(),
    data: null,
    error: null,
    isPending: true
  })
  await writeCookies(backup.cookies)
  authClient.$store.notify('$sessionSignal')
  return backup
}

/** A pele acabou sem ninguém sair dela: volta à conta do admin e avisa. */
export async function endSkin() {
  const backup = await restoreAdmin()
  if (backup)
    setNotice({
      kind: 'ended',
      target: backup.target,
      line: endedLine(backup, Date.now())
    })
}

sessionAtom.subscribe((session) => {
  if (session.isPending || session.isRefetching) return
  if (isSignedOut(session)) endSkin()
  // A conta do admin de volta: a cópia dela não serve mais. Com erro, `data` é
  // a de antes de entrar (a releitura caiu), e a cópia ainda é a única volta.
  else if (
    session.data &&
    !session.error &&
    !session.data.session.impersonatedBy &&
    readBackup()
  )
    SecureStore.setItem(BACKUP_KEY, '')
})

// Escrita recusada em "Só olhar", venha do tRPC (`useMutation`) ou do
// better-auth: o mesmo aviso em qualquer tela. O que grava sozinho ao abrir a
// tela leva `meta: { quiet: true }` e fica calado.
const refused = (error: unknown) => {
  if ((error as Error | null)?.message === READ_ONLY_IMPERSONATION_MESSAGE)
    setNotice({ kind: 'blocked' })
}
onAuthRefused(refused)
queryClient.getMutationCache().subscribe((event) => {
  if (
    event.type === 'updated' &&
    event.action.type === 'error' &&
    !event.mutation.meta?.quiet
  )
    refused(event.action.error)
})
