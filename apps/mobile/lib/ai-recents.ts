import { File, Paths } from 'expo-file-system'
import type { Recent, Turn } from './ai-chat'
import { recentsStore } from './recents-store'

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

const store = recentsStore<Recent>(() => new File(Paths.document, RECENTS))

/** Há conversas guardadas no aparelho (o dono delas é `onside.dono`). */
export const hasAiRecents = store.has
export const readRecents = store.read
export const writeRecents = store.write
/** Abre ou fecha o arquivo para a sessão lida (`recentsOpen`, em `auth-client`). */
export const setAiRecentsOpen = store.setOpen

/**
 * Apaga as conversas guardadas. `false` se o arquivo não saiu: aí o dono
 * gravado não muda (`ownersStep`), e ele segue fechado para a outra conta.
 */
export const deleteAiRecents = store.forget

/** Esquece a conversa aberta, quando a conta sai. */
export function forgetOpenConversation() {
  openConversation.current = { id: newConversationId(), turns: [] }
}
