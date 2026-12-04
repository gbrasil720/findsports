import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

import { spellInfo } from './spells'

/*
 * Fora da rota de propósito: o separador do TanStack deixa na parte da rota
 * que vai para o JavaScript de entrada o que não é o componente, e o
 * `spells` (com o registro do app_config) ia junto para toda página.
 */

// WEB-387: passado o prazo, o feitiço volta ao padrão sozinho.
export const PRAZOS = [
  { label: '15 min', minutes: 15 },
  { label: '1 h', minutes: 60 },
  { label: '24 h', minutes: 24 * 60 },
  { label: 'Sem prazo', minutes: null }
] as const

/** O aviso depois de gravar: o que mudou e por quanto tempo. */
function doneMessage(
  key: string,
  value: unknown,
  minutes: number | null | undefined
) {
  if (key === 'app.maintenance') {
    return (value as { on: boolean }).on
      ? 'App em manutenção.'
      : 'App de volta ao ar.'
  }
  const por = PRAZOS.find((p) => p.minutes === minutes && minutes)
  const name = spellInfo(key).name
  const state =
    typeof value === 'boolean' ? (value ? 'ligado' : 'desligado') : 'lançado'
  return `${name}: ${state}${por ? ` por ${por.label}` : ''}.`
}

export function useSpellMutations(onDone: () => void) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: trpc.appConfig.list.queryKey() })
  const set = useMutation(
    trpc.appConfig.set.mutationOptions({
      onSuccess: async (r, input) => {
        toast.success(doneMessage(r.key, input.value, input.expiresInMinutes))
        onDone()
        await reload()
      },
      onError: (error) =>
        toast.error(
          error.data?.code === 'BAD_REQUEST'
            ? `Valor recusado. ${error.message}`
            : getUserFacingMessage(error, 'Não foi possível mudar o feitiço.')
        )
    })
  )
  const reset = useMutation(
    trpc.appConfig.reset.mutationOptions({
      onSuccess: async (r) => {
        toast.success(`${spellInfo(r.key).name} voltou ao padrão.`)
        onDone()
        await reload()
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível voltar ao padrão.')
        )
    })
  )
  return { set, reset, busy: set.isPending || reset.isPending }
}

export type SpellMutations = ReturnType<typeof useSpellMutations>
