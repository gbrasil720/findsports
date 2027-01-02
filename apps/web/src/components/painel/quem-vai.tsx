import { gameTitle } from '@findsports_oficial/db/game-title'
import { ARRIVAL_UNDO_WINDOW_MS } from '@findsports_oficial/db/reservation-code'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { AdminEvent } from '@/components/admin/admin-model'
import { useMyBar, useMyEvents } from '@/components/admin/admin-queries'
import { ArrivalConfirmDialog } from '@/components/admin/arrival-confirm-dialog'
import { useUndoCountdown } from '@/components/admin/use-undo-countdown'
import { useMinuteNow } from '@/components/app/minute-tick'
import { Check, Qr, Search } from '@/components/landing/v3/icons'
import { getUndoErrorMessage } from '@/domain/reservation-validation'
import { isRetryableError } from '@/lib/user-facing-error'
import { useTRPC, useTRPCClient } from '@/utils/trpc'
import { Comanda } from './comanda'
import {
  AVATAR_COLORS,
  type GoingGame,
  goingCount,
  useGoing,
  useHashScroll
} from './dados'
import { brasiliaDay, brasiliaTime, relativeDayLabel } from './noite'
import { initials, usePainel } from './painel-shell'
import { TreineOBalcao } from './passeio'
import { Bolacha } from './pecas'

/*
 * Quem vai (WEB-501, fase 3; protótipo `quemvai`): um cartão por jogo com a
 * validação aberta, quem validou, quem está a caminho e quem chegou depois do
 * início, com filtro e busca pelo nome. O bar Elite que confirma pela comanda
 * lança os códigos aqui (WEB-412). Sem Elite, a seção só existe por código em
 * aberto (WEB-341): honra quem já marcou. Chegada recém-validada se desfaz
 * aqui também, no mesmo prazo curto do "Validar código" (`undoArrival`).
 */

type Filtro = 'todos' | 'val' | 'cam'
type Person = GoingGame['people'][number]

/** Quantas pessoas um jogo mostra antes do "Ver os N". */
const LISTA_CURTA = 12

/** "marcou há 2 h", "marcou há 40 min", "marcou há 3 dias". */
export function markedAgo(at: Date | string, now: number): string {
  const minutes = Math.max(
    1,
    Math.round((now - new Date(at).getTime()) / 60_000)
  )
  if (minutes < 60) return `marcou há ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `marcou há ${hours} h`
  const days = Math.round(hours / 24)
  return `marcou há ${days} ${days === 1 ? 'dia' : 'dias'}`
}

/** Quem validou depois da hora do jogo chegou atrasado. */
export function arrivedLate(person: Person, startsAt: Date | string): boolean {
  return (
    !!person.validatedAt &&
    new Date(person.validatedAt).getTime() > new Date(startsAt).getTime()
  )
}

export function QuemVaiPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { elite, openValidation } = usePainel()
  const now = useMinuteNow()
  const today = brasiliaDay(now)
  const going = useGoing()
  const { data: bar } = useMyBar()
  const { data: events } = useMyEvents()
  const confirmsLater = elite && bar?.confirmsCodesLater === true
  const notLogged = useQuery({
    ...trpc.reservationValidation.notLogged.queryOptions(),
    enabled: confirmsLater,
    meta: { errorToast: false }
  })
  // Cliente direto: repetir o lançamento é decisão do dono, nunca automática.
  const { reservationValidation } = useTRPCClient()
  useHashScroll(going.isSuccess)

  return (
    <>
      <header className="pn-head">
        <div>
          <h1 className="pn-disp">Quem vai</h1>
          <p className="pn-sub">
            Quem marcou “Vou assistir aqui” recebe um código. A oferta da casa
            sai quando você valida.
          </p>
        </div>
        <div className="pn-acts">
          <button
            type="button"
            className="pn-btn pn-acid pn-sm"
            onClick={openValidation}
          >
            <Qr size={18} />
            Validar código
          </button>
        </div>
      </header>

      <TreineOBalcao />

      {elite ? null : (
        <div className="pn-avisos">
          <p className="pn-aviso" role="note">
            A lista de quem vai é um recurso do plano Elite. Os códigos abaixo
            continuam valendo: valide o de quem chegar.
          </p>
        </div>
      )}

      {confirmsLater ? (
        <Comanda
          logLate={reservationValidation.logLate.mutate}
          missing={notLogged.data}
          today={today}
          onLogged={() => {
            void notLogged.refetch()
            void queryClient.invalidateQueries({
              queryKey: trpc.barReservations.going.queryKey()
            })
          }}
        />
      ) : null}

      {going.isLoading ? (
        <div className="pn-skel pn-qv" role="status" aria-busy="true">
          <span className="sr-only">Carregando quem vai…</span>
          <i />
          <i />
        </div>
      ) : !going.data ? (
        <div className="pn-avisos">
          <div className="pn-aviso is-error" role="alert">
            <div className="pn-aviso-t">
              <b>Não foi possível carregar quem vai.</b>
            </div>
            {isRetryableError(going.error) ? (
              <button
                type="button"
                className="pn-btn pn-ghost pn-sm"
                onClick={() => void going.refetch()}
              >
                Tentar novamente
              </button>
            ) : null}
          </div>
        </div>
      ) : going.data.length ? (
        going.data.map((game) => (
          <Jogo
            key={game.id}
            game={game}
            bolacha={events?.find(({ id }) => id === game.id)?.bolacha}
            now={now}
            today={today}
            offer={elite ? game.houseOffer : null}
          />
        ))
      ) : (
        <div className="pn-card pn-empty pn-qv">
          <p className="pn-disp">Ninguém marcou ainda.</p>
          <p>
            Quem tocar em “Vou assistir aqui” no seu perfil aparece aqui, jogo a
            jogo, com o código para validar.
          </p>
        </div>
      )}
    </>
  )
}

function Jogo({
  game,
  bolacha,
  now,
  today,
  offer
}: {
  game: GoingGame
  bolacha: AdminEvent['bolacha'] | undefined
  now: number
  today: string
  offer: string | null
}) {
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [query, setQuery] = useState('')
  const { going, arrived } = goingCount(game)
  const [todos, setTodos] = useState(false)
  const title = gameTitle(game)
  const started = new Date(game.startsAt).getTime() <= now
  const titleId = `qv-${game.id}`
  const q = query.trim().toLocaleLowerCase('pt-BR')
  const people = game.people.filter(
    (person) =>
      (filtro === 'todos' ||
        (filtro === 'val' ? !!person.validatedAt : !person.validatedAt)) &&
      (!q || person.name.toLocaleLowerCase('pt-BR').includes(q))
  )
  // Lista longa abre curta: quem procura alguém usa a busca ou o filtro.
  const inteira =
    todos || !!q || filtro !== 'todos' || people.length <= LISTA_CURTA + 2
  const meta = [
    `${relativeDayLabel(brasiliaDay(game.startsAt), today)}, ${brasiliaTime(game.startsAt)}`,
    title === game.championship ? null : game.championship
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <article
      id={`jogo-${game.id}`}
      className="pn-card pn-qv"
      aria-labelledby={titleId}
    >
      <div className="pn-qgh">
        <Bolacha bolacha={bolacha} campeonato={game.championship} />
        <span>
          <b id={titleId}>{title}</b>
          <span>{meta}</span>
          {offer ? <span className="pn-qof">Oferta: {offer}</span> : null}
        </span>
        {going ? (
          <span className="pn-qcnt">
            <b>{arrived ? `${arrived} de ${going}` : going}</b>
            <span>
              {arrived
                ? arrived === 1
                  ? 'chegou'
                  : 'chegaram'
                : going === 1
                  ? 'marcou'
                  : 'marcaram'}
            </span>
          </span>
        ) : null}
      </div>

      {going ? (
        <>
          {arrived ? (
            <div className="pn-bar pn-qbar" aria-hidden="true">
              <i
                style={{
                  transform: `translateX(${Math.round((arrived / going) * 100) - 100}%)`
                }}
              />
            </div>
          ) : null}
          <div className="pn-qtools">
            <fieldset className="pn-tabs" aria-label="Mostrar">
              {(
                [
                  ['todos', 'Todos', going],
                  ['val', 'Chegaram', arrived],
                  ['cam', started ? 'Faltam' : 'A caminho', going - arrived]
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filtro === id}
                  onClick={() => setFiltro(id)}
                >
                  {label}
                  {count ? <span className="pn-n">{count}</span> : null}
                </button>
              ))}
            </fieldset>
            <label className="pn-q">
              <Search size={18} />
              <span className="sr-only">Buscar pelo nome</span>
              <input
                type="text"
                inputMode="search"
                placeholder="Buscar pelo nome"
                enterKeyHint="search"
                autoComplete="off"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          {people.length ? (
            <>
              <ul className="pn-people">
                {(inteira ? people : people.slice(0, LISTA_CURTA)).map(
                  (person, index) => (
                    <Pessoa
                      key={`${person.name}-${String(person.markedAt)}`}
                      person={person}
                      color={AVATAR_COLORS[(index % 5) + 1] ?? '#f6b8a6'}
                      startsAt={game.startsAt}
                      now={now}
                    />
                  )
                )}
              </ul>
              {inteira ? null : (
                <button
                  type="button"
                  className="pm-lk"
                  onClick={() => setTodos(true)}
                >
                  Ver os {people.length}
                </button>
              )}
            </>
          ) : (
            <p className="pn-empty2">
              {q
                ? 'Ninguém com esse nome neste jogo.'
                : filtro === 'val'
                  ? 'Ninguém chegou ainda.'
                  : 'Todos já chegaram.'}
            </p>
          )}
        </>
      ) : (
        <p className="pn-empty2">
          Ninguém marcou ainda. Quando alguém marcar, aparece aqui com o código
          para validar.
        </p>
      )}
    </article>
  )
}

function Pessoa({
  person,
  color,
  startsAt,
  now
}: {
  person: Person
  color: string
  startsAt: Date | string
  now: number
}) {
  const validated = !!person.validatedAt
  return (
    <li className="pn-pp">
      <span
        className="pn-pa"
        style={{ background: validated ? 'var(--acid)' : color }}
        aria-hidden="true"
      >
        {initials(person.name)}
      </span>
      <span className="pn-pp-m">
        <b>{person.name}</b>
        <span>
          {person.validatedAt
            ? `chegou ${brasiliaTime(person.validatedAt)}${arrivedLate(person, startsAt) ? ' · depois do início' : ''}`
            : markedAgo(person.markedAt, now)}
        </span>
        {validated && person.useId ? (
          <Desfazer
            useId={person.useId}
            name={person.name}
            until={
              new Date(person.validatedAt as Date | string).getTime() +
              ARRIVAL_UNDO_WINDOW_MS
            }
          />
        ) : null}
      </span>
      {validated ? (
        <span className="pn-ok">
          <Check size={14} />
          Validou
        </span>
      ) : null}
    </li>
  )
}

/**
 * "Desfazer" da chegada recém-validada: o servidor só desfaz a última, de
 * quem validou, até `ARRIVAL_UNDO_WINDOW_MS` depois. Some quando o prazo acaba.
 */
export function Desfazer({
  useId,
  name,
  until
}: {
  useId: string
  name: string
  until: number
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [expired, setExpired] = useState(() => until <= Date.now())
  const [asking, setAsking] = useState(false)
  const secondsLeft = useUndoCountdown(expired ? null : until, () =>
    setExpired(true)
  )
  const undo = useMutation(
    trpc.reservationValidation.undoArrival.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.barReservations.going.queryKey()
        })
    })
  )
  if (expired && !undo.error) return null
  return (
    <>
      {expired ? null : (
        <button
          type="button"
          className="pn-lnk pn-lnk-b"
          disabled={undo.isPending}
          onClick={() => setAsking(true)}
          aria-label={`Desfazer a chegada de ${name}`}
        >
          {undo.isPending ? 'Desfazendo…' : `Desfazer · ${secondsLeft}s`}
        </button>
      )}
      {undo.error ? (
        <span className="pn-ferr" role="alert">
          {getUndoErrorMessage(undo.error)}
        </span>
      ) : null}
      <ArrivalConfirmDialog
        open={asking}
        undo
        reservation={{ guestName: name }}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false)
          undo.mutate({ useId })
        }}
      />
    </>
  )
}
