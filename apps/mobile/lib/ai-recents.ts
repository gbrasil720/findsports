import { File, Paths } from 'expo-file-system'
import type { Recent, Turn } from './ai-chat'
import { recentsStore } from './recents-store'

/*
 * O que a busca com IA guarda da conta no aparelho (o servidor não guarda
 * texto): as conversas recentes, num arquivo por conta, e a conversa aberta, na
 * memória, para sobreviver a fechar a folha. As recentes ficam no aparelho
 * quando a conta sai e só abrem para ela (`recentsStore`); a conversa aberta
 * sai com a conta (`forgetOpenConversation`, chamado em `lib/auth-client.ts`).
 */
const recentsFile = (account: string) =>
  new File(Paths.document, `busca-ia-recentes-${account}.json`)

// Até 27/12/2026 era um arquivo só, com a dona dentro: passa a ser o dela.
try {
  const old = new File(Paths.document, 'busca-ia-recentes.json')
  if (old.exists) {
    const { owner } = JSON.parse(old.textSync())
    if (typeof owner === 'string' && !recentsFile(owner).exists)
      old.move(recentsFile(owner))
    else old.delete()
  }
} catch {}

export function newConversationId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** A conversa aberta, até o app fechar ou a conta sair. */
export const openConversation: { current: { id: string; turns: Turn[] } } = {
  current: { id: newConversationId(), turns: [] }
}

const store = recentsStore<Recent>(recentsFile)

export const readRecents = store.read
export const writeRecents = store.write
/** A conta da sessão lida (`sessionAccount`, em `auth-client`). */
export const setAiRecentsAccount = store.setAccount
/** Apaga as conversas guardadas de uma conta, quando ela é excluída. */
export const deleteAiRecents = store.forget

/** Esquece a conversa aberta, quando a conta sai. */
export function forgetOpenConversation() {
  openConversation.current = { id: newConversationId(), turns: [] }
}
