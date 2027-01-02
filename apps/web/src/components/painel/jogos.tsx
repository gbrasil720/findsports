import type { EventNumbers } from '@findsports_oficial/api/lib/event-numbers'
import { hasEventEnded } from '@findsports_oficial/db/event-window'
import { ARRIVAL_UNDO_WINDOW_MS } from '@findsports_oficial/db/reservation-code'
import { PortalProvider } from '@findsports_oficial/ui/components/portal'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { AdminEvent } from '@/components/admin/admin-model'
import {
  useMyBar,
  useMyEventCreationPolicy,
  useMyEvents
} from '@/components/admin/admin-queries'
import { EventDeleteDialog } from '@/components/admin/event-delete-dialog'
import { getDeleteErrorMessage } from '@/components/admin/events-manager'
import { useMinuteNow } from '@/components/app/minute-tick'
import {
  Arrow,
  Check,
  Close,
  People,
  Search,
  Sound,
  Tv
} from '@/components/landing/v3/icons'
import { countLabel, plural } from '@/lib/plural'
import { getUserFacingMessage, isRetryableError } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { Avisos } from './avisos'
import {
  AVATAR_COLORS,
  barScreen,
  type GoingGame,
  gameScreen,
  goingCount,
  interestLabel,
  isDraft,
  useEventAnalytics,
  useEventNumbers,
  useGoing,
  useGoingForGame,
  useInterest
} from './dados'
import { Divulgar, type JogoParaDivulgar } from './divulgar'
import { numerosDoJogo } from './faixa-do-jogo'
import { FolhaNativa } from './folha-nativa'
import { diaCurto, fimDaSemana } from './hoje-semana'
import {
  brasiliaDay,
  brasiliaTime,
  dayLabel,
  eventState,
  eventTitle,
  matchesSearch,
  relativeDayLabel,
  shiftDay,
  weekDays,
  weekdayShort
} from './noite'
import {
  NovoJogo,
  type NovoJogoMode,
  paraConferir,
  useGameConflicts
} from './novo-jogo'
import { DesenhoDaOferta, desenhoDaOferta } from './oferta-desenho'
import { FolhaDaOferta, jogosDaOferta } from './oferta-folha'
import { Interruptor, initials, usePainel } from './painel-shell'
import { Bolacha, Icone, Mais } from './pecas'
import { Desfazer } from './quem-vai'

/*
 * Jogos (design aprovado em 29/12/2026): a grade inteira da casa, em Próximos,
 * Rascunhos (WEB-436) e Passados, com busca, lista por dia ou semana (domingo
 * a sábado) e o jogo aberto à direita, ou numa folha abaixo de 1100 px. O jogo
 * aberto se divulga ou se publica, e liga e desliga na hora telão, som
 * (WEB-399), a lista de quem vai (WEB-437) e a oferta do jogo (WEB-422). As
 * sugestões da semana moram em Hoje; "Como cada jogo foi", em Desempenho.
 */

const WIDE = '(min-width: 1101px)'
function useWide(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE)
      query.addEventListener('change', notify)
      return () => query.removeEventListener('change', notify)
    },
    () => window.matchMedia(WIDE).matches,
    () => true
  )
}

type Tab = 'prox' | 'rasc' | 'pass'

export function JogosPage({
  initialId,
  passados = false
}: {
  initialId?: string
  /** `?passados=1`: abre em Passados (o link de Desempenho). */
  passados?: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const now = useMinuteNow()
  const wide = useWide()
  const { analyticsRange, showsGoing, elite, novoJogo } = usePainel()
  const { data: bar } = useMyBar()
  const events = useMyEvents()
  const policy = useMyEventCreationPolicy()
  const going = useGoing()
  const interest = useInterest()
  const eventNumbers = useEventNumbers()

  const all = events.data ?? []
  const initial = all.find((event) => event.id === initialId)
  const [tab, setTab] = useState<Tab>(() =>
    initial && isDraft(initial)
      ? 'rasc'
      : passados || (initial && eventState(initial, now) === 'past')
        ? 'pass'
        : 'prox'
  )
  const [mode, setMode] = useState<'lista' | 'semana'>('lista')
  const [query, setQuery] = useState('')
  const [weekOffset, setWeekOffset] = useState(0)
  const [selected, setSelected] = useState<string | null>(initialId ?? null)
  const [sheet, setSheet] = useState<NovoJogoMode | null>(null)
  const readConflicts = useGameConflicts()
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [divulgando, setDivulgando] = useState<string | null>(null)
  const [ofertando, setOfertando] = useState<string | null>(null)
  const analytics = useEventAnalytics(analyticsRange, all)
  // Jogo passado aberto por link (`?jogo=`) antes de a grade carregar.
  const initialTab: Tab | null = !initial
    ? null
    : isDraft(initial)
      ? 'rasc'
      : eventState(initial, now) === 'past'
        ? 'pass'
        : null
  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab])

  const published = all.filter((event) => !isDraft(event))
  const upcoming = published
    .filter((event) => eventState(event, now) !== 'past')
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const past = published
    .filter((event) => eventState(event, now) === 'past')
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
  // Rascunho (WEB-436): só aqui, fora de Próximos e de Passados.
  const drafts = all
    .filter(isDraft)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const list = (
    tab === 'prox' ? upcoming : tab === 'rasc' ? drafts : past
  ).filter((event) => matchesSearch(event, query))
  const goingById = new Map((going.data ?? []).map((g) => [g.id, g]))
  const today = brasiliaDay(now)

  // Sem vaga ou sem plano, o "Novo jogo" da casca diz o motivo.
  const canCreate = policy.data?.canCreate === true

  const paraDivulgar = upcoming.map(
    (event): JogoParaDivulgar => ({
      id: event.id,
      titulo: eventTitle(event),
      campeonato: event.championship,
      bolacha: event.bolacha,
      startsAt: event.startsAt,
      dia: diaCurto(event.startsAt, now)
    })
  )

  const subtitle = (() => {
    if (policy.data?.status === 'inactive') return 'Seu bar está fora do ar.'
    if (!policy.data || !events.data) return null
    // A mesma janela de Hoje: no sábado, o jogo de domingo também conta.
    const inWeek = upcoming.filter(
      (event) => Date.parse(event.startsAt) < fimDaSemana(now)
    ).length
    const weekText = inWeek
      ? `${countLabel(inWeek, 'jogo no ar', 'jogos no ar')} nesta semana.`
      : 'Nenhum jogo no ar nesta semana.'
    // No limite, quem diz é o aviso.
    return policy.data.status === 'limited' &&
      policy.data.used < policy.data.limit
      ? `${weekText} Você usou ${policy.data.used} dos ${policy.data.limit} do plano.`
      : weekText
  })()

  const del = useMutation(
    trpc.pub.deleteEvent.mutationOptions({
      onSuccess: () => {
        setDeletingId(null)
        setSelected(null)
        return Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.pub.getMyEvents.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pub.getMe.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pubs.getById.pathKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pub.getMyEventCreationPolicy.queryKey()
          })
        ])
      },
      // Recusa quer dizer que a grade está velha: recarregada, o diálogo
      // passa a explicar o bloqueio.
      onError: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.pub.getMyEvents.queryKey()
        })
    })
  )
  const deleting = deletingId ? all.find((e) => e.id === deletingId) : null

  // O jogo aberto grava na hora: telão, som, lista, oferta e publicar.
  const patch = useMutation(
    trpc.pub.updateEvent.mutationOptions({
      onSettled: () =>
        Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.pub.getMyEvents.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pubs.getById.pathKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.barReservations.going.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.pub.getMyEventCreationPolicy.queryKey()
          })
        ])
    })
  )

  const open = (id: string) => setSelected(id)
  // No computador o jogo aberto é o escolhido, senão o primeiro da lista.
  const shown =
    all.find((event) => event.id === selected) ??
    (wide && mode === 'lista' ? list[0] : undefined)
  // Jogo encerrado sai de `useGoing` quando a validação fecha: lê à parte.
  const fechado =
    elite &&
    shown !== undefined &&
    !goingById.has(shown.id) &&
    eventState(shown, now) === 'past'
  const closedGame = useGoingForGame(shown?.id, fechado)

  const detail = shown ? (
    <Detalhe
      event={shown}
      now={now}
      bar={bar}
      elite={elite}
      game={goingById.get(shown.id) ?? closedGame.data ?? undefined}
      quemVai={fechado ? closedGame : going}
      row={analytics.byEvent.get(shown.id)}
      interest={interest.ratio.get(shown.id)}
      canCreate={canCreate}
      saving={
        checkingId === shown.id ||
        (patch.isPending && patch.variables?.eventId === shown.id)
      }
      patchError={
        patch.error && patch.variables?.eventId === shown.id
          ? getUserFacingMessage(
              patch.error,
              'Não foi possível salvar. Tente novamente.'
            )
          : null
      }
      onPatch={async (changes) => {
        patch.reset()
        // O rascunho que vai ao ar com um toque confere antes (WEB-582): com
        // divergência, abre a edição com o aviso.
        if (changes.publish) {
          setCheckingId(shown.id)
          const conflicts = await readConflicts(paraConferir(shown))
          setCheckingId(null)
          if (conflicts.length) {
            setSheet({ kind: 'edit', event: shown, conflicts })
            return
          }
        }
        patch.mutate(
          { eventId: shown.id, ...changes },
          {
            // Publicado sai de Rascunhos: a lista segue o jogo.
            onSuccess: () => {
              if (changes.publish) setTab('prox')
            }
          }
        )
      }}
      onDivulgar={
        bar?.isActive && !isDraft(shown) && !hasEventEnded(shown, now)
          ? () => setDivulgando(shown.id)
          : undefined
      }
      onOferta={() => setOfertando(shown.id)}
      onEdit={() => setSheet({ kind: 'edit', event: shown })}
      onDuplicate={() => setSheet({ kind: 'duplicate', event: shown })}
      onDelete={() => {
        del.reset()
        setDeletingId(shown.id)
        // As contagens do diálogo vêm da grade: lê de novo.
        void queryClient.invalidateQueries({
          queryKey: trpc.pub.getMyEvents.queryKey()
        })
      }}
    />
  ) : null

  return (
    <>
      <header className="pn-head">
        <div>
          <h1 className="pn-disp">Jogos</h1>
          {subtitle ? <p className="pn-sub">{subtitle}</p> : null}
        </div>
      </header>

      <Avisos only="limit" />

      <div className="pn-jbar">
        <div className="pn-tabs" role="tablist" aria-label="Jogos">
          {(
            [
              ['prox', 'Próximos', upcoming.length],
              ['rasc', 'Rascunhos', drafts.length],
              ['pass', 'Passados', past.length]
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id)
                setSelected(null)
              }}
            >
              {label}
              {count ? <span className="pn-n">{count}</span> : null}
            </button>
          ))}
        </div>
        <div className="pn-jbar-r">
          <label className="pn-q">
            <Search size={18} />
            <span className="sr-only">Buscar jogo ou time</span>
            <input
              type="text"
              inputMode="search"
              placeholder="Buscar jogo"
              enterKeyHint="search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {tab === 'prox' ? (
            <fieldset className="pn-tabs" aria-label="Ver como">
              {(
                [
                  ['lista', 'Lista'],
                  ['semana', 'Semana']
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => setMode(id)}
                >
                  {label}
                </button>
              ))}
            </fieldset>
          ) : null}
        </div>
      </div>

      {events.isPending ? (
        <div className="pn-skel pn-rows-skel" role="status" aria-busy="true">
          <span className="sr-only">Carregando sua grade…</span>
          <i />
          <i />
          <i />
        </div>
      ) : events.isLoadingError ? (
        <div className="pn-aviso is-error" role="alert">
          <div className="pn-aviso-t">
            <b>Não foi possível carregar a grade.</b>
          </div>
          {isRetryableError(events.error) ? (
            <button
              type="button"
              className="pn-btn pn-ghost pn-sm"
              onClick={() => void events.refetch()}
            >
              Tentar novamente
            </button>
          ) : null}
        </div>
      ) : tab === 'prox' && mode === 'semana' ? (
        <Semana
          days={weekDays(today, weekOffset)}
          today={today}
          events={all.filter((event) => matchesSearch(event, query))}
          // O rascunho aparece tracejado na semana (WEB-436).
          offset={weekOffset}
          onOffset={setWeekOffset}
          canCreate={canCreate}
          onOpen={(id) => {
            open(id)
            if (wide) setMode('lista')
          }}
          onNew={(day) => setSheet({ kind: 'new', day })}
        />
      ) : (
        <div className="pn-jl">
          <div data-passeio="jogos">
            {list.length === 0 ? (
              <Vazio tab={tab} query={query} onNew={novoJogo} />
            ) : (
              <Lista
                events={list}
                tab={tab}
                now={now}
                today={today}
                bar={bar}
                showsGoing={showsGoing}
                goingById={goingById}
                numbers={eventNumbers}
                selected={shown?.id}
                onOpen={open}
              />
            )}
            {tab === 'pass' && list.length ? (
              <Link
                to="/admin/desempenho"
                hash="como-cada-jogo"
                className="pn-go"
              >
                Comparar os jogos em Desempenho <Arrow size={16} />
              </Link>
            ) : null}
          </div>
          {wide && detail ? (
            <aside className="pn-det" aria-label="Jogo aberto">
              {detail}
            </aside>
          ) : null}
        </div>
      )}

      {!wide && detail && selected ? (
        <DetalheFolha onClose={() => setSelected(null)}>{detail}</DetalheFolha>
      ) : null}

      {sheet ? <NovoJogo mode={sheet} onClose={() => setSheet(null)} /> : null}
      {divulgando && bar ? (
        <Divulgar
          bar={bar}
          jogos={paraDivulgar}
          inicial={divulgando}
          onClose={() => setDivulgando(null)}
          onMandou={() => {}}
        />
      ) : null}
      {ofertando && bar ? (
        <FolhaDaOferta
          casa={bar.houseOffer}
          jogos={jogosDaOferta(all, now)}
          inicial={ofertando}
          onClose={() => setOfertando(null)}
        />
      ) : null}

      {deleting ? (
        <EventDeleteDialog
          event={deleting}
          isDeleting={del.isPending}
          error={del.error ? getDeleteErrorMessage(del.error) : undefined}
          onConfirm={() => del.mutate({ eventId: deleting.id })}
          onCancel={() => setDeletingId(null)}
        />
      ) : null}
    </>
  )
}

function Vazio({
  tab,
  query,
  onNew
}: {
  tab: Tab
  query: string
  onNew: () => void
}) {
  const [titulo, texto] = query.trim()
    ? [
        `Nada com “${query.trim()}”`,
        'Tente o nome de um time ou do campeonato.'
      ]
    : tab === 'rasc'
      ? [
          'Nenhum rascunho',
          'Jogo salvo sem publicar fica aqui. O torcedor não vê.'
        ]
      : tab === 'pass'
        ? [
            'Nenhum jogo passado',
            'Depois do primeiro jogo, aqui fica quem viu e quem foi.'
          ]
        : [
            'Nenhum jogo no ar',
            'A semana pronta está em Hoje. Dá para pôr tudo no ar com um toque.'
          ]
  return (
    <div className="pn-card pn-empty">
      <p className="pn-disp">{titulo}</p>
      <p>{texto}</p>
      {query.trim() || tab === 'pass' ? null : (
        <div className="pn-empty-a">
          {tab === 'prox' ? (
            <Link to="/admin" className="pm-vai">
              Ver a semana
            </Link>
          ) : null}
          <button
            type="button"
            className={`pm-neutro${tab === 'prox' ? ' is-alto' : ''}`}
            onClick={onNew}
          >
            <Mais size={18} />
            Novo jogo
          </button>
        </div>
      )}
    </div>
  )
}

type RowProps = {
  events: AdminEvent[]
  tab: Tab
  now: number
  today: string
  bar: ReturnType<typeof useMyBar>['data']
  showsGoing: boolean
  goingById: Map<string, GoingGame>
  numbers: Map<string, EventNumbers>
  selected: string | undefined
  onOpen: (id: string) => void
}

function Lista(props: RowProps) {
  const { events, tab, today } = props
  const groups = new Map<string, AdminEvent[]>()
  for (const event of events) {
    const day = brasiliaDay(event.startsAt)
    groups.set(day, [...(groups.get(day) ?? []), event])
  }
  return (
    <>
      {[...groups].map(([day, items]) => (
        <section key={day} aria-label={relativeDayLabel(day, today)}>
          <h2 className="pn-day">
            {tab === 'prox' ? relativeDayLabel(day, today) : dayLabel(day)}
          </h2>
          <ul className="pn-rows">
            {items.map((event) => (
              <Linha key={event.id} event={event} {...props} />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

function Linha({
  event,
  tab,
  now,
  bar,
  showsGoing,
  goingById,
  numbers,
  selected,
  onOpen
}: RowProps & { event: AdminEvent }) {
  const state = eventState(event, now)
  const draft = isDraft(event)
  const numeros =
    draft || !bar
      ? []
      : numerosDoJogo({
          state:
            state === 'live' ? 'live' : tab === 'pass' ? 'past' : 'upcoming',
          numbers: numbers.get(event.id),
          neighborhood: bar.neighborhood,
          going: showsGoing ? goingCount(goingById.get(event.id)) : undefined
        })
  return (
    <li>
      <button
        type="button"
        className={`pn-row${selected === event.id ? ' is-on' : ''}`}
        aria-pressed={selected === event.id}
        onClick={() => onOpen(event.id)}
      >
        <Bolacha bolacha={event.bolacha} campeonato={event.championship} />
        <span className="pn-row-m">
          <b>{eventTitle(event)}</b>
          <span className="pn-row-q">
            {[brasiliaTime(event.startsAt), event.channel, event.championship]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {numeros.length ? (
            <span className="pn-m">{numeros.join(' · ')}</span>
          ) : null}
        </span>
        <Selo state={state} draft={draft} />
      </button>
    </li>
  )
}

function Semana({
  days,
  today,
  events,
  offset,
  onOffset,
  canCreate,
  onOpen,
  onNew
}: {
  days: string[]
  today: string
  events: AdminEvent[]
  offset: number
  onOffset: (offset: number) => void
  canCreate: boolean
  onOpen: (id: string) => void
  onNew: (day: string) => void
}) {
  const first = days[0] ?? today
  const last = days.at(-1) ?? today
  return (
    <>
      <div className="pn-wnav">
        <button
          type="button"
          className="pn-btn pn-ghost pn-ic"
          aria-label="Semana anterior"
          onClick={() => onOffset(offset - 1)}
        >
          <span className="pn-flip">
            <Arrow size={18} />
          </span>
        </button>
        <span>
          {weekdayShort(first).date} a {weekdayShort(last).date}
        </span>
        <button
          type="button"
          className="pn-btn pn-ghost pn-ic"
          aria-label="Próxima semana"
          onClick={() => onOffset(offset + 1)}
        >
          <Arrow size={18} />
        </button>
        {offset !== 0 ? (
          <button
            type="button"
            className="pn-lnk pn-lnk-b"
            onClick={() => onOffset(0)}
          >
            Esta semana
          </button>
        ) : null}
      </div>
      <div className="pn-week">
        {days.map((day) => {
          const label = weekdayShort(day)
          const games = events
            .filter((event) => brasiliaDay(event.startsAt) === day)
            .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
          return (
            <div
              key={day}
              className={`pn-wd${day === today ? ' is-today' : ''}`}
            >
              <h3>
                {label.weekday}
                <b>{label.date}</b>
              </h3>
              {games.map((event) => (
                <button
                  key={event.id}
                  type="button"
                  className={`pn-wg${isDraft(event) ? ' is-draft' : ''}`}
                  onClick={() => onOpen(event.id)}
                >
                  <b>{brasiliaTime(event.startsAt)}</b>
                  {eventTitle(event)}
                  {isDraft(event) ? (
                    <span className="sr-only"> (rascunho)</span>
                  ) : null}
                </button>
              ))}
              {canCreate && day >= today ? (
                <button
                  type="button"
                  className="pn-wadd"
                  aria-label={`Novo jogo em ${dayLabel(day)}`}
                  onClick={() => onNew(day)}
                >
                  <Mais size={16} />
                  Jogo
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </>
  )
}

function Detalhe({
  event,
  now,
  bar,
  elite,
  game,
  quemVai,
  row,
  interest,
  canCreate,
  saving,
  patchError,
  onPatch,
  onDivulgar,
  onOferta,
  onEdit,
  onDuplicate,
  onDelete
}: {
  event: AdminEvent
  now: number
  bar: ReturnType<typeof useMyBar>['data']
  elite: boolean
  game: GoingGame | undefined
  /** A leitura de onde `game` vem: sem ela, ninguém sabe se marcaram. */
  quemVai: Pick<
    ReturnType<typeof useGoingForGame>,
    'error' | 'isPending' | 'isLoadingError'
  > & { refetch: () => unknown }
  row: { uniqueVisitors: number; arrivals: number | null } | undefined
  interest: number | undefined
  canCreate: boolean
  saving: boolean
  patchError: string | null
  onPatch: (changes: {
    onBigScreen?: boolean
    withSound?: boolean
    attendanceEnabled?: boolean
    noHouseOffer?: boolean
    publish?: true
  }) => void
  /** Só com o bar e o jogo no ar, e o jogo ainda por acabar. */
  onDivulgar?: () => void
  onOferta: () => void
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const state = eventState(event, now)
  const day = brasiliaDay(event.startsAt)
  const today = brasiliaDay(now)
  const counts = goingCount(game)
  const screens = bar ? barScreen(bar).screens : null
  const screen = bar ? gameScreen(event, bar) : null
  const draft = isDraft(event)
  // Jogo encerrado não muda mais o que o torcedor vê: só leitura.
  const locked = state === 'past' || saving
  // A oferta que o jogo herda ou tem; "sem oferta neste jogo" a desliga.
  const offerText = event.houseOffer ?? bar?.houseOffer ?? null
  const people = [...(game?.people ?? [])].sort(
    (a, b) =>
      Number(Boolean(b.validatedAt)) - Number(Boolean(a.validatedAt)) ||
      new Date(a.markedAt).getTime() - new Date(b.markedAt).getTime()
  )
  const numeros = [
    state === 'past'
      ? ([counts.going, 'marcou', 'marcaram'] as const)
      : ([counts.going, 'vai assistir', 'vão assistir'] as const),
    [counts.arrived, 'chegou', 'chegaram'] as const,
    [row?.uniqueVisitors ?? 0, 'viu o jogo', 'viram o jogo'] as const
  ].filter(([valor]) => valor)
  return (
    <>
      <div className="pn-det-top">
        <Bolacha bolacha={event.bolacha} campeonato={event.championship} />
        <div>
          <h2 className="pn-disp">{eventTitle(event)}</h2>
          <p className="pn-det-m">
            {day === today
              ? 'Hoje'
              : day === shiftDay(today, 1)
                ? 'Amanhã'
                : dayLabel(day)}
            , {brasiliaTime(event.startsAt)}
            {event.channel ? `, ${event.channel}` : ''}
            <span>{event.championship}</span>
          </p>
          <Selo state={state} draft={draft} />
        </div>
      </div>

      <div className="pn-det-acts">
        {draft ? (
          <button
            type="button"
            className="pm-vai"
            disabled={saving || state === 'past'}
            aria-busy={saving}
            onClick={() => onPatch({ publish: true })}
          >
            {saving ? 'Publicando…' : 'Publicar'}
          </button>
        ) : onDivulgar ? (
          <button type="button" className="pm-vai" onClick={onDivulgar}>
            <Icone nome="megafone" />
            Divulgar
          </button>
        ) : null}
        <button type="button" className="pm-neutro is-alto" onClick={onEdit}>
          Editar
        </button>
      </div>

      {numeros.length ? (
        <div className="pn-trio">
          {numeros.map(([valor, um, varios]) => (
            <div key={varios}>
              <b>{valor}</b>
              <span>{plural(valor, um, varios)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {interest !== undefined && interest > 1 && state !== 'past' ? (
        <p className="pn-note">{interestLabel(interest)}.</p>
      ) : null}

      {elite && offerText ? (
        <div className="pn-det-of">
          <DesenhoDaOferta desenho={desenhoDaOferta(offerText)} />
          <span>
            <b>{event.noHouseOffer ? 'Sem oferta neste jogo' : offerText}</b>
            {onDivulgar ? (
              <button type="button" className="pm-lk" onClick={onOferta}>
                Trocar só neste jogo
              </button>
            ) : null}
          </span>
          <Interruptor
            ligado={!event.noHouseOffer}
            onChange={(ligado) => onPatch({ noHouseOffer: !ligado })}
            rotulo="Oferta da casa neste jogo"
            disabled={locked}
          />
        </div>
      ) : null}

      {screen ? (
        <div className="pn-sws">
          <div className="pn-sw">
            <Tv size={20} />
            <span>
              {screens && screens > 1
                ? `Passa nos ${screens} telões`
                : 'Passa no telão'}
            </span>
            <Interruptor
              ligado={screen.onBigScreen}
              onChange={(onBigScreen) => onPatch({ onBigScreen })}
              rotulo="Passa no telão"
              disabled={locked}
            />
          </div>
          <div className="pn-sw">
            <Sound size={20} />
            <span>Som ligado</span>
            <Interruptor
              ligado={screen.withSound}
              onChange={(withSound) => onPatch({ withSound })}
              rotulo="Som ligado"
              disabled={locked}
            />
          </div>
          {elite ? (
            <div className="pn-sw">
              <People size={20} />
              <span>
                Lista de quem vai
                {event.attendanceEnabled ? null : (
                  <small>
                    Fechada: ninguém novo marca. Quem já marcou segue com o
                    código.
                  </small>
                )}
              </span>
              <Interruptor
                ligado={event.attendanceEnabled}
                onChange={(attendanceEnabled) => onPatch({ attendanceEnabled })}
                rotulo="Lista de quem vai neste jogo"
                disabled={locked}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {patchError ? (
        <p className="pn-ferr" role="alert">
          {patchError}
        </p>
      ) : null}

      {/* Sem Elite a lista só traz quem tem código a honrar: vazia, não diz nada. */}
      {(elite || people.length) && !draft && event.attendanceEnabled ? (
        <>
          <div className="pn-chd pn-det-who">
            <h3>Quem vai</h3>
            {counts.going ? (
              <small>{countLabel(counts.going, 'marcou', 'marcaram')}</small>
            ) : null}
          </div>
          {people.length ? (
            <>
              <ul className="pn-who">
                {people.slice(0, 6).map((person, i) => (
                  <li key={`${person.name}-${person.markedAt}`}>
                    <span
                      className="pn-pa"
                      style={{
                        background: AVATAR_COLORS[i % AVATAR_COLORS.length]
                      }}
                    >
                      {initials(person.name)}
                    </span>
                    <span>
                      <b>{person.name}</b>
                      <span>
                        {person.validatedAt
                          ? `chegou ${brasiliaTime(person.validatedAt)}`
                          : `marcou ${dayLabel(brasiliaDay(person.markedAt))}`}
                      </span>
                      {person.validatedAt && person.useId ? (
                        <Desfazer
                          useId={person.useId}
                          name={person.name}
                          until={
                            new Date(person.validatedAt).getTime() +
                            ARRIVAL_UNDO_WINDOW_MS
                          }
                        />
                      ) : null}
                    </span>
                    {person.validatedAt ? (
                      <span className="pn-ok">
                        <Check size={14} />
                        Validou
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <Link
                to="/admin/quem-vai"
                hash={`jogo-${event.id}`}
                className="pn-go"
              >
                {counts.going > 1 ? `Ver os ${counts.going}` : 'Ver quem vai'}{' '}
                <Arrow size={16} />
              </Link>
            </>
          ) : quemVai.isPending ? (
            <p className="pn-note" role="status">
              Carregando quem vai…
            </p>
          ) : quemVai.isLoadingError ? (
            <div className="pn-err" role="alert">
              <p>Não foi possível carregar quem vai.</p>
              {isRetryableError(quemVai.error) ? (
                <button
                  type="button"
                  className="pn-btn pn-ghost pn-sm"
                  onClick={() => void quemVai.refetch()}
                >
                  Tentar de novo
                </button>
              ) : null}
            </div>
          ) : (
            <p className="pn-note">
              {state === 'past'
                ? 'Ninguém marcou este jogo.'
                : 'Ninguém marcou ainda. Quem marcar “Vou assistir aqui” aparece aqui, com o código para validar.'}
            </p>
          )}
        </>
      ) : null}

      <div className="pn-det-pe">
        <button
          type="button"
          className="pm-lk"
          onClick={onDuplicate}
          disabled={!canCreate}
          title="Abre o jogo uma semana depois, para revisar e publicar"
        >
          Duplicar
        </button>
        {bar ? (
          <Link to="/pub/$pubId" params={{ pubId: bar.id }} className="pm-lk">
            Ver como o torcedor vê
          </Link>
        ) : null}
        <button type="button" className="pm-lk is-apagar" onClick={onDelete}>
          Excluir
        </button>
      </div>
    </>
  )
}

/** Só o que foge do normal: ao vivo ou rascunho. */
function Selo({
  state,
  draft
}: {
  state: ReturnType<typeof eventState>
  draft: boolean
}) {
  if (draft) return <span className="pn-badge is-draft">Rascunho</span>
  if (state === 'live') return <span className="pn-badge is-live">Ao vivo</span>
  return null
}

function DetalheFolha({
  children,
  onClose
}: {
  children: React.ReactNode
  onClose: () => void
}) {
  // A folha é modal nativa (camada de cima): a confirmação do "Desfazer"
  // precisa abrir dentro dela, senão fica por baixo e não recebe o toque.
  const portal = useRef<HTMLDivElement>(null)
  return (
    <FolhaNativa
      className="pn-sheet pn-detsheet"
      aria-label="Jogo aberto"
      onClose={onClose}
    >
      <div className="pn-sheet-in">
        <header>
          <span />
          <button
            type="button"
            className="pn-btn pn-ghost pn-ic"
            aria-label="Fechar"
            onClick={onClose}
          >
            <Close size={18} />
          </button>
        </header>
        <div className="pn-sheet-body">
          <PortalProvider container={portal}>{children}</PortalProvider>
        </div>
      </div>
      <div ref={portal} className="onside-app pn-portal" />
    </FolhaNativa>
  )
}
