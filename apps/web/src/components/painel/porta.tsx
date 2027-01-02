import { shirtColor } from '@findsports_oficial/api/lib/share-card/crowd'
import { barPath } from '@findsports_oficial/db/bar-slug'
import {
  hasEventEnded,
  isEventLive,
  isWithinValidationWindow
} from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import {
  ARRIVAL_UNDO_WINDOW_MS,
  CODE_ALPHABET,
  normalizeReservationCode,
  RESERVATION_CODE_LENGTH
} from '@findsports_oficial/db/reservation-code'
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'
import Loader from 'reicon-react/icons/Loader'
import type { AdminEvent } from '@/components/admin/admin-model'
import { useUndoCountdown } from '@/components/admin/use-undo-countdown'
import { QRCode } from '@/components/qr-code'
import {
  CODE_NOT_FOUND_MESSAGE,
  getAllValidatedMessage,
  getArrivalBlocker,
  getArrivalErrorMessage,
  getLookupErrorMessage,
  getUndoErrorMessage,
  wasAnsweredByServer
} from '@/domain/reservation-validation'
import { plural } from '@/lib/plural'
import { useTRPC, useTRPCClient } from '@/utils/trpc'
import type { GoingGame } from './dados'
import { FolhaNativa } from './folha-nativa'
import {
  type JogoDaSemana,
  juntar,
  quemChegou,
  quemMarcou
} from './hoje-semana'
import { brasiliaTime } from './noite'
import {
  Balcao,
  Fechar,
  JulesDoPainel,
  Torcida,
  useTelaEstreita
} from './pecas'

/*
 * O balcão (design aprovado em 29/12/2026): de três horas antes do jogo até o
 * fim dele, quem vai aparece em torcida e o código se valida aqui mesmo, sem
 * abrir janela. Sem ninguém marcado, o jogo no ar vira convite para o próximo.
 */

/** Até quatro é gente com nome; daí em diante, número. */
const COM_NOME = 4

/** As cores das camisas dos jogos, para a torcida. */
const camisasDe = (
  jogos: readonly { bolacha: AdminEvent['bolacha'] | undefined }[]
) => [
  ...new Set(
    jogos.flatMap(({ bolacha }) =>
      bolacha && 'sides' in bolacha ? bolacha.sides.map(shirtColor) : []
    )
  )
]

export function Porta({
  jogos,
  eventos,
  now
}: {
  /** Jogos com o balcão aberto e alguém marcado. */
  jogos: readonly GoingGame[]
  eventos: readonly AdminEvent[]
  now: number
}) {
  const estreita = useTelaEstreita()
  const [entrou, setEntrou] = useState(false)
  const pessoas = jogos.flatMap((jogo) => jogo.people)
  const chegaram = pessoas
    .filter((p) => p.validatedAt)
    .sort(
      (a, b) =>
        new Date(b.validatedAt ?? 0).getTime() -
        new Date(a.validatedAt ?? 0).getTime()
    )
  const faltam = pessoas.filter((p) => !p.validatedAt)
  const ultimo = chegaram[0]
  const aoVivo = jogos.some((jogo) => isEventLive(jogo, now))
  const poucos = pessoas.length <= COM_NOME

  const teto = estreita ? 54 : 90
  const lugares = Math.min(pessoas.length, teto)
  const presentes =
    lugares === pessoas.length
      ? chegaram.length
      : Math.min(
          lugares - (faltam.length ? 1 : 0),
          Math.ceil((chegaram.length * lugares) / pessoas.length)
        )
  const fileiras = Math.ceil(lugares / (estreita ? 19 : 45))
  const largura = Math.min(
    estreita ? 374 : 1130,
    Math.ceil(lugares / fileiras) * 30
  )

  return (
    <section className="pm-porta" aria-labelledby="pm-porta-t">
      <div className="pm-porta-q">
        <p>
          {aoVivo ? (
            <b className="pm-vivo">Ao vivo</b>
          ) : (
            <b>Começa às {brasiliaTime(jogos[0]?.startsAt ?? new Date(now))}</b>
          )}{' '}
          {juntar(jogos.map(gameTitle))}
        </p>
        <h1 id="pm-porta-t">
          {!poucos
            ? `${chegaram.length} de ${pessoas.length} já ${plural(chegaram.length, 'chegou', 'chegaram')}`
            : chegaram.length
              ? quemChegou(chegaram.map((p) => p.name))
              : quemMarcou(faltam.map((p) => p.name))}
        </h1>
        {poucos && chegaram.length && faltam.length ? (
          <p>{quemMarcou(faltam.map((p) => p.name))}.</p>
        ) : null}
      </div>
      <CodigoDoBalcao
        onEntrou={setEntrou}
        ultimo={
          ultimo?.validatedAt ? (
            <>
              <b>{ultimo.name}</b> entrou às {brasiliaTime(ultimo.validatedAt)}
            </>
          ) : null
        }
      />
      {poucos ? null : (
        <div className="pm-porta-p">
          <div style={{ width: `min(100%, ${largura}px)` }}>
            <Torcida
              // A última chegada nasce de novo, para pular.
              key={presentes}
              lugares={lugares}
              presentes={presentes}
              fileiras={fileiras}
              chegou={entrou}
              largura={largura}
              camisas={camisasDe(
                eventos.filter((e) => jogos.some((jogo) => jogo.id === e.id))
              )}
              morro={estreita ? 6 : 14}
            />
          </div>
          <Balcao />
        </div>
      )}
    </section>
  )
}

type Chegada = {
  nome: string
  oferta: string | null
  useId: string
  expiraEm: number
}

/** Seis letras e um toque: busca o código e já registra a chegada. */
function CodigoDoBalcao({
  ultimo,
  onEntrou
}: {
  ultimo: ReactNode
  onEntrou: (entrou: boolean) => void
}) {
  const id = useId()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { reservationValidation } = useTRPCClient()
  const [codigo, setCodigo] = useState('')
  const [aviso, setAviso] = useState<string | null>(null)
  const [chegada, setChegada] = useState<Chegada | null>(null)
  const [ocupado, setOcupado] = useState<'validar' | 'desfazer' | null>(null)
  const campo = useRef<HTMLInputElement>(null)
  // O mesmo pedido até o servidor responder: repetir conta uma chegada só.
  const pedido = useRef<{ codigo: string; id: string } | null>(null)
  const segundos = useUndoCountdown(chegada?.expiraEm ?? null, () =>
    setChegada((atual) => atual && { ...atual, expiraEm: 0 })
  )
  const desfaz = chegada && chegada.expiraEm > 0

  const reler = () =>
    queryClient.invalidateQueries({
      queryKey: trpc.barReservations.going.queryKey()
    })

  const validar = async (letras: string) => {
    if (ocupado) return
    setOcupado('validar')
    setAviso(null)
    setChegada(null)
    onEntrou(false)
    try {
      const achado = await reservationValidation.lookup
        .mutate({ code: letras })
        .catch((error: unknown) => {
          setAviso(getLookupErrorMessage(error))
          return undefined
        })
      if (achado === undefined) return
      const recusa = achado && getArrivalBlocker(achado, Date.now())
      if (!achado || recusa || achado.usedCount >= achado.maxUses) {
        setAviso(
          !achado
            ? CODE_NOT_FOUND_MESSAGE
            : recusa
              ? `${recusa.title}. ${recusa.detail}`
              : getAllValidatedMessage(achado.maxUses)
        )
        return
      }
      if (pedido.current?.codigo !== letras)
        pedido.current = { codigo: letras, id: crypto.randomUUID() }
      try {
        const chegou = await reservationValidation.registerArrival.mutate({
          codeId: achado.codeId,
          requestId: pedido.current.id
        })
        pedido.current = null
        setCodigo('')
        if (chegou.undone) {
          setAviso('Essa chegada já tinha sido desfeita.')
          return
        }
        setChegada({
          nome: achado.guestName,
          oferta: achado.offerSnapshot,
          useId: chegou.useId,
          expiraEm: Date.now() + ARRIVAL_UNDO_WINDOW_MS
        })
        onEntrou(true)
        void reler()
      } catch (error) {
        if (wasAnsweredByServer(error)) pedido.current = null
        setAviso(getArrivalErrorMessage(error, achado, Date.now()))
      }
    } finally {
      setOcupado(null)
      // Fila no balcão: o cursor já espera o próximo.
      campo.current?.focus()
    }
  }

  const desfazer = async () => {
    if (!chegada || ocupado) return
    setOcupado('desfazer')
    try {
      await reservationValidation.undoArrival.mutate({ useId: chegada.useId })
      setChegada(null)
      setAviso('Chegada desfeita.')
      onEntrou(false)
      void reler()
    } catch (error) {
      setAviso(getUndoErrorMessage(error))
    } finally {
      setOcupado(null)
      campo.current?.focus()
    }
  }

  const enviar = (event: FormEvent) => {
    event.preventDefault()
    const faltam = RESERVATION_CODE_LENGTH - codigo.length
    if (faltam) {
      setAviso(
        `${faltam === 1 ? 'Falta 1 letra' : `Faltam ${faltam} letras`}. O código não tem O, 0, I, 1 nem L.`
      )
      campo.current?.focus()
      return
    }
    void validar(codigo)
  }

  return (
    <form method="post" className="pm-codigo" onSubmit={enviar}>
      <label htmlFor={id}>Código do torcedor</label>
      <div className="pm-codigo-c">
        <input
          ref={campo}
          id={id}
          value={codigo}
          readOnly={ocupado !== null}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-describedby={`${id}-s`}
          aria-invalid={aviso ? true : undefined}
          onChange={(event) => {
            const letras = [
              ...normalizeReservationCode(event.currentTarget.value)
            ]
              .filter((c) => CODE_ALPHABET.includes(c))
              .slice(0, RESERVATION_CODE_LENGTH)
              .join('')
            setCodigo(letras)
            setAviso(null)
          }}
        />
        {Array.from({ length: RESERVATION_CODE_LENGTH }, (_, i) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: casas fixas
            key={i}
            aria-hidden="true"
            className={
              i === Math.min(codigo.length, RESERVATION_CODE_LENGTH - 1)
                ? 'is-vez'
                : undefined
            }
          >
            {codigo[i] ?? ''}
          </i>
        ))}
      </div>
      <button
        type="submit"
        className="pm-vai"
        disabled={ocupado !== null}
        aria-busy={ocupado === 'validar'}
      >
        {ocupado === 'validar' ? (
          <Loader size={22} className="animate-spin" aria-hidden="true" />
        ) : null}
        Validar
      </button>
      <div className="pm-codigo-s" id={`${id}-s`} role="status">
        {aviso ? (
          <p className="is-aviso">{aviso}</p>
        ) : chegada ? (
          <>
            <JulesDoPainel estado="going" />
            <p>
              <b>{chegada.nome}</b> entrou.{' '}
              {desfaz ? (
                <button type="button" onClick={() => void desfazer()}>
                  Desfazer
                  <span aria-hidden="true"> ({segundos}s)</span>
                </button>
              ) : null}
              {chegada.oferta ? (
                <>
                  <br />
                  Libere: <b>{chegada.oferta}</b>
                </>
              ) : null}
            </p>
          </>
        ) : (
          <p>{ultimo}</p>
        )}
      </div>
    </form>
  )
}

/** Jogo no ar sem ninguém marcado: quem está no bar é convidado para o próximo. */
export function Convite({
  bar,
  aoVivo,
  proximo,
  dia
}: {
  bar: { id: string; name: string; neighborhood: string }
  aoVivo: JogoDaSemana
  proximo: JogoDaSemana
  /** "Sábado". */
  dia: string
}) {
  const [aberto, setAberto] = useState(false)
  const quando = `${dia}, ${brasiliaTime(proximo.startsAt)}`
  return (
    <section className="pm-porta is-convite" aria-labelledby="pm-convite-t">
      <JulesDoPainel estado="live" />
      <div className="pm-porta-q">
        <p>
          <b className="pm-vivo">Ao vivo</b> {aoVivo.titulo}
        </p>
        <h1 id="pm-convite-t">Convide quem está aí para {dia.toLowerCase()}</h1>
        <p>
          Tem {proximo.titulo}, {brasiliaTime(proximo.startsAt)}. No QR a pessoa
          marca que vai.
        </p>
      </div>
      <button type="button" className="pm-vai" onClick={() => setAberto(true)}>
        Mostrar o QR
      </button>
      {aberto ? (
        <FolhaNativa
          className="pm-qr"
          aria-label={`QR para ${proximo.titulo}`}
          onClose={() => setAberto(false)}
        >
          <button
            type="button"
            className="pm-qr-x"
            onClick={() => setAberto(false)}
          >
            <Fechar size={18} />
            Fechar
          </button>
          <p>{quando}, aqui</p>
          <h2>{proximo.titulo}</h2>
          <div>
            <QRCode
              value={`${window.location.origin}${barPath(bar)}?jogo=${proximo.evento?.id}`}
              size={400}
              fgColor="#12120f"
              level="M"
              aria-hidden="true"
            />
          </div>
          <p>
            <b>Aponte a câmera</b> e marque que vai.
          </p>
        </FolhaNativa>
      ) : null}
    </section>
  )
}

/** O balcão deste jogo está aberto: até o fim dele, com alguém marcado. */
export const balcaoAberto = (jogo: GoingGame, now: number) =>
  jogo.people.length > 0 &&
  isWithinValidationWindow(jogo, new Date(now)) &&
  !hasEventEnded(jogo, now)
