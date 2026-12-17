import { File, Paths } from 'expo-file-system'
import type { Recent, Turn } from './ai-chat'

/*
 * O que a busca com IA guarda da conta no aparelho (o servidor não guarda
 * texto): as conversas recentes, num arquivo, e a conversa aberta, na memória,
 * para sobreviver a fechar a folha. Os dois saem com a conta
 * (`forgetAiRecents`, chamado em `lib/auth-client.ts`).
 */
const RECENTS = 'busca-ia-recentes.json'

export function newConversationId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** A conversa aberta, até o app fechar ou a conta sair. */
export const openConversation: { current: { id: string; turns: Turn[] } } = {
  current: { id: newConversationId(), turns: [] }
}

/** Há conversas guardadas no aparelho (o dono delas é `onside.dono`). */
export function hasAiRecents() {
  try {
    return new File(Paths.document, RECENTS).exists
  } catch {
    return false
  }
}

export function readRecents(): Recent[] {
  try {
    const file = new File(Paths.document, RECENTS)
    return file.exists ? (JSON.parse(file.textSync()) as Recent[]) : []
  } catch {
    return []
  }
}

export function writeRecents(list: Recent[]) {
  try {
    const file = new File(Paths.document, RECENTS)
    if (!file.exists) file.create()
    file.write(JSON.stringify(list))
  } catch {}
}

export function forgetAiRecents() {
  openConversation.current = { id: newConversationId(), turns: [] }
  try {
    const file = new File(Paths.document, RECENTS)
    if (file.exists) file.delete()
  } catch {}
}
