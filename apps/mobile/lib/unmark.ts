import { eventWords } from '@findsports_oficial/db/event-noun'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert } from 'react-native'
import { haptic } from '@/components/motion'
import { errorMessage } from '@/components/ui'
import { trpc } from '@/lib/trpc'

/**
 * "Não vou mais" fora da folha do bar (TestFlight 16): pergunta antes, porque
 * o código do balcão some junto, e desmarca pelo mesmo `attendance.set`.
 * Código validado não volta atrás: quem chama não mostra o botão.
 */

/** O servidor só desmarca antes do jogo e com o bar no ar (`attendance.ts`). */
export function canUnmark(
  game: {
    validated?: boolean | null
    startsAt: string
    barActive?: boolean
    calledOff?: boolean
  },
  now: number
) {
  return (
    !game.validated &&
    game.barActive !== false &&
    !game.calledOff &&
    Date.parse(game.startsAt) > now
  )
}
export function useUnmark(onDone?: () => void) {
  const queryClient = useQueryClient()
  const set = useMutation(
    trpc.attendance.set.mutationOptions({
      onSuccess: async (_, { eventId }) => {
        haptic.select()
        // Tira o jogo do cache já: se a releitura falhar, o código desmarcado
        // não fica na tela nem no aparelho (`useKeepTodayCode` ouve o cache).
        const mine = trpc.attendance.mine.queryKey()
        await queryClient.cancelQueries({ queryKey: mine })
        queryClient.setQueryData(mine, (list) =>
          list?.filter((game) => game.eventId !== eventId)
        )
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.attendance.mine.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pubs.getById.queryKey()
          })
        ])
        onDone?.()
      },
      onError: (error) =>
        Alert.alert(
          errorMessage(error, 'Não deu para desmarcar. Tente de novo.')
        )
    })
  )
  const ask = (game: {
    eventId: string
    barName: string
    code?: string | null
    sportSlug?: string | null
  }) => {
    const w = eventWords(game.sportSlug)
    Alert.alert(
      `Não vai mais a ${w.this} ${w.one}?`,
      game.code
        ? `Seu código do ${game.barName} deixa de valer.`
        : `Sai da sua agenda e da lista de quem vai ao ${game.barName}.`,
      [
        { text: 'Voltar', style: 'cancel' },
        {
          text: 'Não vou mais',
          style: 'destructive',
          onPress: () => set.mutate({ eventId: game.eventId, attending: false })
        }
      ]
    )
  }
  return { ask, busy: set.isPending }
}
