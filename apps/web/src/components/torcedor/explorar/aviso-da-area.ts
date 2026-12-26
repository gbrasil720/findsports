import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTorcedor } from '@/components/torcedor/shell'
import { mesmaArea } from '@/domain/explorar'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import type { AvisoDaArea } from './jogos-do-dia'

/**
 * O "Avisar quando tiver" da faixa (WEB-578): um aviso por pessoa, ligado só
 * quando é o deste lugar e raio. Visitante passa pela folha de entrar, que
 * liga na volta (`onVisitante` guarda antes o dia, o lugar e o raio na URL).
 */
export function useAvisoDaArea({
  centro,
  raio,
  visivel,
  onVisitante
}: {
  centro: { lat: number; lng: number }
  raio: number
  /** A faixa está na tela: sem ela, nada a buscar. */
  visivel: boolean
  onVisitante: () => Promise<unknown>
}): AvisoDaArea {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { fan, logado, agir, avisar } = useTorcedor()
  const meu = useQuery({
    ...trpc.areaAlerts.mine.queryOptions(),
    enabled: fan && visivel,
    meta: { errorToast: false }
  })
  const aoMudar = (falha: string) => ({
    onSuccess: async (
      aviso: { latitude: number; longitude: number; radiusKm: number } | null
    ) => {
      const queryKey = trpc.areaAlerts.mine.queryKey()
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, aviso)
    },
    onError: (error: unknown) => avisar(getUserFacingMessage(error, falha)),
    meta: { errorToast: false }
  })
  const ligar = useMutation(
    trpc.areaAlerts.turnOn.mutationOptions(
      aoMudar('Não deu para ligar o aviso. Tente de novo.')
    )
  )
  const desligar = useMutation(
    trpc.areaAlerts.turnOff.mutationOptions(
      aoMudar('Não deu para desligar o aviso. Tente de novo.')
    )
  )
  const ligado = Boolean(meu.data && mesmaArea(meu.data, centro, raio))

  return {
    fase: ligar.isPending
      ? 'ligando'
      : desligar.isPending
        ? 'desligando'
        : fan && meu.isPending
          ? 'esperando'
          : ligado
            ? 'ligado'
            : 'desligado',
    onMudar: async () => {
      if (ligado) return desligar.mutate()
      // Só o ponto arredondado sai daqui (~1 km).
      const lat = Math.round(centro.lat * 100) / 100
      const lng = Math.round(centro.lng * 100) / 100
      if (fan)
        return ligar.mutate({ latitude: lat, longitude: lng, radiusKm: raio })
      if (!logado) await onVisitante()
      agir({ tipo: 'area', acao: { tipo: 'area', lat, lng, raio } })
    }
  }
}
