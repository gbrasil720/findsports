import type { QueryClient, QueryKey } from '@tanstack/react-query'

/** O que `applyOptimistic` devolve para o `onMutate` e `undoOptimistic` lê. */
export type Optimistic<T> = {
  previous: T | undefined
  generation: number
  applied: boolean
}

/**
 * Troca otimista no cache: cancela a releitura em curso, guarda o valor de
 * antes e grava o novo (`next` devolvendo `undefined` não grava nada). A
 * geração da conta (`accountGeneration`) é lida antes do `await` e conferida
 * antes de gravar: a conta que saiu no meio não recebe o dado da anterior.
 */
export async function applyOptimistic<T>(
  client: QueryClient,
  key: QueryKey,
  next: (previous: T | undefined) => T | undefined,
  generation: () => number
): Promise<Optimistic<T>> {
  const at = generation()
  await client.cancelQueries({ queryKey: key })
  const previous = client.getQueryData<T>(key)
  const value = at === generation() ? next(previous) : undefined
  if (value !== undefined) client.setQueryData(key, value)
  return { previous, generation: at, applied: value !== undefined }
}

/**
 * Desfaz a troca, só na mesma conta. Sem valor de antes (a consulta ainda não
 * tinha chegado), a consulta volta ao começo e busca de novo.
 */
export function undoOptimistic<T>(
  client: QueryClient,
  key: QueryKey,
  context: Optimistic<T> | undefined,
  generation: () => number
) {
  if (!context?.applied || context.generation !== generation()) return
  if (context.previous === undefined)
    void client.resetQueries({ queryKey: key, exact: true })
  else client.setQueryData(key, context.previous)
}
