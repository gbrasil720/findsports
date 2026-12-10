import type { Dubla } from './ai-dubla'
import type { ChatEvent, ConfirmInput, ConverseInput } from './ai-events'
import { askForPush } from './push'
import { queryClient } from './query-client'
import { trpcClient } from './trpc'

/*
 * De onde vêm os eventos da busca com IA: `ai.converse` (tRPC em fluxo,
 * `httpBatchStreamLink`) e `ai.confirm`, ou o dublê em desenvolvimento.
 * O dublê entra por `require` dentro do `__DEV__`: assim ele (e o pior caso
 * de `ai-chat-demo`) sai do bundle de produção.
 */
type DublaModule = typeof import('./ai-dubla')
const server = trpcClient

export async function* converse(
  input: ConverseInput,
  signal: AbortSignal,
  dubla: { mode: Dubla; hold?: boolean } | null,
  replay?: ChatEvent[]
): AsyncGenerator<ChatEvent> {
  // `busca-ia?replay=<run_id>`: a conversa gravada de uma conta de teste
  // (`ai.replay`), de novo na tela, com um respiro entre os eventos.
  if (__DEV__ && replay) {
    for (const event of replay) {
      if (signal.aborted) return
      await new Promise((r) => setTimeout(r, event.type === 'text' ? 30 : 400))
      yield event
    }
    return
  }
  if (__DEV__ && dubla) {
    const { dublaConverse }: DublaModule = require('./ai-dubla')
    yield* dublaConverse(input, signal, dubla)
    return
  }
  yield* await server.ai.converse.mutate(input, { signal })
}

/**
 * O "parar" da 24b: o servidor não chama o modelo de novo e a pergunta não
 * desconta do limite (WEB-430). Falhar aqui não muda a tela, que já parou.
 */
export const stop = (runId: string, dubla: boolean) => {
  if (__DEV__ && dubla) return
  server.ai.stop.mutate({ runId }).catch(() => {})
}

export const confirm = (input: ConfirmInput, dubla: boolean) =>
  __DEV__ && dubla
    ? (require('./ai-dubla') as DublaModule).dublaConfirm(input)
    : server.ai.confirm.mutate(input).then((result) => {
        // O "Confirmar" marca presença, chama amigo ou lembra, fora do
        // `useMutation`: o cache vence como numa mutation (`query-client.ts`).
        queryClient.invalidateQueries({ refetchType: 'none' })
        // Lembrete e chamado geram aviso: é a hora de pedir o push (WEB-416).
        askForPush()
        return result
      })
