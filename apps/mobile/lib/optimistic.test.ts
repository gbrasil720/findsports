import { describe, expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { applyOptimistic, undoOptimistic } from './optimistic'

const key = ['times']

describe('troca otimista no cache', () => {
  test('desfaz para o valor de antes', async () => {
    const client = new QueryClient()
    client.setQueryData(key, ['A'])
    const gen = () => 1
    const context = await applyOptimistic<string[]>(
      client,
      key,
      () => ['A', 'B'],
      gen
    )
    expect(client.getQueryData<string[]>(key)).toEqual(['A', 'B'])
    undoOptimistic(client, key, context, gen)
    expect(client.getQueryData<string[]>(key)).toEqual(['A'])
  })

  test('sem dado antes, desfazer volta a consulta ao começo', async () => {
    const client = new QueryClient()
    const gen = () => 1
    const context = await applyOptimistic<string[]>(
      client,
      key,
      () => ['B'],
      gen
    )
    expect(context.previous).toBeUndefined()
    expect(client.getQueryData<string[]>(key)).toEqual(['B'])
    undoOptimistic(client, key, context, gen)
    expect(client.getQueryData<string[]>(key)).toBeUndefined()
  })

  test('conta que muda durante o cancelamento não recebe o dado da anterior', async () => {
    const client = new QueryClient()
    let generation = 1
    const gen = () => generation
    // Uma releitura em curso: o cancelamento espera por ela.
    client
      .fetchQuery({
        queryKey: key,
        queryFn: () => new Promise<string[]>(() => {})
      })
      .catch(() => {})
    const pending = applyOptimistic<string[]>(
      client,
      key,
      () => ['da conta A'],
      gen
    )
    generation++
    const context = await pending
    expect(context.applied).toBe(false)
    expect(client.getQueryData<string[]>(key)).toBeUndefined()
    // E o desfazer de uma troca não aplicada não mexe em nada.
    client.setQueryData(key, ['da conta B'])
    undoOptimistic(client, key, context, gen)
    expect(client.getQueryData<string[]>(key)).toEqual(['da conta B'])
  })

  test('desfazer depois de a conta mudar não grava a anterior', async () => {
    const client = new QueryClient()
    client.setQueryData(key, ['A'])
    let generation = 1
    const gen = () => generation
    const context = await applyOptimistic<string[]>(
      client,
      key,
      () => ['A', 'B'],
      gen
    )
    generation++
    client.setQueryData(key, ['da conta B'])
    undoOptimistic(client, key, context, gen)
    expect(client.getQueryData<string[]>(key)).toEqual(['da conta B'])
  })

  test('next sem valor não grava', async () => {
    const client = new QueryClient()
    const context = await applyOptimistic<string[]>(
      client,
      key,
      (old) => old?.filter((item) => item !== 'A'),
      () => 1
    )
    expect(context.applied).toBe(false)
    expect(client.getQueryData<string[]>(key)).toBeUndefined()
  })
})
