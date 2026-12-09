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
export function useUnmark(onDone?: () => void) {
  const queryClient = useQueryClient()
  const set = useMutation(
    trpc.attendance.set.mutationOptions({
      onSuccess: async () => {
        haptic.select()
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
