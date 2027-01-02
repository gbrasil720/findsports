import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useCallback, useState } from 'react'
import type { Ajuste } from './hoje-semana'
import { shiftDay } from './noite'

/*
 * O que o dono já decidiu na semana pronta e que ainda não é dado do servidor:
 * os jogos que tirou, a hora e o canal que corrigiu, "não vou passar nada", o
 * "Vai passar" do dia e o cartaz que já mandou. Fica no navegador, por bar, e
 * recomeça na segunda.
 */

export type SemanaLocal = {
  semana: string
  escolhas: Record<string, boolean>
  /** "Não vou passar nada esta semana": sugestão nova não volta marcada. */
  nada: boolean
  ajustes: Record<string, Ajuste>
  /** Jogos do dia que o dono confirmou, por id. */
  passa: string[]
  /** A versão do último cartaz da semana mandado. */
  cartaz: string | null
}

/** A segunda-feira da semana de `now`, em Brasília. */
export function segundaDa(now: number): string {
  const dia = brasiliaDay(now)
  return shiftDay(dia, -((new Date(`${dia}T12:00:00Z`).getUTCDay() + 6) % 7))
}

const vazia = (semana: string): SemanaLocal => ({
  semana,
  escolhas: {},
  nada: false,
  ajustes: {},
  passa: [],
  cartaz: null
})

const chave = (barId: string) => `onside:semana:${barId}`

function ler(barId: string, semana: string): SemanaLocal {
  try {
    const salvo = JSON.parse(localStorage.getItem(chave(barId)) ?? 'null')
    if (salvo?.semana === semana) return { ...vazia(semana), ...salvo }
  } catch {
    // Sem armazenamento, ou texto estragado: a semana começa do zero.
  }
  return vazia(semana)
}

export function useSemanaLocal(barId: string, now: number) {
  const semana = segundaDa(now)
  const [guardada, setGuardada] = useState(() => ler(barId, semana))
  // A aba aberta desde domingo começa a semana nova.
  const local = guardada.semana === semana ? guardada : vazia(semana)
  const mudar = useCallback(
    (parte: (atual: SemanaLocal) => Partial<SemanaLocal>) =>
      setGuardada((antes) => {
        const atual = antes.semana === semana ? antes : vazia(semana)
        const nova = { ...atual, ...parte(atual) }
        try {
          localStorage.setItem(chave(barId), JSON.stringify(nova))
        } catch {
          // Vale só até recarregar.
        }
        return nova
      }),
    [barId, semana]
  )
  return [local, mudar] as const
}
