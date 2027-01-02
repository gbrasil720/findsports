import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { alertFailure } from '@/components/ui'
import { useFan, useWithAccount } from './account'
import { accountGeneration } from './auth-client'
import { applyOptimistic, undoOptimistic } from './optimistic'
import { trpc } from './trpc'

/**
 * Favoritos do torcedor, com a troca otimista: o coração muda no toque (junto
 * com o háptico), não depois de duas idas ao servidor; se o servidor recusar,
 * volta como estava. A lista certa vem no refetch do fim.
 *
 * O bar novo fica num conjunto local até a lista voltar do servidor: Seus bares
 * lê `bar.name` e os jogos de cada linha, e uma linha só com `barId` na lista
 * derrubava o app no build de produção (build 14, ao favoritar).
 */
export function useFavorites() {
  const queryClient = useQueryClient()
  const fan = useFan()
  const withAccount = useWithAccount()
  const favorites = useQuery({
    ...trpc.pubs.getFavorites.queryOptions(),
    enabled: fan
  })
  const key = trpc.pubs.getFavorites.queryKey()
  type List = NonNullable<typeof favorites.data>

  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set())
  const adjust = (barId: string, on: boolean) =>
    setAdding((all) => {
      const next = new Set(all)
      if (on) next.add(barId)
      else next.delete(barId)
      return next
    })
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })
  const add = useMutation(
    trpc.pubs.favorite.mutationOptions({
      onMutate: ({ barId }) => adjust(barId, true),
      onError: alertFailure('Não deu para salvar o bar'),
      onSettled: async (_data, _error, { barId }) => {
        await refresh()
        adjust(barId, false)
      }
    })
  )
  const remove = useMutation(
    trpc.pubs.unfavorite.mutationOptions({
      onMutate: async ({ barId }) => {
        // Tirado logo depois de salvar, antes de a lista voltar: o bar ainda
        // estava no conjunto local e o coração só apagava no segundo toque.
        adjust(barId, false)
        // A lista de antes de tirar, para desfazer se o servidor recusar.
        return applyOptimistic<List>(
          queryClient,
          key,
          (list) => list?.filter((item) => item.barId !== barId),
          accountGeneration
        )
      },
      // Desfaz só na mesma conta: a lista é da conta que tirou o bar.
      onError: (error, _input, context) => {
        undoOptimistic(queryClient, key, context, accountGeneration)
        alertFailure('Não deu para tirar o bar')(error)
      },
      onSettled: refresh
    })
  )

  const ids = useMemo(
    () =>
      new Set([
        ...(favorites.data?.map((item) => item.barId) ?? []),
        ...adding
      ]),
    [favorites.data, adding]
  )
  return {
    ids,
    count: ids.size,
    toggle: (barId: string) =>
      withAccount(
        () =>
          ids.has(barId) ? remove.mutate({ barId }) : add.mutate({ barId }),
        { kind: 'fav', barId }
      )
  }
}
