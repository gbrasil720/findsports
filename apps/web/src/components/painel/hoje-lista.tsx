import { EVENT_CHANNEL_MAX_LENGTH } from '@findsports_oficial/db/event-limits'
import {
  EVENT_START_PROBLEM_MESSAGE,
  getEventStartProblem
} from '@findsports_oficial/db/event-window'
import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import Loader from 'reicon-react/icons/Loader'
import { toast } from 'sonner'
import type { AdminEvent } from '@/components/admin/admin-model'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { useReler } from './dados'
import {
  type Ajuste,
  comOutraHora,
  type JogoDaSemana,
  quandoEOnde
} from './hoje-semana'
import { brasiliaTime } from './noite'
import { type NovoJogoMode, paraConferir, useGameConflicts } from './novo-jogo'
import { Bolacha, Mais, Visto } from './pecas'

/*
 * Os jogos da semana em bolachas (design aprovado em 29/12/2026): a bolacha é
 * o interruptor (na mesa ou fora dela), a hora e o canal se corrigem ali
 * mesmo, e cada jogo no ar tem o próprio "Divulgar".
 */

/**
 * Põe, tira e corrige jogos. Com jogo no ar, o toque vale na hora. O rascunho
 * e a hora nova que não batem com a lista ou com outro bar (WEB-582) não vão
 * com um toque: `onDivergir` abre a edição, com o aviso.
 */
export function useJogosNoAr(onDivergir: (folha: NovoJogoMode) => void) {
  const trpc = useTRPC()
  const reler = useReler()
  // O estado que o dono pediu e o servidor ainda não confirmou, por chave.
  const [pendentes, setPendentes] = useState<Record<string, boolean>>({})
  const semToast = { meta: { errorToast: false } }
  const criar = useMutation({
    ...trpc.pub.createEvent.mutationOptions(),
    ...semToast
  })
  const mudar = useMutation({
    ...trpc.pub.updateEvent.mutationOptions(),
    ...semToast
  })

  const readConflicts = useGameConflicts()
  const divergiu = async (evento: AdminEvent | null) => {
    if (!evento) return false
    const conflicts = await readConflicts(paraConferir(evento))
    if (conflicts.length) onDivergir({ kind: 'edit', event: evento, conflicts })
    return conflicts.length > 0
  }

  const enviar = async (jogo: JogoDaSemana, noAr: boolean) => {
    if (jogo.evento) {
      await mudar.mutateAsync({ eventId: jogo.evento.id, publish: noAr })
      return
    }
    const s = jogo.sugestao
    if (!s) return
    await criar.mutateAsync({
      sportId: s.sportId,
      championship: s.championship,
      startsAt: new Date(jogo.startsAt).toISOString(),
      ...(s.participantIds.length && { participantIds: s.participantIds }),
      ...(s.participantFreeText && {
        participantFreeText: s.participantFreeText
      }),
      ...(jogo.canal && { channel: jogo.canal })
    })
  }

  /** Um jogo: devolve se deu certo, com o aviso da falha já dado. */
  const alternar = async (jogo: JogoDaSemana, noAr: boolean) => {
    if (jogo.chave in pendentes) return false
    setPendentes((atual) => ({ ...atual, [jogo.chave]: noAr }))
    try {
      if (noAr && (await divergiu(jogo.evento))) return false
      await enviar(jogo, noAr)
      await reler()
      return true
    } catch (error) {
      toast.error(
        getUserFacingMessage(
          error,
          noAr
            ? `${jogo.titulo} não foi ao ar. Tente de novo.`
            : `${jogo.titulo} continua no ar. Tente de novo.`
        )
      )
      // A resposta pode ter se perdido depois de gravar: sem reler, o segundo
      // toque criaria o mesmo jogo outra vez.
      void reler()
      return false
    } finally {
      setPendentes(({ [jogo.chave]: _, ...resto }) => resto)
    }
  }

  /**
   * A semana inteira, um por vez: o servidor conta o limite do plano a cada
   * jogo. O que falhou continua marcado, e quem já entrou não vai de novo.
   */
  const porTodos = async (jogos: readonly JogoDaSemana[]) => {
    setPendentes(Object.fromEntries(jogos.map((jogo) => [jogo.chave, true])))
    const fora = await Promise.all(jogos.map((jogo) => divergiu(jogo.evento)))
    let entraram = 0
    let falha: unknown = null
    for (const [i, jogo] of jogos.entries()) {
      if (fora[i]) continue
      try {
        await enviar(jogo, true)
        entraram += 1
      } catch (error) {
        falha ??= error
      }
    }
    await reler().catch(() => {})
    setPendentes({})
    if (falha)
      toast.error(
        entraram
          ? `${entraram} de ${jogos.length} jogos foram ao ar. ${getUserFacingMessage(falha, 'Tente de novo com o resto.')}`
          : getUserFacingMessage(
              falha,
              'Os jogos não foram ao ar. Tente de novo.'
            )
      )
    return entraram
  }

  const corrigir = async (jogo: JogoDaSemana, ajuste: Ajuste) => {
    const { evento } = jogo
    if (!evento) return true
    // O fim informado anda junto com o começo.
    const andou = Date.parse(ajuste.startsAt) - Date.parse(evento.startsAt)
    const channel = ajuste.canal || null
    const horas = andou && {
      startsAt: ajuste.startsAt,
      ...(evento.endsAt && {
        endsAt: new Date(Date.parse(evento.endsAt) + andou).toISOString()
      })
    }
    try {
      // O canal salva; a hora que não bate fica para a folha.
      const diverge =
        horas && (await divergiu({ ...evento, ...horas, channel }))
      await mudar.mutateAsync({
        eventId: evento.id,
        channel,
        ...(!diverge && horas)
      })
      await reler()
      if (!diverge) toast.success('Salvo')
      return true
    } catch (error) {
      toast.error(getUserFacingMessage(error, 'Não salvou. Tente de novo.'))
      return false
    }
  }

  return { pendentes, alternar, porTodos, corrigir }
}

/** Hora e canal, no lugar da linha. */
function Corrigir({
  jogo,
  onSalvar,
  onFechar
}: {
  jogo: JogoDaSemana
  onSalvar: (ajuste: Ajuste) => Promise<boolean>
  onFechar: () => void
}) {
  const [problema, setProblema] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  return (
    <form
      method="post"
      className="pm-corrigir"
      onSubmit={async (event) => {
        event.preventDefault()
        const campos = new FormData(event.currentTarget)
        const inicio = comOutraHora(jogo.startsAt, String(campos.get('hora')))
        const mudouHora =
          inicio && inicio.getTime() !== Date.parse(jogo.startsAt)
        const erro = mudouHora ? getEventStartProblem(inicio) : null
        if (!inicio || erro) {
          setProblema(
            erro ? EVENT_START_PROBLEM_MESSAGE[erro] : 'Confira o horário.'
          )
          return
        }
        setSalvando(true)
        const salvou = await onSalvar({
          startsAt: mudouHora ? inicio.toISOString() : jogo.startsAt,
          canal: String(campos.get('canal')).trim()
        })
        setSalvando(false)
        if (salvou) onFechar()
      }}
      onKeyDown={(event) => event.key === 'Escape' && onFechar()}
    >
      <input
        type="time"
        name="hora"
        required
        defaultValue={brasiliaTime(jogo.startsAt)}
        aria-label="Horário"
        aria-invalid={problema ? true : undefined}
        // biome-ignore lint/a11y/noAutofocus: o toque na hora abre o campo dela
        autoFocus
      />
      <input
        name="canal"
        defaultValue={jogo.canal}
        placeholder="Canal"
        aria-label="Canal"
        maxLength={EVENT_CHANNEL_MAX_LENGTH}
        autoComplete="off"
      />
      <button
        type="submit"
        className="pm-neutro"
        disabled={salvando}
        aria-busy={salvando}
      >
        {salvando ? (
          <Loader size={18} className="animate-spin" aria-hidden="true" />
        ) : null}
        Salvar
      </button>
      {problema ? <p role="alert">{problema}</p> : null}
      {jogo.evento ? (
        <Link
          to="/admin/jogos"
          search={{ jogo: jogo.evento.id }}
          className="pm-lk"
        >
          Editar tudo
        </Link>
      ) : null}
    </form>
  )
}

/** Uma linha: a bolacha, o jogo, a hora e o que há para dizer dele. */
export function LinhaDoJogo({
  jogo,
  now,
  ligado,
  travado,
  ocupado,
  emFoco,
  selo,
  nota,
  onAlternar,
  onCorrigir,
  children
}: {
  jogo: JogoDaSemana
  now: number
  ligado: boolean
  /** Já começou: não sai mais do ar nem muda de hora. */
  travado: boolean
  ocupado: boolean
  /** A tela abre neste jogo. */
  emFoco?: boolean
  /** Etiqueta da bolacha ligada; sem ela, o visto. */
  selo?: ReactNode
  nota?: ReactNode
  onAlternar: () => void
  onCorrigir: (ajuste: Ajuste) => Promise<boolean>
  children?: ReactNode
}) {
  const id = useId()
  const [corrigindo, setCorrigindo] = useState(false)
  const hora = useRef<HTMLButtonElement>(null)
  const quando = quandoEOnde(jogo, now)
  const fechar = () => {
    flushSync(() => setCorrigindo(false))
    // Os campos saem da tela com o foco: ele volta para a hora.
    if (document.activeElement === document.body) hora.current?.focus()
  }
  return (
    <li className={`pm-jogo${ligado ? '' : ' is-fora'}`}>
      <span className="pm-jogo-b">
        <input
          type="checkbox"
          id={id}
          checked={ligado}
          disabled={travado}
          aria-busy={ocupado}
          aria-label={`${jogo.titulo}, ${quando}`}
          // Desligado durante o envio, perderia o foco do teclado.
          onChange={() => {
            if (!ocupado) onAlternar()
          }}
          // biome-ignore lint/a11y/noAutofocus: o link do e-mail pede este jogo
          autoFocus={emFoco}
        />
        <Bolacha bolacha={jogo.bolacha} campeonato={jogo.campeonato} />
        {ocupado ? (
          <span className="pm-selo is-so">
            <Loader size={14} className="animate-spin" aria-hidden="true" />
          </span>
        ) : ligado ? (
          (selo ?? (
            <span className="pm-selo is-so">
              <Visto />
            </span>
          ))
        ) : (
          <span className="pm-selo is-so">
            <Mais size={14} peso={2.6} />
          </span>
        )}
      </span>
      <div className="pm-jogo-t">
        <label className="pm-jogo-n" htmlFor={id}>
          {jogo.titulo}
        </label>
        {corrigindo && !travado ? (
          <Corrigir jogo={jogo} onSalvar={onCorrigir} onFechar={fechar} />
        ) : travado ? (
          <p className="pm-jogo-q is-fixo">{quando}</p>
        ) : (
          <button
            ref={hora}
            type="button"
            className="pm-jogo-q"
            aria-label={`Corrigir horário e canal: ${quando}`}
            onClick={() => setCorrigindo(true)}
          >
            {quando}
          </button>
        )}
        {nota ? <p className="pm-jogo-s">{nota}</p> : null}
        {children}
      </div>
    </li>
  )
}
