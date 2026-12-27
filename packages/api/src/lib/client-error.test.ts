import { expect, it } from 'bun:test'
import { TRPCError } from '@trpc/server'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'

import { publicProcedure, router } from '../index'

const app = router({
  sql: publicProcedure.query(() => {
    throw new Error('Failed query: select * from "user"\nparams: ana@x.com')
  }),
  nossa: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Não conseguimos enviar agora.',
      cause: new Error('smtp 500')
    })
  }),
  regra: publicProcedure.query(() => {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'CNPJ inválido.' })
  })
})

async function mensagem(path: string) {
  const response = await fetchRequestHandler({
    endpoint: '/api/trpc',
    req: new Request(`http://x/api/trpc/${path}`),
    router: app,
    createContext: () => ({ session: null, headers: new Headers() }) as never
  })
  return ((await response.json()) as { error: { message: string } }).error
    .message
}

it('a exceção sem tratamento chega sem o SQL nem os parâmetros', async () => {
  expect(await mensagem('sql')).toBe(
    'Não deu certo agora. Tente de novo em instantes.'
  )
})

it('a frase escrita por nós passa inteira', async () => {
  expect(await mensagem('nossa')).toBe('Não conseguimos enviar agora.')
  expect(await mensagem('regra')).toBe('CNPJ inválido.')
})
