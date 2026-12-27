import type { TRPCError } from '@trpc/server'

const FALHA_INTERNA = 'Não deu certo agora. Tente de novo em instantes.'

/**
 * A frase do erro que sai do servidor. Exceção que ninguém tratou o tRPC
 * embrulha com a mensagem dela ("Failed query: select … params: …"), e o SQL
 * com os parâmetros não vai ao cliente. O 500 escrito por nós tem frase
 * própria, diferente da causa, e passa.
 */
export function mensagemParaOCliente(
  error: Pick<TRPCError, 'code' | 'message' | 'cause'>
): string {
  return error.code === 'INTERNAL_SERVER_ERROR' &&
    error.cause &&
    error.message === error.cause.message
    ? FALHA_INTERNA
    : error.message
}
