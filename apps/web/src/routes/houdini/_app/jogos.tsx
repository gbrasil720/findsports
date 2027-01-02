import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  EVENT_CHAMPIONSHIP_MAX_LENGTH,
  EVENT_CHAMPIONSHIP_MIN_LENGTH
} from '@findsports_oficial/db/event-limits'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay,
  brasiliaDayStart,
  isEventLive
} from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient
} from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { HoldButton } from '@/components/houdini/hold-button'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { countLabel } from '@/lib/plural'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type ListInput = inferRouterInputs<AppRouter>['adminEvents']['list']
type List = inferRouterOutputs<AppRouter>['adminEvents']['list']
type Game = List['games'][number]
type Warning = Game['warnings'][number]

const FILTERS = [
  { key: 'today', label: 'Hoje', period: 'today', onlyWarnings: false },
  { key: 'week', label: 'Esta semana', period: 'week', onlyWarnings: false },
  { key: 'all', label: 'Todos', period: 'all', onlyWarnings: false },
  { key: 'warned', label: 'Com aviso', period: 'all', onlyWarnings: true }
] as const satisfies ReadonlyArray<{
  key: keyof List['counts']
  label: string
  period: ListInput['period']
  onlyWarnings: boolean
}>

const nextPage = { getNextPageParam: (last: List) => last.nextCursor }

function listInput(filter: number, search: string) {
  const { period, onlyWarnings } = FILTERS[filter] ?? FILTERS[1]
  return { period, onlyWarnings, search: search.trim() || undefined }
}

export const Route = createFileRoute('/houdini/_app/jogos')({
  head: () => ({ meta: [{ title: 'Jogos · Houdini' }] }),
  // Só no navegador: o cliente tRPC fala com `/api/trpc` relativo, que o SSR
  // não resolve. Na navegação (e no preload do trilho) a lista já chega pronta.
  loader: ({ context }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchInfiniteQuery(
      context.trpc.adminEvents.list.infiniteQueryOptions(
        listInput(1, ''),
        nextPage
      )
    )
  },
  component: JogosPage
})

const WARN_SHORT: Record<Warning['kind'], string> = {
  duplicate: 'duplicado',
  free_text: 'time fora do catálogo',
  divergent: 'não bate com outro'
}

/** Dia e hora em Brasília, no formato dos campos `date` e `time`. */
function brt(date: Date | string) {
  const [day = '', time = ''] = new Date(date)
    .toLocaleString('sv-SE', { timeZone: BRASILIA_TIME_ZONE })
    .split(' ')
  return { day, time: time.slice(0, 5) }
}

function fromBrt(day: string, time: string) {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return new Date(
    brasiliaDayStart(day).getTime() + (hours * 60 + minutes) * 60_000
  )
}

/** "hoje", "amanhã" ou nulo, para o dia em Brasília. */
function nearDay(day: string) {
  if (day === brasiliaDay(Date.now())) return 'hoje'
  if (day === brasiliaDay(Date.now(), 1)) return 'amanhã'
  return null
}

/** "Hoje, qua 3/12", "Sex 5/12". */
function dayHeading(day: string) {
  const date = new Date(`${day}T12:00:00Z`)
  const weekday = date
    .toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' })
    .replace('.', '')
  const short = `${weekday} ${date.getUTCDate()}/${date.getUTCMonth() + 1}`
  const near = nearDay(day)
  if (near) return `${near[0]?.toUpperCase()}${near.slice(1)}, ${short}`
  return `${short[0]?.toUpperCase()}${short.slice(1)}`
}

/** "hoje, 19:00 às 21:00", "12/12, 16:00". */
function whenLabel(game: Game) {
  const { day, time } = brt(game.startsAt)
  const dayText = nearDay(day) ?? `${day.slice(8, 10)}/${day.slice(5, 7)}`
  const end = game.endsAt ? ` às ${brt(game.endsAt).time}` : ''
  return `${dayText}, ${time}${end}`
}

function groupByDay(games: Game[]) {
  const groups: { day: string; games: Game[] }[] = []
  for (const game of games) {
    const day = brt(game.startsAt).day
    const last = groups.at(-1)
    if (last?.day === day) last.games.push(game)
    else groups.push({ day, games: [game] })
  }
  return groups
}

const num = (n: number) => n.toLocaleString('pt-BR')

function JogosPage() {
  const trpc = useTRPC()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState(1)
  // Nulo: no desktop a ficha mostra o primeiro; no celular, nada aberto.
  const [pickedId, setPickedId] = useState<string | null>(null)
  const { onlyWarnings, period } = FILTERS[filter] ?? FILTERS[1]

  const query = useInfiniteQuery({
    ...trpc.adminEvents.list.infiniteQueryOptions(
      listInput(filter, search),
      nextPage
    ),
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const pages = query.data?.pages ?? []
  const games = pages.flatMap((p) => p.games)
  const counts = pages[0]?.counts
  const picked = games.find((g) => g.id === pickedId) ?? games[0] ?? null
  const groups = groupByDay(games)

  // Carrega a página seguinte quando o fim da lista chega perto.
  const sentinel = useRef<HTMLDivElement>(null)
  const {
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage
  } = query
  useEffect(() => {
    const node = sentinel.current
    // Depois de uma falha, só o "Tentar de novo" pede a página: o observador
    // recriado dispararia de novo sozinho, sem parar.
    if (!node || !hasNextPage || isFetchNextPageError) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) {
          void fetchNextPage()
        }
      },
      { rootMargin: '400px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage])

  /** ↑↓ anda na lista e leva a ficha junto. */
  function onListKey(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const at = games.findIndex((g) => g.id === picked?.id)
    const next = games[at + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    setPickedId(next.id)
    document
      .querySelector<HTMLButtonElement>(`[data-game="${next.id}"]`)
      ?.focus()
  }

  return (
    <div className="hd-page hd-jg">
      <PageHead title="Jogos" titleId="jogos-h" />
      <div className="hd-jg-cols">
        <section className="hd-jg-main" aria-labelledby="jogos-h">
          <label className="hd-search">
            <Icon name="search" size={18} />
            <span className="hd-sr">Buscar jogo</span>
            <input
              type="search"
              className="hd-input"
              placeholder="Time, campeonato ou bar"
              enterKeyHint="search"
              autoComplete="off"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <fieldset className="hd-chips" aria-label="Filtrar jogos">
            {FILTERS.map((f, index) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={index === filter}
                onClick={() => {
                  setFilter(index)
                  setPickedId(null)
                }}
              >
                {f.label}
                {counts ? (
                  <span className="hd-mono">{num(counts[f.key])}</span>
                ) : null}
              </button>
            ))}
          </fieldset>

          {query.isError && !query.data ? (
            <div className="hd-card" role="alert">
              <p className="hd-small" style={{ margin: 0 }}>
                {getUserFacingMessage(
                  query.error,
                  'Não foi possível carregar os jogos.'
                )}
              </p>
              <div>
                <button
                  type="button"
                  className="hd-btn is-sm"
                  onClick={() => void query.refetch()}
                >
                  Tentar de novo
                </button>
              </div>
            </div>
          ) : !query.data ? (
            <div className="hd-jg-groups" aria-busy="true">
              <div className="hd-skeleton" style={{ height: 22, width: 160 }} />
              <div className="hd-skeleton" style={{ height: 320 }} />
            </div>
          ) : games.length === 0 ? (
            <p className="hd-empty">
              {onlyWarnings
                ? 'Nenhum jogo com aviso. Tudo em ordem.'
                : search.trim()
                  ? 'Nenhum jogo com essa busca.'
                  : period === 'today'
                    ? 'Nenhum jogo hoje.'
                    : 'Nenhum jogo neste período.'}
            </p>
          ) : (
            <div
              className={pickedId ? 'hd-jg-groups is-picked' : 'hd-jg-groups'}
              aria-busy={query.isFetching || undefined}
            >
              {groups.map((group, index) => {
                // O último dia pode continuar na página seguinte.
                const partial = index === groups.length - 1 && hasNextPage
                return (
                  <section key={group.day} aria-label={dayHeading(group.day)}>
                    <div className="hd-jg-day">
                      <h2>{dayHeading(group.day)}</h2>
                      {partial ? null : (
                        <span>
                          {countLabel(group.games.length, 'jogo', 'jogos')}
                        </span>
                      )}
                    </div>
                    <ul className="hd-list hd-jg-rows" onKeyDown={onListKey}>
                      {group.games.map((game) => (
                        <GameRow
                          key={game.id}
                          game={game}
                          selected={game.id === picked?.id}
                          onPick={() => setPickedId(game.id)}
                        />
                      ))}
                    </ul>
                  </section>
                )
              })}
              <div ref={sentinel} />
              {isFetchingNextPage ? (
                <div className="hd-skeleton" style={{ height: 120 }} />
              ) : query.isFetchNextPageError ? (
                <div>
                  <button
                    type="button"
                    className="hd-btn is-sm"
                    onClick={() => void fetchNextPage()}
                  >
                    Tentar de novo
                  </button>
                </div>
              ) : null}
              <p className="hd-small" style={{ margin: 0 }}>
                Rascunhos ficam fora. Número à direita: quem vai.
              </p>
            </div>
          )}
        </section>

        {picked ? (
          <aside
            className="hd-jg-ficha"
            aria-label="Jogo escolhido"
            data-open={pickedId ? '' : undefined}
          >
            <div className="hd-jg-ficha-top">
              <button
                type="button"
                className="hd-back"
                onClick={() => setPickedId(null)}
              >
                <Icon name="prev" size={18} />
                Jogos
              </button>
            </div>
            <GamePanel key={picked.id} game={picked} />
          </aside>
        ) : null}
      </div>
    </div>
  )
}

function GameRow({
  game,
  selected,
  onPick
}: {
  game: Game
  selected: boolean
  onPick: () => void
}) {
  const live = isEventLive(game)
  const warnings = game.warnings.map((w) => WARN_SHORT[w.kind]).join(' · ')
  const tags = (
    <>
      {live ? (
        <span className="live">
          <span className="hd-dot" aria-hidden="true" />
          ao vivo
        </span>
      ) : null}
      {warnings ? <span className="warn">{warnings}</span> : null}
    </>
  )
  return (
    <li aria-current={selected || undefined}>
      <button type="button" data-game={game.id} onClick={onPick}>
        <span className="when hd-mono">{brt(game.startsAt).time}</span>
        <span className="what">
          <b>{gameTitle(game)}</b>
          {/* Desktop: campeonato na linha de baixo, bar na coluna. Celular: o bar embaixo. */}
          <small className="is-wide">
            {live ? null : <span>{game.championship}</span>}
            {tags}
          </small>
          <small className="is-narrow">
            <span>{game.barName}</span>
            {tags}
          </small>
        </span>
        <span className="bar">{game.barName}</span>
        <span className="going hd-mono">
          {game.going ? num(game.going) : '–'}
        </span>
      </button>
    </li>
  )
}

function warningCopy(
  warning: Warning,
  game: Game
): { title: string; text: string; fix: string | null } {
  switch (warning.kind) {
    case 'duplicate': {
      const { day, time } = brt(game.startsAt)
      const when = `às ${time}${nearDay(day) ? ` ${nearDay(day)}` : ''}`
      const same = `O bar tem outro ${gameTitle(game)} ${when}.`
      return {
        title: 'Jogo duplicado',
        text: warning.canDelete
          ? `${same} Ninguém marcou presença neste nem tem código dele, então pode sair sem levar nada junto.`
          : `${same} Este tem presença marcada ou código, então fica. Abra o outro para ver se ele pode sair.`,
        fix: warning.canDelete ? 'Apagar este duplicado' : null
      }
    }
    case 'free_text': {
      const names = warning.suggestion?.map((t) => t.name).join(' e ')
      return {
        title: 'Time fora do catálogo',
        text: names
          ? `“${warning.text}” foi digitado à mão e não está ligado a nenhum time. O jogo não aparece para quem segue ${names}.`
          : `“${warning.text}” foi digitado à mão e não está ligado a nenhum time. Nenhum time do catálogo casa com esse nome sem dúvida, então não há conserto automático.`,
        fix: names ? `Ligar a ${names}` : null
      }
    }
    case 'divergent': {
      const others = warning.games.map((other) => {
        const { day, time } = brt(other.startsAt)
        const near =
          day === brt(game.startsAt).day
            ? ''
            : ` de ${day.slice(8, 10)}/${day.slice(5, 7)}`
        const who = other.source === 'list' ? 'a lista da semana' : 'outro bar'
        return `${who} tem ${other.title} às ${time}${near}`
      })
      return {
        title: 'Horário ou adversário diferente',
        text: `Aqui está ${gameTitle(game)} às ${brt(game.startsAt).time}, mas ${others.join('; ')}. Confira qual vale e corrija abaixo, se for o caso.`,
        fix: null
      }
    }
  }
}

function GamePanel({ game }: { game: Game }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const start = brt(game.startsAt)
  const [day, setDay] = useState(start.day)
  const [startTime, setStartTime] = useState(start.time)
  const [endTime, setEndTime] = useState(
    game.endsAt ? brt(game.endsAt).time : ''
  )
  const [championship, setChampionship] = useState(game.championship)
  const [fixedText, setFixedText] = useState<string | null>(null)

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: trpc.adminEvents.list.pathKey()
    })
  }

  const fix = useMutation(
    trpc.adminEvents.fix.mutationOptions({
      onSuccess: async (result) => {
        if (result.warning === 'duplicate') {
          toast.success('Duplicado apagado.')
        } else {
          setFixedText(
            `Ligado a ${result.teams.join(' e ')}. Já aparece para quem segue o time.`
          )
        }
        await refresh()
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não foi possível consertar.'))
    })
  )
  const update = useMutation(
    trpc.adminEvents.update.mutationOptions({
      onSuccess: async (result) => {
        toast.success(
          result.changed.length ? 'Jogo salvo.' : 'Nada mudou no jogo.'
        )
        await refresh()
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não foi possível salvar.'))
    })
  )
  const remove = useMutation(
    trpc.adminEvents.delete.mutationOptions({
      onSuccess: async () => {
        toast.success('Jogo apagado.')
        await refresh()
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não foi possível apagar.'))
    })
  )
  const busy = fix.isPending || update.isPending || remove.isPending

  function save() {
    const startsAt = fromBrt(day, startTime)
    if (Number.isNaN(startsAt.getTime())) {
      toast.error('Preencha o dia e a hora de início.')
      return
    }
    let endsAt: Date | null = null
    if (endTime) {
      endsAt = fromBrt(day, endTime)
      // Termina antes do começo no relógio: o jogo vira a meia-noite.
      if (endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 86_400_000)
    }
    update.mutate({
      eventId: game.id,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt?.toISOString() ?? null,
      championship
    })
  }

  return (
    <div className="hd-jg-panel">
      <header className="hd-jg-panel-hd">
        <div>
          <h2>{gameTitle(game)}</h2>
          <p>
            {game.championship} · {whenLabel(game)}
            <span className="is-wide"> · {game.barName}</span>
          </p>
        </div>
        <Link
          to="/houdini/bares/$barId"
          params={{ barId: game.barId }}
          className="hd-jg-bar-link"
        >
          <span className="is-wide">Abrir o bar</span>
          <span className="is-narrow">{game.barName}</span>
        </Link>
      </header>

      {game.warnings.map((warning) => {
        const copy = warningCopy(warning, game)
        return (
          <div key={warning.kind} className="hd-jg-warn" role="alert">
            <b>{copy.title}</b>
            <p>{copy.text}</p>
            {copy.fix && warning.kind !== 'divergent' ? (
              <button
                type="button"
                className="hd-btn hd-btn-ink"
                disabled={busy}
                onClick={() =>
                  fix.mutate({ eventId: game.id, warning: warning.kind })
                }
              >
                {fix.isPending ? 'Consertando…' : copy.fix}
              </button>
            ) : null}
          </div>
        )
      })}
      {fixedText ? (
        <div role="status" className="hd-done">
          <Icon name="check" size={16} />
          {fixedText}
        </div>
      ) : null}

      <dl className="hd-jg-nums">
        <div>
          <dt>Vão</dt>
          <dd>{num(game.going)}</dd>
        </div>
        <div>
          <dt>Códigos</dt>
          <dd>{num(game.codes)}</dd>
        </div>
        <div>
          <dt>Interessados</dt>
          <dd>{num(game.interested)}</dd>
        </div>
      </dl>

      <form
        method="post"
        className="hd-jg-form"
        aria-labelledby={`editar-${game.id}`}
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <h3 id={`editar-${game.id}`}>Editar</h3>
        <div className="hd-jg-when">
          <label className="hd-label">
            Dia
            <input
              type="date"
              className="hd-input"
              required
              value={day}
              onChange={(event) => setDay(event.target.value)}
            />
          </label>
          <label className="hd-label">
            Início
            <input
              type="time"
              className="hd-input"
              required
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
            />
          </label>
          <label className="hd-label">
            Fim
            <input
              type="time"
              className="hd-input"
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
            />
          </label>
        </div>
        <label className="hd-label">
          Campeonato
          <input
            className="hd-input"
            required
            minLength={EVENT_CHAMPIONSHIP_MIN_LENGTH}
            autoComplete="off"
            maxLength={EVENT_CHAMPIONSHIP_MAX_LENGTH}
            value={championship}
            onChange={(event) => setChampionship(event.target.value)}
          />
        </label>
        <p className="hd-small" style={{ margin: 0 }}>
          Quem marcou presença não é avisado da mudança. Fica no Grimório.
        </p>
        <div className="hd-jg-actions">
          <HoldButton
            label="Segure para apagar"
            busyLabel="Apagando…"
            block={false}
            busy={remove.isPending}
            disabled={busy}
            onConfirm={() => remove.mutate({ eventId: game.id })}
          />
          <div className="hd-jg-save">
            <button type="submit" className="hd-btn hd-btn-ink" disabled={busy}>
              {update.isPending ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
