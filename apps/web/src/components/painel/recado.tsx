import type { ReactNode } from 'react'
import type { JulesEstado } from '@/components/jules/jules'
import { JulesDoPainel } from './pecas'

/**
 * O recado do Jules em Hoje: um por vez, sempre no mesmo lugar, com o Jules na
 * forma do assunto. `fala` é o maior, para quando o trabalho é espalhar.
 */
export function Recado({
  estado,
  titulo,
  texto,
  fala = false,
  acoes,
  children
}: {
  estado: JulesEstado
  titulo: string
  texto?: ReactNode
  fala?: boolean
  acoes?: ReactNode
  children?: ReactNode
}) {
  return (
    <section
      className={`pm-recado${fala ? ' is-fala' : ''}`}
      aria-label="Recado do Jules"
    >
      <JulesDoPainel estado={estado} />
      <div>
        <h2>{titulo}</h2>
        {texto ? <p>{texto}</p> : null}
      </div>
      {acoes ? <div className="pm-recado-a">{acoes}</div> : null}
      {children}
    </section>
  )
}
