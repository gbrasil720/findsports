import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay
} from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type FormEvent, type ReactNode, useState } from 'react'
import { toast } from 'sonner'

import { formatDate, formatTime, shortDay } from '@/components/houdini/format'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type Filter = 'todos' | 'conferir' | 'sem-canal'

export const Route = createFileRoute('/houdini/_app/jogos-da-semana')({
  head: () => ({ meta: [{ title: 'Jogos da semana · Houdini' }] }),
  validateSearch: (
    search: Record<string, unknown>
  ): { jogo?: string; filtro?: Filter } => ({
    ...(typeof search.jogo === 'string' ? { jogo: search.jogo } : {}),
    ...(search.filtro === 'conferir' || search.filtro === 'sem-canal'
      ? { filtro: search.filtro }
      : {})
  }),
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(
      context.trpc.houdini.jogosDaSemana.overview.queryOptions()
    )
  },
  component: JogosDaSemanaPage
})

type Overview =
  inferRouterOutputs<AppRouter>['houdini']['jogosDaSemana']['overview']
type Game = Overview['games'][number]
type Source = Game['sources'][number]
type Championship = NonNullable<Overview['championships']>[number]
type RunRow = Overview['runs'][number]

const usd = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`
const dm = (day: string) => {
  const [, m, d] = day.split('-')
  return `${Number(d)}/${Number(m)}`
}
const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

/** "ESPN e Disney+", "Globo, Premiere e Sportv". */
function andList(items: readonly string[]) {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`
}

function host(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

const needsCheck = (g: Game) => g.channels.length > 0 && !g.channelConfirmed
const noChannel = (g: Game) => g.channels.length === 0
const handChecked = (g: Game) => g.sources.find((s) => s.kind === 'houdini')

/** "Quinta, 3/12". */
function dayTitle(day: string) {
  const weekday = new Date(`${day}T15:00:00Z`)
    .toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' })
    .replace('-feira', '')
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${dm(day)}`
}

function monthName(now = new Date()) {
  return now.toLocaleDateString('pt-BR', {
    month: 'long',
    timeZone: BRASILIA_TIME_ZONE
  })
}

function Channels({ game }: { game: Game }) {
  if (noChannel(game))
    return (
      <span className="hd-ws-flag" data-tone="live">
        sem canal
      </span>
    )
  return (
    <>
      {game.channels.map((c) => (
        <span key={c} className="hd-ws-chip">
          {c}
        </span>
      ))}
      {needsCheck(game) ? (
        <span className="hd-ws-flag" data-tone="sand">
          a conferir
        </span>
      ) : null}
    </>
  )
}

function SourceRow({ source }: { source: Source }) {
  const what = source.channels.length
    ? source.channels.join(', ')
    : source.kind === 'football-data'
      ? 'data e hora, sem canal'
      : 'sem canal'
  return (
    <li>
      <span className="where">
        {source.kind === 'houdini' ? (
          `Houdini · ${source.by ?? 'admin'}`
        ) : source.url ? (
          <a href={source.url} target="_blank" rel="noreferrer">
            {host(source.url)}
          </a>
        ) : (
          'football-data.org'
        )}
      </span>
      <span className="what">{what}</span>
    </li>
  )
}

/** Campo de canais separados por vírgula; vazio não salva. */
function ChannelForm({
  initial,
  pending,
  onSave,
  onCancel
}: {
  initial: readonly string[]
  pending: boolean
  onSave: (channels: string[]) => void
  onCancel?: () => void
}) {
  const [text, setText] = useState(initial.join(', '))
  const channels = text
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (channels.length) onSave(channels)
  }
  return (
    <form method="post" className="hd-ws-form" onSubmit={submit}>
      <label className="hd-small" htmlFor="ws-canais">
        Canais, separados por vírgula
      </label>
      <input
        id="ws-canais"
        className="hd-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Globo, Premiere"
        autoComplete="off"
        enterKeyHint="done"
        maxLength={300}
      />
      <div className="hd-ws-actions">
        <button
          type="submit"
          className="hd-btn hd-btn-ink is-sm"
          disabled={pending || !channels.length}
        >
          {pending ? 'Salvando…' : 'Salvar canais'}
        </button>
        {onCancel ? (
          <button type="button" className="hd-btn is-sm" onClick={onCancel}>
            Cancelar
          </button>
        ) : null}
      </div>
    </form>
  )
}

function Ficha({ game }: { game: Game }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const confirm = useMutation(
    trpc.houdini.jogosDaSemana.confirmChannels.mutationOptions({
      onSuccess: () => {
        setEditing(false)
        toast.success('Canal conferido. Fica no Grimório.')
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível salvar o canal.')
        ),
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.houdini.jogosDaSemana.overview.queryKey()
        })
    })
  )
  const save = (channels: string[]) => confirm.mutate({ id: game.id, channels })
  const checked = handChecked(game)
  const day = brasiliaDay(game.startsAt)
  const weekday = dayTitle(day).split(',')[0]?.toLowerCase()

  let box: ReactNode
  if (editing || noChannel(game)) {
    box = (
      <div className="hd-ws-box" data-tone={noChannel(game) ? 'live' : 'sand'}>
        <b>{noChannel(game) ? 'Sem canal' : 'Trocar canais'}</b>
        {noChannel(game) ? (
          <p>
            Ainda não se sabe onde passa. Escreva os canais se souber, e o jogo
            fica conferido.
          </p>
        ) : null}
        <ChannelForm
          initial={game.channels}
          pending={confirm.isPending}
          onSave={save}
          onCancel={editing ? () => setEditing(false) : undefined}
        />
      </div>
    )
  } else if (needsCheck(game)) {
    box = (
      <div className="hd-ws-box" data-tone="sand">
        <b>Canal a conferir</b>
        <p>
          {andList(game.channels)}{' '}
          {game.channels.length === 1 ? 'aparece' : 'aparecem'} na mesma lista
          de 3 ou mais jogos da página, então pode ser a lista da competição,
          não deste jogo.
        </p>
        <div className="hd-ws-actions">
          <button
            type="button"
            className="hd-btn hd-btn-ink"
            disabled={confirm.isPending}
            onClick={() => save(game.channels)}
          >
            {confirm.isPending
              ? 'Confirmando…'
              : `Confirmar ${andList(game.channels)}`}
          </button>
          <button
            type="button"
            className="hd-btn"
            onClick={() => setEditing(true)}
          >
            Trocar canais
          </button>
        </div>
      </div>
    )
  } else {
    box = (
      <div className="hd-ws-box">
        <b>
          {checked ? 'Conferido no Houdini' : 'Canal confirmado pela página'}
        </b>
        <p>
          {checked
            ? `${checked.by ?? 'Admin'} conferiu${checked.at ? ` em ${formatDate(checked.at)}` : ''}. A rotina não regrava este jogo.`
            : 'A página deu os canais deste jogo, não a lista da rodada inteira.'}
        </p>
        <div className="hd-ws-actions">
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => setEditing(true)}
          >
            Trocar canais
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      <div>
        <h2 id="ws-ficha" className="hd-ws-ficha-title">
          {game.title}
        </h2>
        <p className="hd-ws-ficha-sub">
          {game.championship} · {weekday}, {dm(day)},{' '}
          {formatTime(game.startsAt)} ·{' '}
          {plural(game.bars, 'bar publicou', 'bares publicaram')}
        </p>
      </div>
      {box}
      <div className="hd-ws-block">
        <h3>De onde veio</h3>
        <ul className="hd-ws-sources">
          {game.sources.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a mesma página pode vir duas vezes
            <SourceRow key={i} source={s} />
          ))}
        </ul>
      </div>
      <p className="hd-ws-note">
        Confirmar ou trocar vale para os cards dos bares e o e-mail da segunda.
        Fica no Grimório.
      </p>
    </>
  )
}

/** A frase de baixo do campeonato: onde a busca não achou nada. */
function championshipNote(c: Championship) {
  // Entrou só pelo calendário: não houve busca para falhar.
  if (c.calendarOnly) return null
  if (c.error)
    return {
      tone: 'live',
      text: `${plural(c.pages, 'página lida', 'páginas lidas')}, ${c.error}`
    }
  if (c.searchGames === 0 && c.pages > 0)
    return { text: 'nenhuma página com data desta semana' }
  if (c.pages === 0 && c.skippedPages > 0)
    return { text: 'nenhuma página legível (robots.txt ou PDF)' }
  if (c.pages === 0) return { text: 'a busca não trouxe página' }
  return null
}

function Championships({ list }: { list: Overview['championships'] }) {
  if (!list)
    return (
      <p className="hd-small">
        A montagem desta semana ainda não guardou os campeonatos. Aparece aqui
        depois da próxima montagem.
      </p>
    )
  const empty = list.filter((c) => !c.calendarOnly && c.searchGames === 0)
  const broken = list.filter((c) => c.error)
  return (
    <>
      {empty.length ? (
        <div className="hd-ws-box" data-tone="sand" role="status">
          <p>
            <b>
              A busca não achou jogo fora do football-data em{' '}
              {plural(empty.length, 'campeonato', 'campeonatos')}.
            </b>{' '}
            {broken.length
              ? `${andList(broken.map((c) => c.championship))} ${broken.length === 1 ? 'teve' : 'tiveram'} páginas, mas a leitura falhou. `
              : ''}
            Vale olhar antes da quinta.
          </p>
        </div>
      ) : null}
      <div className="hd-table-wrap is-flat">
        <table className="hd-table hd-ws-table">
          <thead>
            <tr>
              <th scope="col">Campeonato</th>
              <th scope="col">Esporte</th>
              <th scope="col">Por que entrou</th>
              <th scope="col">Fonte</th>
              <th scope="col" className="n">
                Jogos
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const note = championshipNote(c)
              return (
                <tr key={`${c.sportId}-${c.championship}`}>
                  <td>
                    <b>{c.championship}</b>
                    {note ? (
                      <small className="note" data-tone={note.tone}>
                        {note.text}
                      </small>
                    ) : null}
                  </td>
                  <td>{c.sport.toLowerCase()}</td>
                  <td>
                    {[
                      c.always ? 'sempre' : null,
                      c.calendarOnly ? 'toda semana, sem busca' : null,
                      c.bars ? plural(c.bars, 'bar', 'bares') : null
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </td>
                  <td className="hd-mono">
                    {c.footballData ? 'football-data' : 'só busca'}
                  </td>
                  <td className="n hd-mono">{c.games}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

function runLabel(r: RunRow) {
  if (r.trigger === 'houdini') return 'rodar agora'
  if (r.mode === 'catalog') return 'monta a semana'
  if (r.mode === 'channels') return 'procura do canal'
  return 'rotina'
}

function runStatus(r: RunRow): { label: string; tone?: 'live' | 'sand' } {
  if (r.outcome === 'failed') return { label: 'falhou', tone: 'live' }
  if (r.stoppedByBudget) return { label: 'parou no teto', tone: 'sand' }
  if (r.outcome === 'errors') return { label: 'com erros', tone: 'sand' }
  return { label: 'ok' }
}

function duration(r: RunRow) {
  const s = Math.round(
    (new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()) / 1000
  )
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`
}

function JogosDaSemanaPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const navigate = Route.useNavigate()
  const { jogo, filtro = 'todos' } = Route.useSearch()
  const overview = useQuery({
    ...trpc.houdini.jogosDaSemana.overview.queryOptions(),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  const run = useMutation(
    trpc.bastidores.run.mutationOptions({
      onSuccess: (data) =>
        toast.success(
          data.queued
            ? 'Na fila. Leva uns minutos, o resultado aparece nas execuções.'
            : 'Rodou. O resultado está nas execuções.'
        ),
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'A rotina falhou.')),
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.houdini.jogosDaSemana.overview.queryKey()
        })
    })
  )

  const data = overview.data
  const games = data?.games ?? []
  const today = brasiliaDay(new Date())
  const ahead = games.filter((g) => brasiliaDay(g.startsAt) >= today)
  const toCheck = games.filter(needsCheck)
  const without = games.filter(noChannel)
  const shown = ahead.filter((g) =>
    filtro === 'conferir'
      ? needsCheck(g)
      : filtro === 'sem-canal'
        ? noChannel(g)
        : true
  )
  const days = [...new Set(shown.map((g) => brasiliaDay(g.startsAt)))]
  const selected =
    games.find((g) => g.id === jogo) ??
    shown.find((g) => needsCheck(g) || noChannel(g)) ??
    shown[0] ??
    null
  const budget = data?.config.monthlyBudgetUsd ?? 0
  const spentPct = budget
    ? Math.min(100, ((data?.monthUsd ?? 0) / budget) * 100)
    : 0

  const runButton = (block: boolean) => (
    <button
      type="button"
      className={`hd-btn hd-btn-ink${block ? ' is-lg is-block' : ''}`}
      disabled={run.isPending}
      onClick={() => run.mutate({ job: 'weekly_games' })}
    >
      {run.isPending ? 'Rodando…' : 'Rodar agora'}
    </button>
  )

  const filters: Array<{ key: Filter; label: string; n: number }> = [
    { key: 'todos', label: 'Todos', n: ahead.length },
    {
      key: 'conferir',
      label: 'A conferir',
      n: ahead.filter(needsCheck).length
    },
    { key: 'sem-canal', label: 'Sem canal', n: ahead.filter(noChannel).length }
  ]

  return (
    <div className="hd-page">
      <PageHead
        title="Jogos da semana"
        summary={
          <span className="hd-ws-lead">
            Os jogos que os bares passam, com onde passa no Brasil. Monta aos
            domingos a semana que começa e procura o canal que faltou às
            quintas.
          </span>
        }
        actions={<span className="hd-ws-run-top">{runButton(false)}</span>}
      />

      {overview.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(
              overview.error,
              'Não foi possível ler os jogos da semana.'
            )}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void overview.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !data ? (
        <>
          <div className="hd-skeleton" style={{ height: 108 }} />
          <div className="hd-ws">
            <div className="hd-skeleton" style={{ height: 420 }} />
            <div className="hd-skeleton hd-ws-ficha" style={{ height: 360 }} />
          </div>
        </>
      ) : (
        <>
          <dl className="hd-ws-stats">
            <div className="is-week">
              <dt>
                Jogos de {dm(data.weekStart)} a {dm(data.weekEnd)}
              </dt>
              <dd>{games.length}</dd>
            </div>
            <div className="is-extra">
              <dt>Com canal</dt>
              <dd>{games.length - without.length}</dd>
            </div>
            <div>
              <dt>A conferir</dt>
              <dd>{toCheck.length}</dd>
            </div>
            <div>
              <dt>Sem canal</dt>
              <dd>{without.length}</dd>
            </div>
            <div className="is-spend">
              <dt>Gasto em {monthName()}</dt>
              <dd>
                {usd(data.monthUsd)}{' '}
                <small className="of">de {usd(budget)}</small>
              </dd>
              <span className="hd-ws-meter" aria-hidden="true">
                <span style={{ width: `${spentPct}%` }} />
              </span>
            </div>
          </dl>

          <div className="hd-ws">
            <div className="hd-ws-main">
              <fieldset className="hd-ws-filters" aria-label="Filtro">
                {filters.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={filtro === f.key}
                    onClick={() =>
                      navigate({
                        search: (s) => ({
                          ...s,
                          filtro: f.key === 'todos' ? undefined : f.key
                        }),
                        replace: true,
                        resetScroll: false
                      })
                    }
                  >
                    {f.label} <span>{f.n}</span>
                  </button>
                ))}
              </fieldset>

              {!games.length ? (
                <div className="hd-card">
                  <p className="hd-small" style={{ margin: 0 }}>
                    A semana ainda não tem catálogo. “Rodar agora” monta.
                  </p>
                </div>
              ) : !days.length ? (
                <div className="hd-card">
                  <p className="hd-small" style={{ margin: 0 }}>
                    {filtro === 'todos'
                      ? 'Os jogos desta semana já passaram.'
                      : 'Nada aqui. Tudo conferido nos próximos dias.'}
                  </p>
                </div>
              ) : (
                days.map((day) => {
                  const ofDay = shown.filter(
                    (g) => brasiliaDay(g.startsAt) === day
                  )
                  return (
                    <section key={day} aria-label={dayTitle(day)}>
                      <div className="hd-section-hd hd-ws-day">
                        <h2>{dayTitle(day)}</h2>
                        <span className="meta">
                          {plural(ofDay.length, 'jogo', 'jogos')}
                        </span>
                      </div>
                      <div className="hd-list">
                        {ofDay.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            className="hd-ws-row"
                            aria-current={
                              selected?.id === g.id ? 'true' : undefined
                            }
                            onClick={() =>
                              navigate({
                                search: (s) => ({ ...s, jogo: g.id }),
                                replace: true,
                                resetScroll: false
                              })
                            }
                          >
                            <span className="time">
                              {formatTime(g.startsAt)}
                            </span>
                            <span className="game">
                              <b>{g.title}</b>
                              <small>{g.championship}</small>
                            </span>
                            <span className="chans">
                              <Channels game={g} />
                            </span>
                            <span className="bars">
                              <span className="n">{g.bars}</span>
                              <span className="u">
                                {g.bars === 1 ? ' bar' : ' bares'}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )
                })
              )}
              <p className="hd-ws-note">
                Número à direita: bares que já publicaram o jogo. Dados de
                jogos: football-data.org.
              </p>
              <span className="hd-ws-run-bottom">{runButton(true)}</span>
            </div>

            {selected ? (
              <aside className="hd-ws-ficha" aria-labelledby="ws-ficha">
                <Ficha key={selected.id} game={selected} />
              </aside>
            ) : null}
          </div>

          <section className="hd-ws-sec" aria-labelledby="ws-camp">
            <div className="hd-section-hd">
              <h2 id="ws-camp">Campeonatos da semana</h2>
              <span className="meta">
                {data.championships
                  ? `${data.championships.filter((c) => !c.calendarOnly).length} de até 17 · os que bares no ar passaram em 8 semanas, mais ${data.championships.filter((c) => c.always).length} de sempre`
                  : 'até 17 por semana'}
              </span>
            </div>
            <Championships list={data.championships} />
          </section>

          <section className="hd-ws-sec" aria-labelledby="ws-runs">
            <div className="hd-section-hd">
              <h2 id="ws-runs">Execuções</h2>
              <span className="meta">
                Cron {data.config.enabled ? 'ligado' : 'desligado'} · dom e qui,
                01:00 · teto e cron em{' '}
                <Link to="/houdini/feiticos" className="hd-link-quiet">
                  Feitiços
                </Link>
              </span>
            </div>
            {data.runs.length ? (
              <ul className="hd-ws-runs">
                {data.runs.map((r) => {
                  const status = runStatus(r)
                  return (
                    <li key={r.id}>
                      <span className="day">{shortDay(r.startedAt)}</span>
                      <span className="what">
                        {runLabel(r)}
                        {r.outcome === 'failed' && r.error ? (
                          <small>{r.error}</small>
                        ) : null}
                      </span>
                      <span className="hd-pill" data-tone={status.tone}>
                        {status.label}
                      </span>
                      <span className="usd">
                        {r.costUsd === null ? '—' : usd(r.costUsd)}
                      </span>
                      <span className="dur">{duration(r)}</span>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="hd-small">Nenhuma execução neste mês.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
