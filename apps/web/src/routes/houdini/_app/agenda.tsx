import { MEETING_CATEGORY } from '@findsports_oficial/api/lib/crm/text'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  type AgendaView,
  atMinutes,
  dayLabel,
  fold,
  fromLocalInput,
  lanes,
  minutesOf,
  periodOf,
  shiftDay,
  stepCursor,
  toLocalInput
} from '@/components/houdini/agenda'
import { Confirm } from '@/components/houdini/confirm'
import { leadName } from '@/components/houdini/crm'
import { formatTime } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { RemovableList } from '@/components/houdini/removable-list'
import { PageHead } from '@/components/houdini/shell'
import { appHref } from '@/lib/houdini-host'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/agenda')({
  head: () => ({ meta: [{ title: 'Agenda · Houdini' }] }),
  loader: ({ context }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchQuery(
      context.trpc.houdiniCrm.config.get.queryOptions()
    )
  },
  component: AgendaPage
})

type Range = inferRouterOutputs<AppRouter>['houdiniCrmAgenda']['range']
type CrmEvent = Range['events'][number]
type CrmTask = Range['tasks'][number]

const COLORS = {
  blue: 'Azul',
  green: 'Verde',
  yellow: 'Amarelo',
  red: 'Vermelho',
  purple: 'Roxo',
  gray: 'Cinza'
} as const
type Color = keyof typeof COLORS
const COLOR_KEYS = Object.keys(COLORS) as Color[]
const colorOf = (c: string | null): Color =>
  c && c in COLORS ? (c as Color) : 'blue'

const VIEWS: ReadonlyArray<{ value: AgendaView; label: string }> = [
  { value: 'month', label: 'Mês' },
  { value: 'week', label: 'Semana' },
  { value: 'day', label: 'Dia' },
  { value: 'list', label: 'Lista' }
]

/** A grade de Semana e Dia: 06h às 22h, 48 px por hora. */
const GRID_START = 6 * 60
const GRID_END = 22 * 60
const HOUR_PX = 48
const TASK_MIN = 30

type Dialog =
  | { kind: 'event'; event?: CrmEvent; start?: Date }
  | { kind: 'subscribe' }
  | { kind: 'categories' }
  | null

function AgendaPage() {
  const trpc = useTRPC()
  const today = brasiliaDay(new Date())
  // Celular abre na Lista; o resto, na Semana. Decidido no navegador.
  const [view, setView] = useState<AgendaView | null>(null)
  useEffect(() => {
    setView(window.matchMedia('(max-width: 760px)').matches ? 'list' : 'week')
  }, [])
  const [cursor, setCursor] = useState(today)
  const [q, setQ] = useState('')
  const [colors, setColors] = useState<ReadonlySet<Color>>(new Set())
  const [category, setCategory] = useState('')
  const [showTasks, setShowTasks] = useState(true)
  const [dialog, setDialog] = useState<Dialog>(null)

  const period = periodOf(view ?? 'week', cursor)
  const range = useQuery({
    ...trpc.houdiniCrmAgenda.range.queryOptions({
      from: period.from.toISOString(),
      to: period.to.toISOString()
    }),
    enabled: view !== null,
    placeholderData: keepPreviousData,
    meta: { errorToast: false }
  })
  const config = useQuery({
    ...trpc.houdiniCrm.config.get.queryOptions(),
    meta: { errorToast: false }
  })
  const categories = config.data?.values['crm.event_categories'] ?? []

  const needle = fold(q.trim())
  const matches = (...texts: Array<string | null>) =>
    !needle || texts.some((t) => t && fold(t).includes(needle))
  // Pela hora, e o nome desempata: a ordem não muda a cada leitura.
  const events = (range.data?.events ?? [])
    .filter(
      (e) =>
        (!colors.size || colors.has(colorOf(e.color))) &&
        (!category || e.category === category) &&
        matches(e.title, e.leadName, e.location, e.description, e.category)
    )
    .sort(
      (a, b) =>
        +new Date(a.startsAt) - +new Date(b.startsAt) ||
        a.title.localeCompare(b.title, 'pt-BR', { numeric: true })
    )
  // Tarefa não tem cor nem categoria: com esses filtros ligados, sai.
  const tasks =
    showTasks && !colors.size && !category
      ? (range.data?.tasks ?? [])
          .filter((t) => matches(t.title, t.leadName, t.description, t.type))
          .sort(
            (a, b) =>
              +new Date(a.dueAt) - +new Date(b.dueAt) ||
              a.title.localeCompare(b.title, 'pt-BR', { numeric: true })
          )
      : []

  const openNew = (start?: Date) => setDialog({ kind: 'event', start })
  const openEvent = (event: CrmEvent) => setDialog({ kind: 'event', event })

  const body = !view ? (
    <div className="hd-skeleton" style={{ height: 420 }} />
  ) : range.isError ? (
    <div className="hd-card" role="alert">
      <p className="hd-small" style={{ margin: 0 }}>
        {getUserFacingMessage(range.error, 'Não foi possível ler a agenda.')}
      </p>
      <div>
        <button
          type="button"
          className="hd-btn is-sm"
          onClick={() => void range.refetch()}
        >
          Tentar de novo
        </button>
      </div>
    </div>
  ) : !range.data ? (
    <div className="hd-skeleton" style={{ height: 420 }} />
  ) : view === 'month' ? (
    <MonthView
      days={period.days}
      cursor={cursor}
      today={today}
      events={events}
      tasks={tasks}
      onDay={(day) => {
        setCursor(day)
        setView('day')
      }}
      onNew={openNew}
      onEvent={openEvent}
    />
  ) : view === 'list' ? (
    <ListView
      days={period.days}
      today={today}
      title={period.title}
      events={events}
      tasks={tasks}
      onEvent={openEvent}
    />
  ) : (
    <TimeGrid
      days={period.days}
      today={today}
      events={events}
      tasks={tasks}
      onNew={openNew}
      onEvent={openEvent}
      onMore={(day) => {
        setCursor(day)
        setView(view === 'day' ? 'list' : 'day')
      }}
    />
  )

  return (
    <div className="hd-page hd-ag">
      <PageHead
        title="Agenda"
        summary="Compromissos do time e as tarefas que vencem, no horário de Brasília."
        actions={
          <>
            <button
              type="button"
              className="hd-btn"
              onClick={() => setDialog({ kind: 'subscribe' })}
            >
              Assinar no Google Agenda
            </button>
            <button
              type="button"
              className="hd-btn hd-btn-ink"
              onClick={() => openNew()}
            >
              Novo compromisso
            </button>
          </>
        }
      />

      <div className="hd-ag-bar">
        <div className="hd-ag-nav">
          <button
            type="button"
            className="hd-btn is-sm hd-ag-icon"
            aria-label="Período anterior"
            onClick={() => setCursor(stepCursor(view ?? 'week', cursor, -1))}
          >
            <Icon name="prev" size={18} />
          </button>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => setCursor(today)}
          >
            Hoje
          </button>
          <button
            type="button"
            className="hd-btn is-sm hd-ag-icon"
            aria-label="Próximo período"
            onClick={() => setCursor(stepCursor(view ?? 'week', cursor, 1))}
          >
            <Icon name="next" size={18} />
          </button>
          <h2 className="hd-ag-title" aria-live="polite">
            {period.title}
          </h2>
        </div>
        <fieldset className="hd-seg" aria-label="Visão">
          {VIEWS.map((v) => (
            <button
              key={v.value}
              type="button"
              aria-pressed={view === v.value}
              onClick={() => setView(v.value)}
            >
              {v.label}
            </button>
          ))}
        </fieldset>
      </div>

      <div className="hd-ag-filters">
        <label className="hd-search">
          <Icon name="search" size={18} />
          <span className="hd-sr">Buscar na agenda</span>
          <input
            className="hd-input"
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder="Buscar compromisso, lead ou local"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
        </label>
        <select
          className="hd-select hd-ag-cat"
          aria-label="Categoria"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">Todas as categorias</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <fieldset className="hd-chips hd-ag-chips" aria-label="Filtrar">
          {COLOR_KEYS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={colors.has(c)}
              aria-label={`Cor ${COLORS[c]}`}
              title={COLORS[c]}
              onClick={() => {
                const next = new Set(colors)
                if (!next.delete(c)) next.add(c)
                setColors(next)
              }}
            >
              <span className="hd-ag-dot" data-color={c} />
            </button>
          ))}
          <button
            type="button"
            aria-pressed={showTasks}
            onClick={() => setShowTasks(!showTasks)}
          >
            Tarefas
          </button>
          <button
            type="button"
            className="hd-ag-custom"
            onClick={() => setDialog({ kind: 'categories' })}
          >
            Personalizar
          </button>
        </fieldset>
      </div>

      {/* Trocando de período, o anterior fica apagado até o novo chegar. */}
      <div
        className="hd-ag-body"
        aria-busy={range.isPlaceholderData || undefined}
      >
        {body}
      </div>

      {dialog?.kind === 'event' ? (
        <Sheet
          label={dialog.event ? 'Editar compromisso' : 'Novo compromisso'}
          onClose={() => setDialog(null)}
        >
          <EventForm
            event={dialog.event}
            start={dialog.start}
            categories={categories}
            onDone={() => setDialog(null)}
          />
        </Sheet>
      ) : null}
      {dialog?.kind === 'subscribe' ? (
        <Sheet label="Assinar no Google Agenda" onClose={() => setDialog(null)}>
          <Subscribe token={config.data?.values['crm.ics_token']} />
        </Sheet>
      ) : null}
      {dialog?.kind === 'categories' && config.data ? (
        <Sheet label="Categorias da agenda" onClose={() => setDialog(null)}>
          <CategoriesForm
            categories={categories}
            defaults={config.data.defaults['crm.event_categories']}
            onDone={() => setDialog(null)}
          />
        </Sheet>
      ) : null}
    </div>
  )
}

function useTaskDone() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return useMutation(
    trpc.houdiniCrmAgenda.setTaskDone.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.houdiniCrmAgenda.pathKey()
        }),
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não deu para marcar.'))
    })
  )
}

/** A tarefa: caixa de marcar, título e lead. Outra forma que o compromisso. */
function TaskItem({
  task,
  style,
  compact
}: {
  task: CrmTask
  style?: React.CSSProperties
  compact?: boolean
}) {
  const done = useTaskDone()
  const isDone = Boolean(task.doneAt)
  return (
    <div className="hd-ag-task" data-done={isDone || undefined} style={style}>
      <button
        type="button"
        className="hd-ag-check"
        aria-pressed={isDone}
        aria-label={`${isDone ? 'Desmarcar' : 'Marcar como feita'}: ${task.title}`}
        disabled={done.isPending}
        onClick={() => done.mutate({ id: task.id, done: !isDone })}
      >
        {isDone ? <Icon name="check" size={12} strokeWidth={3} /> : null}
      </button>
      <span className="txt">
        <b title={task.title} data-polish-inteiro>
          {task.title}
        </b>
        {compact ? null : <small>{task.leadName}</small>}
      </span>
    </div>
  )
}

function EventChip({
  event,
  onEvent,
  style,
  showTime = true,
  short
}: {
  event: CrmEvent
  onEvent: (e: CrmEvent) => void
  style?: React.CSSProperties
  showTime?: boolean
  /** Meia hora na grade: hora e título na mesma linha. */
  short?: boolean
}) {
  return (
    <button
      type="button"
      className="hd-ag-ev"
      data-color={colorOf(event.color)}
      data-short={short || undefined}
      style={style}
      onClick={(e) => {
        e.stopPropagation()
        onEvent(event)
      }}
    >
      {short ? (
        <small className="hd-mono">{formatTime(event.startsAt)}</small>
      ) : null}
      <b title={event.title} data-polish-inteiro>
        {event.title}
      </b>
      {showTime && !short ? (
        <small className="hd-mono">
          {formatTime(event.startsAt)}–{formatTime(event.endsAt)}
        </small>
      ) : null}
    </button>
  )
}

const onDay = (day: string, at: string) => brasiliaDay(new Date(at)) === day

/** Compromisso que cruza a meia-noite aparece em cada dia que ocupa. */
const eventOnDay = (day: string, e: CrmEvent) =>
  new Date(e.startsAt) < atMinutes(shiftDay(day, 1), 0) &&
  new Date(e.endsAt) > atMinutes(day, 0)

function MonthView({
  days,
  cursor,
  today,
  events,
  tasks,
  onDay: openDay,
  onNew,
  onEvent
}: {
  days: string[]
  cursor: string
  today: string
  events: CrmEvent[]
  tasks: CrmTask[]
  onDay: (day: string) => void
  onNew: (start: Date) => void
  onEvent: (e: CrmEvent) => void
}) {
  const month = cursor.slice(0, 7)
  return (
    <div className="hd-ag-month">
      {days.slice(0, 7).map((d) => (
        <span key={d} className="hd-ag-wd" aria-hidden="true">
          {dayLabel(d, { weekday: 'short' }).replace('.', '')}
        </span>
      ))}
      {days.map((day) => {
        const dayEvents = events.filter((e) => eventOnDay(day, e))
        const dayTasks = tasks.filter((t) => onDay(day, t.dueAt))
        const shown = dayEvents.slice(0, 3)
        const more = dayEvents.length - shown.length + dayTasks.length
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: clicar no vazio do dia é atalho; pelo teclado, "Novo compromisso".
          <div
            key={day}
            className="hd-ag-cell"
            data-out={day.slice(0, 7) !== month || undefined}
            data-today={day === today || undefined}
            onClick={(e) => {
              if (e.target === e.currentTarget) onNew(atMinutes(day, 9 * 60))
            }}
          >
            <button
              type="button"
              className="hd-ag-num hd-mono"
              aria-label={dayLabel(day, {
                weekday: 'long',
                day: 'numeric',
                month: 'long'
              })}
              onClick={() => openDay(day)}
            >
              {Number(day.slice(8))}
            </button>
            {shown.map((e) => (
              <EventChip
                key={e.id}
                event={e}
                onEvent={onEvent}
                showTime={false}
              />
            ))}
            {more > 0 ? (
              <button
                type="button"
                className="hd-ag-more"
                onClick={() => openDay(day)}
              >
                {dayTasks.length && !dayEvents.length
                  ? `${dayTasks.length} ${dayTasks.length === 1 ? 'tarefa' : 'tarefas'}`
                  : `+${more}`}
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

function TimeGrid({
  days,
  today,
  events,
  tasks,
  onNew,
  onEvent,
  onMore
}: {
  days: string[]
  today: string
  events: CrmEvent[]
  tasks: CrmTask[]
  onNew: (start: Date) => void
  onEvent: (e: CrmEvent) => void
  /** O "+N" de faixas demais: abre o dia (da Semana) ou a lista (do Dia). */
  onMore: (day: string) => void
}) {
  // Faixas por coluna antes do "+N": a semana tem ~120 px por dia, então
  // três (duas e o "+N"); o Dia, cinco.
  const maxLanes = days.length === 1 ? 5 : 3
  const hours = Array.from(
    { length: (GRID_END - GRID_START) / 60 },
    (_, i) => GRID_START / 60 + i
  )
  const px = (minutes: number) =>
    ((Math.min(Math.max(minutes, GRID_START), GRID_END) - GRID_START) / 60) *
    HOUR_PX
  // Tarefa só data vai na faixa "Dia todo" do topo, fora da grade de horas.
  const allDayOn = (day: string) =>
    tasks.filter((t) => t.dueAllDay && onDay(day, t.dueAt))
  return (
    <div className="hd-ag-grid-wrap">
      <div
        className="hd-ag-grid"
        style={{ '--days': days.length } as React.CSSProperties}
        data-single={days.length === 1 || undefined}
      >
        <span className="hd-ag-corner" />
        {days.map((day) => (
          <span
            key={day}
            className="hd-ag-colhead"
            data-today={day === today || undefined}
          >
            {dayLabel(day, { weekday: 'short' }).replace('.', '')}{' '}
            <b className="hd-mono">{Number(day.slice(8))}</b>
          </span>
        ))}
        {days.some((day) => allDayOn(day).length) ? (
          <>
            <span className="hd-ag-allday-hd hd-mono">Dia todo</span>
            {days.map((day) => (
              <div key={day} className="hd-ag-allday">
                {allDayOn(day).map((t) => (
                  <TaskItem key={t.id} task={t} compact />
                ))}
              </div>
            ))}
          </>
        ) : null}
        <div className="hd-ag-hours" aria-hidden="true">
          {hours.map((h) => (
            <span key={h} className="hd-mono">
              {String(h).padStart(2, '0')}:00
            </span>
          ))}
        </div>
        {days.map((day) => {
          const dayStart = atMinutes(day, 0).getTime()
          const minuteIn = (at: Date) =>
            Math.round((at.getTime() - dayStart) / 60_000)
          const items = [
            ...events
              .filter((e) => eventOnDay(day, e))
              .map((e) => ({
                kind: 'event' as const,
                e,
                start: Math.max(minuteIn(new Date(e.startsAt)), 0),
                end: Math.min(minuteIn(new Date(e.endsAt)), 24 * 60)
              })),
            ...tasks
              .filter((t) => !t.dueAllDay && onDay(day, t.dueAt))
              .map((t) => {
                const start = minutesOf(new Date(t.dueAt))
                return {
                  kind: 'task' as const,
                  t,
                  start,
                  end: start + TASK_MIN
                }
              })
          ]
          const placed = lanes(items, maxLanes)
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: clicar no horário vazio é atalho; pelo teclado, "Novo compromisso".
            <div
              key={day}
              className="hd-ag-col"
              data-today={day === today || undefined}
              style={{ height: px(GRID_END) }}
              onClick={(e) => {
                if (e.target !== e.currentTarget) return
                const y = e.nativeEvent.offsetY
                const slot = Math.floor(y / (HOUR_PX / 2)) * 30
                onNew(atMinutes(day, GRID_START + slot))
              }}
            >
              {placed.map(({ item, lane, total }) => {
                const style = boxStyle(item.start, item.end, lane, total)
                return item.kind === 'event' ? (
                  <EventChip
                    key={item.e.id}
                    event={item.e}
                    onEvent={onEvent}
                    style={
                      {
                        ...style,
                        // Linhas do título que cabem com a hora embaixo: sem
                        // isso, o de uma hora saía cortado no meio da letra.
                        '--lines': Math.max(
                          1,
                          Math.min(6, Math.floor((style.height - 24) / 16))
                        )
                      } as React.CSSProperties
                    }
                    short={item.end - item.start <= 45}
                  />
                ) : (
                  <TaskItem
                    key={item.t.id}
                    task={item.t}
                    style={style}
                    compact
                  />
                )
              })}
              {placed.overflow.map((o) => (
                <button
                  key={`more-${o.start}`}
                  type="button"
                  className="hd-ag-lanemore hd-mono"
                  aria-label={`Mais ${o.n} em ${dayLabel(day, { day: 'numeric', month: 'long' })}`}
                  style={boxStyle(o.start, o.end, o.lane, o.total)}
                  onClick={() => onMore(day)}
                >
                  +{o.n}
                </button>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )

  function boxStyle(start: number, end: number, lane: number, total: number) {
    const top = px(start)
    return {
      top,
      height: Math.max(px(end) - top, 22),
      left: `calc(${(lane / total) * 100}% + 2px)`,
      width: `calc(${100 / total}% - 4px)`
    }
  }
}

function ListView({
  days,
  today,
  title,
  events,
  tasks,
  onEvent
}: {
  days: string[]
  today: string
  title: string
  events: CrmEvent[]
  tasks: CrmTask[]
  onEvent: (e: CrmEvent) => void
}) {
  // Dia todo primeiro, depois compromissos e tarefas juntos pela hora.
  const groups = days
    .map((day) => ({
      day,
      rows: [
        ...tasks
          .filter((t) => t.dueAllDay && onDay(day, t.dueAt))
          .map((t) => ({ kind: 'task' as const, t, at: 0 })),
        ...[
          ...events
            .filter((e) => eventOnDay(day, e))
            .map((e) => ({
              kind: 'event' as const,
              e,
              at: +new Date(e.startsAt)
            })),
          ...tasks
            .filter((t) => !t.dueAllDay && onDay(day, t.dueAt))
            .map((t) => ({ kind: 'task' as const, t, at: +new Date(t.dueAt) }))
        ].sort((a, b) => a.at - b.at)
      ]
    }))
    .filter((g) => g.rows.length)
  if (!groups.length) {
    return (
      <p className="hd-empty">
        Nada marcado em {title.toLowerCase()}. “Novo compromisso” marca o
        primeiro.
      </p>
    )
  }
  return (
    <div className="hd-ag-list">
      {groups.map((g) => (
        <section
          key={g.day}
          aria-label={dayLabel(g.day, { dateStyle: 'full' })}
        >
          <h3 className="hd-ag-day" data-today={g.day === today || undefined}>
            {dayLabel(g.day, {
              weekday: 'long',
              day: 'numeric',
              month: 'short'
            })}
            {g.day === today ? <span className="hd-pill">hoje</span> : null}
          </h3>
          <ul className="hd-list">
            {g.rows.map((r) => {
              if (r.kind === 'task') {
                const t = r.t
                return (
                  <li key={t.id} className="hd-ag-row is-task">
                    <span className="hd-mono when">
                      {t.dueAllDay ? 'dia todo' : formatTime(t.dueAt)}
                    </span>
                    <TaskItem task={t} />
                  </li>
                )
              }
              const e = r.e
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className="hd-ag-row"
                    onClick={() => onEvent(e)}
                  >
                    <span className="hd-mono when">
                      {formatTime(e.startsAt)}
                      <small>{formatTime(e.endsAt)}</small>
                    </span>
                    <span className="hd-ag-dot" data-color={colorOf(e.color)} />
                    <span className="what">
                      <b>{e.title}</b>
                      <small>
                        {[e.category, e.leadName, e.location]
                          .filter(Boolean)
                          .join(' · ') || 'Sem lead'}
                      </small>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

function EventForm({
  event,
  start,
  categories,
  onDone
}: {
  event?: CrmEvent
  start?: Date
  categories: string[]
  onDone: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const leads = useQuery({
    ...trpc.houdiniCrm.list.queryOptions({ sort: 'company', dir: 'asc' }),
    meta: { errorToast: false }
  })
  const initialStart = event?.startsAt
    ? new Date(event.startsAt)
    : (start ?? nextHalfHour())
  const [title, setTitle] = useState(event?.title ?? '')
  const [from, setFrom] = useState(toLocalInput(initialStart))
  const [to, setTo] = useState(
    toLocalInput(
      event?.endsAt
        ? new Date(event.endsAt)
        : new Date(initialStart.getTime() + 60 * 60_000)
    )
  )
  const [cat, setCat] = useState(event?.category ?? categories[0] ?? '')
  const [color, setColor] = useState<Color>(colorOf(event?.color ?? null))
  const [leadId, setLeadId] = useState(event?.leadId ?? '')
  const [location, setLocation] = useState(event?.location ?? '')
  const [description, setDescription] = useState(event?.description ?? '')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const done = (message: string) => {
    toast.success(message)
    void queryClient.invalidateQueries({
      queryKey: trpc.houdiniCrmAgenda.pathKey()
    })
    onDone()
  }
  const fail = (e: unknown) =>
    setError(getUserFacingMessage(e, 'Não deu para salvar.'))
  const create = useMutation(
    trpc.houdiniCrmAgenda.create.mutationOptions({
      onSuccess: () => done('Compromisso marcado.'),
      onError: fail
    })
  )
  const update = useMutation(
    trpc.houdiniCrmAgenda.update.mutationOptions({
      onSuccess: () => done('Compromisso salvo.'),
      onError: fail
    })
  )
  const remove = useMutation(
    trpc.houdiniCrmAgenda.delete.mutationOptions({
      onSuccess: () => done('Compromisso apagado.'),
      onError: fail
    })
  )
  const busy = create.isPending || update.isPending || remove.isPending
  // Categoria que saiu da lista continua no compromisso que já a tinha.
  const options =
    cat && !categories.includes(cat) ? [cat, ...categories] : categories

  return (
    <form
      method="post"
      className="hd-ad-form"
      onSubmit={(e) => {
        e.preventDefault()
        const startsAt = fromLocalInput(from)
        const endsAt = fromLocalInput(to)
        if (!startsAt || !endsAt) {
          setError('Preencha o início e o fim.')
          return
        }
        if (endsAt <= startsAt) {
          setError('O fim tem de ser depois do início.')
          return
        }
        setError(null)
        const input = {
          title,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          category: cat || null,
          color,
          leadId: leadId || null,
          location,
          description
        }
        if (event) update.mutate({ ...input, id: event.id })
        else create.mutate(input)
      }}
    >
      <h2 className="hd-ad-dialog-title">
        {event ? 'Editar compromisso' : 'Novo compromisso'}
      </h2>
      <label className="hd-label">
        Título
        <input
          className="hd-input"
          required
          maxLength={200}
          autoComplete="off"
          enterKeyHint="next"
          value={title}
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <div className="hd-ag-fields">
        <label className="hd-label">
          Início
          <input
            className="hd-input hd-mono"
            type="datetime-local"
            required
            step={300}
            value={from}
            disabled={busy}
            onChange={(e) => {
              const next = fromLocalInput(e.target.value)
              const prevStart = fromLocalInput(from)
              const prevEnd = fromLocalInput(to)
              // Mexer no início leva o fim junto, com a mesma duração.
              if (next && prevStart && prevEnd) {
                setTo(
                  toLocalInput(
                    new Date(
                      next.getTime() + (prevEnd.getTime() - prevStart.getTime())
                    )
                  )
                )
              }
              setFrom(e.target.value)
            }}
          />
        </label>
        <label className="hd-label">
          Fim
          <input
            className="hd-input hd-mono"
            type="datetime-local"
            required
            step={300}
            value={to}
            disabled={busy}
            aria-describedby={error ? 'ag-form-error' : undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      <div className="hd-ag-fields">
        <label className="hd-label">
          Categoria
          <select
            className="hd-select"
            value={cat}
            disabled={busy}
            onChange={(e) => setCat(e.target.value)}
          >
            <option value="">Sem categoria</option>
            {options.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="hd-label">
          Lead
          <select
            className="hd-select"
            value={leadId}
            disabled={busy}
            onChange={(e) => setLeadId(e.target.value)}
          >
            <option value="">
              {leads.isPending ? 'Carregando leads…' : 'Sem lead'}
            </option>
            {/* O lead do compromisso aparece mesmo antes de a lista chegar. */}
            {event?.leadId && !leads.data ? (
              <option value={event.leadId}>{event.leadName}</option>
            ) : null}
            {leads.data?.leads.map((l) => (
              <option key={l.id} value={l.id}>
                {leadName(l)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="hd-ag-colors">
        <legend className="hd-label">Cor</legend>
        {COLOR_KEYS.map((c) => (
          <label key={c} title={COLORS[c]}>
            <input
              type="radio"
              name="ag-color"
              className="hd-sr"
              checked={color === c}
              disabled={busy}
              onChange={() => setColor(c)}
            />
            <span className="hd-ag-swatch" data-color={c} />
            <span className="hd-sr">{COLORS[c]}</span>
          </label>
        ))}
      </fieldset>
      <label className="hd-label">
        Local
        <input
          className="hd-input"
          maxLength={300}
          autoComplete="off"
          value={location}
          disabled={busy}
          onChange={(e) => setLocation(e.target.value)}
        />
      </label>
      <label className="hd-label">
        Descrição
        <textarea
          className="hd-input hd-textarea"
          maxLength={5000}
          value={description}
          disabled={busy}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {error ? (
        <p id="ag-form-error" className="hd-ag-error" role="alert">
          {error}
        </p>
      ) : null}
      {confirming && event ? (
        <Confirm
          text={`Apagar “${event.title}”? Some da agenda e do Google Agenda de quem assinou.`}
          confirmLabel="Apagar compromisso"
          busy={remove.isPending}
          onConfirm={() => remove.mutate({ id: event.id })}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div className="hd-ad-form-foot">
          {event ? (
            <button
              type="button"
              className="hd-btn hd-btn-danger"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Apagar
            </button>
          ) : (
            <span className="hd-small">Fica no Grimório com o seu nome.</span>
          )}
          <button type="submit" className="hd-btn hd-btn-ink" disabled={busy}>
            {busy ? 'Salvando…' : event ? 'Salvar' : 'Marcar compromisso'}
          </button>
        </div>
      )}
    </form>
  )
}

/** A próxima meia hora cheia, em Brasília. */
function nextHalfHour() {
  const now = new Date()
  const day = brasiliaDay(now)
  return atMinutes(day, Math.ceil((minutesOf(now) + 1) / 30) * 30)
}

function Subscribe({ token }: { token: string | null | undefined }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const rotate = useMutation(
    trpc.houdiniCrm.config.newIcsToken.mutationOptions({
      onSuccess: () => {
        setConfirming(false)
        void queryClient.invalidateQueries({
          queryKey: trpc.houdiniCrm.config.get.queryKey()
        })
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não deu para gerar o link.'))
    })
  )
  // Sem link ainda: gera na primeira vez que a janela abre.
  const asked = useRef(false)
  useEffect(() => {
    if (token === null && !asked.current) {
      asked.current = true
      rotate.mutate()
    }
  }, [token, rotate])

  const current = rotate.data?.token ?? token
  const link = current
    ? (() => {
        const here = new URL(window.location.href)
        return new URL(
          appHref(`/api/houdini/agenda.ics?token=${current}`, here),
          here
        ).href
      })()
    : null

  return (
    <>
      <h2 className="hd-ad-dialog-title">Assinar no Google Agenda</h2>
      <p className="hd-small" style={{ margin: 0, lineHeight: 1.55 }}>
        No Google Agenda, em “Outras agendas”, toque em + › “Do URL” e cole o
        link. Compromissos e tarefas aparecem lá e se atualizam sozinhos, a cada
        poucas horas.
      </p>
      {link ? (
        <input
          className="hd-input hd-mono hd-ag-link"
          readOnly
          aria-label="Link da agenda"
          value={link}
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : (
        <div className="hd-skeleton" style={{ height: 42 }} />
      )}
      <p className="hd-small" style={{ margin: 0 }}>
        Quem tem o link vê a agenda do time. Não mande fora do time.
      </p>
      {confirming ? (
        <Confirm
          text="O link atual para de valer na hora. Quem assinou com ele precisa assinar de novo com o novo."
          confirmLabel="Trocar link"
          busy={rotate.isPending}
          onConfirm={() => rotate.mutate()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div className="hd-ad-form-foot">
          <button
            type="button"
            className="hd-btn"
            disabled={!link || rotate.isPending}
            onClick={() => setConfirming(true)}
          >
            Trocar link
          </button>
          <button
            type="button"
            className="hd-btn hd-btn-ink"
            disabled={!link}
            onClick={() => {
              if (!link) return
              void navigator.clipboard
                ?.writeText(link)
                .then(() => toast.success('Link copiado.'))
            }}
          >
            Copiar link
          </button>
        </div>
      )}
    </>
  )
}

function CategoriesForm({
  categories,
  defaults,
  onDone
}: {
  categories: string[]
  defaults: readonly string[]
  onDone: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const save = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: () => {
        toast.success('Categorias salvas.')
        setName('')
        void queryClient.invalidateQueries({
          queryKey: trpc.houdiniCrm.config.get.queryKey()
        })
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não deu para salvar.'))
    })
  )
  const write = (value: string[]) =>
    save.mutate({ key: 'crm.event_categories', value })
  const sameAsDefault = categories.join('\n') === defaults.join('\n')
  return (
    <form
      method="post"
      className="hd-ad-form"
      onSubmit={(e) => {
        e.preventDefault()
        const next = name.trim()
        if (!next) return
        if (categories.includes(next)) setName('')
        else write([...categories, next])
      }}
    >
      <h2 className="hd-ad-dialog-title">Categorias da agenda</h2>
      <RemovableList
        label="Categorias"
        items={categories}
        kept={{
          item: MEETING_CATEGORY,
          note: 'Fica: o Painel conta as reuniões por ela.'
        }}
        confirmText={(c) =>
          `Remover a categoria “${c}”? Os compromissos que já têm essa categoria continuam com ela.`
        }
        busy={save.isPending}
        onRemove={(c) => write(categories.filter((x) => x !== c))}
      />
      <div className="hd-tk-type">
        <input
          className="hd-input"
          aria-label="Categoria nova"
          placeholder="Almoço, Degustação…"
          maxLength={40}
          autoComplete="off"
          disabled={save.isPending}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="submit"
          className="hd-btn"
          disabled={!name.trim() || save.isPending}
        >
          Acrescentar
        </button>
      </div>
      <div className="hd-ad-form-foot">
        {sameAsDefault ? (
          <span className="hd-small">São as categorias padrão.</span>
        ) : (
          <button
            type="button"
            className="hd-btn"
            disabled={save.isPending}
            onClick={() => write([...defaults])}
          >
            Restaurar padrão
          </button>
        )}
        <button type="button" className="hd-btn hd-btn-ink" onClick={onDone}>
          Pronto
        </button>
      </div>
    </form>
  )
}

/** Folha no celular, janela no centro no desktop. Esc e o fundo fecham. */
function Sheet({
  label,
  onClose,
  children
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o clique é no fundo, fora da folha; pelo teclado, o Esc do <dialog> fecha.
    <dialog
      ref={ref}
      aria-label={label}
      className="hd-more hd-ad-dialog"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
