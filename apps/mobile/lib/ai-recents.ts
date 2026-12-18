import { File, Paths } from 'expo-file-system'
import type { Recent, Turn } from './ai-chat'
import { recentsStore } from './recents-store'

/*
 * O que a busca com IA guarda da conta no aparelho (o servidor não guarda
 * texto): as conversas recentes, num arquivo, e a conversa aberta, na memória,
 * para sobreviver a fechar a folha. As conversas só abrem para a conta dona
 * delas (`recentsStore`); a conversa aberta sai com a conta
 * (`forgetOpenConversation`, chamado em `lib/auth-client.ts`).
 */
const RECENTS = 'busca-ia-recentes.json'

export function newConversationId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** A conversa aberta, até o app fechar ou a conta sair. */
export const openConversation: { current: { id: string; turns: Turn[] } } = {
  current: { id: newConversationId(), turns: [] }
}

const store = recentsStore<Recent>(() => new File(Paths.document, RECENTS))

export const readRecents = store.read
export const writeRecents = store.write
/** A conta da sessão lida (`sessionAccount`, em `auth-client`). */
export const setAiRecentsAccount = store.setAccount
/** Apaga as conversas guardadas, como limpeza: a leitura já é só da dona. */
export const deleteAiRecents = store.forget

/** Esquece a conversa aberta, quando a conta sai. */
export function forgetOpenConversation() {
  openConversation.current = { id: newConversationId(), turns: [] }
}
