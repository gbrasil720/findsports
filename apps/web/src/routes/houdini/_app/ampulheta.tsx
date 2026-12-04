import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { BRASILIA_TIME_ZONE } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { formatDateTime } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { holdOnServer } from '@/lib/houdini-loader'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/ampulheta')({
  head: () => ({ meta: [{ title: 'Ampulheta · Houdini' }] }),
  loader: ({ context }) =>
    holdOnServer(
      context.queryClient.prefetchQuery(
        context.trpc.houdini.ampulheta.queryOptions()
      )
    ),
  component: AmpulhetaPage
})

type Ampulheta = inferRouterOutputs<AppRouter>['houdini']['ampulheta']
type Ending = Ampulheta['ending'][number]
type Gone = Ampulheta['gone'][number]

const DAYS = [7, 14, 30] as const
type Days = (typeof DAYS)[number]
const DAY = 86_400_000

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const fmt = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: BRASILIA_TIME_ZONE })
const ddmm = fmt({ day: '2-digit', month: '2-digit' })
const dm = fmt({ day: 'numeric', month: 'numeric' })
const weekdayShort = fmt({ weekday: 'short' })
const weekdayLong = fmt({ weekday: 'long' })

const cap = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`.replace('.', '')

/** "Hoje", "Amanhã", depois o dia da semana, em Brasília. */
function dayName(day: number, date: Date, long: boolean) {
  if (day === 0) return 'Hoje'
  if (day === 1) return 'Amanhã'
  return cap((long ? weekdayLong : weekdayShort).format(date))
}

/** O dia ao lado do nome: "quarta, 3/12" em hoje e amanhã, "6/12" no resto. */
function dayDetail(day: number, date: Date) {
  return day <= 1
    ? `${weekdayLong.format(date).replace('-feira', '')}, ${dm.format(date)}`
    : dm.format(date)
}

function venceu(daysAgo: number) {
  if (daysAgo <= 0) return 'venceu hoje'
  if (daysAgo === 1) return 'venceu ontem'
  return `venceu há ${daysAgo} dias`
}

/** O fim novo, como o `extendTrial` calcula: do fim atual ou de agora. */
function newEnd(currentEnd: string | null, days: Days) {
  const from = Math.max(currentEnd ? Date.parse(currentEnd) : 0, Date.now())
  return new Date(from + days * DAY)
}

const games = (n: number) =>
  n ? plural(n, 'jogo marcado', 'jogos marcados') : 'nenhum jogo'

/**
 * WEB-386: o teste do cadastro vence e a reconciliação tira o bar do ar sem
 * ninguém ver. Aqui fica a semana numa faixa, os dias com teste acabando e
 * quem já saiu. Estender e religar são o mesmo `adminBars.extendTrial`, que
 * religa o bar com o teste vencido e fica no Grimório.
 */
function AmpulhetaPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const data = useQuery({
    ...trpc.houdini.ampulheta.queryOptions(),
    staleTime: 30_000
  })
  const [onlyDay, setOnlyDay] = useState<number | null>(null)

  const extend = useMutation(
    trpc.adminBars.extendTrial.mutationOptions({
      onSuccess: async (result, input) => {
        const back = data.data?.gone.some((b) => b.id === input.barId)
        toast.success(
          `Teste até ${result.currentPeriodEnd ? formatDateTime(result.currentPeriodEnd) : 'a data nova'}.${back ? ' O bar voltou ao ar.' : ''}`
        )
        await Promise.all(
          [trpc.houdini, trpc.adminBars, trpc.grimorio].map((r) =>
            queryClient.invalidateQueries({ queryKey: r.pathKey() })
          )
        )
      },
      // A recusa do servidor diz por que não cabe (assinou no Stripe, mudou
      // agora há pouco); a genérica esconderia.
      onError: (error) =>
        toast.error(
          error.data?.code === 'PRECONDITION_FAILED' ||
            error.data?.code === 'CONFLICT'
            ? error.message
            : getUserFacingMessage(error, 'Não foi possível estender o teste.')
        )
    })
  )
  const busy = (barId: string) =>
    extend.isPending && extend.variables?.barId === barId
  const pick = (barId: string) => (days: Days) => extend.mutate({ barId, days })

  const now = Date.now()
  const week = Array.from({ length: 7 }, (_, day) => {
    const date = new Date(now + day * DAY)
    return {
      day,
      date,
      bars: data.data?.ending.filter((b) => b.day === day) ?? []
    }
  })
  const shown = week.filter(
    (d) => d.bars.length > 0 && (onlyDay === null || d.day === onlyDay)
  )
  const total = data.data?.ending.length ?? 0

  return (
    <div className="hd-page">
      <PageHead
        title="Ampulheta"
        summary={
          data.data
            ? `${plural(total, 'teste acaba', 'testes acabam')} nos próximos 7 dias. Sem assinatura, o bar sai do ar até um dia depois do fim.`
            : 'Testes do cadastro que acabam nos próximos 7 dias.'
        }
      />

      {data.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            Não foi possível ler a Ampulheta.
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void data.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !data.data ? (
        <>
          <div className="hd-skeleton" style={{ height: 72 }} />
          <div className="hd-skeleton" style={{ height: 220 }} />
        </>
      ) : (
        <>
          <fieldset className="hd-amp-week" aria-label="Testes por dia">
            {week.map((d) => (
              <button
                key={d.day}
                type="button"
                aria-pressed={onlyDay === d.day}
                data-empty={d.bars.length === 0 || undefined}
                onClick={() =>
                  setOnlyDay((current) => (current === d.day ? null : d.day))
                }
              >
                <span className="lbl">
                  {dayName(d.day, d.date, false)}{' '}
                  <span className="date">{ddmm.format(d.date)}</span>
                </span>
                <span className="num">{d.bars.length}</span>
              </button>
            ))}
          </fieldset>

          {shown.length === 0 ? (
            <p className="hd-empty is-dashed">
              {onlyDay === null
                ? 'Nenhum teste acaba nesta semana.'
                : 'Nenhum teste acaba neste dia.'}
            </p>
          ) : (
            shown.map((d) => (
              <section
                key={d.day}
                className="hd-amp-day"
                aria-labelledby={`amp-${d.day}`}
              >
                <h2 id={`amp-${d.day}`} className="hd-amp-day-hd">
                  {dayName(d.day, d.date, true).replace('-feira', '')}{' '}
                  <span>{dayDetail(d.day, d.date)}</span>
                </h2>
                <ul className="hd-list">
                  {d.bars.map((b) => (
                    <EndingRow
                      key={b.id}
                      bar={b}
                      busy={busy(b.id)}
                      disabled={extend.isPending}
                      onPick={pick(b.id)}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}

          <section className="hd-amp-day" aria-labelledby="amp-gone">
            <h2 id="amp-gone" className="hd-amp-day-hd">
              <span className="wide">Saíram do ar nos últimos 7 dias</span>
              <span className="narrow">Saíram do ar</span>{' '}
              <span>
                <span className="wide">teste vencido, sem assinatura</span>
                <span className="narrow">7 dias</span>
              </span>
            </h2>
            {data.data.gone.length === 0 ? (
              <p className="hd-small" style={{ margin: 0 }}>
                Nenhum bar saiu do ar por teste vencido nesta semana.
              </p>
            ) : (
              <ul className="hd-list">
                {data.data.gone.map((b) => (
                  <GoneRow
                    key={b.id}
                    bar={b}
                    busy={busy(b.id)}
                    disabled={extend.isPending}
                    onPick={pick(b.id)}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function BarName({
  id,
  name,
  place
}: {
  id: string
  name: string
  place: string
}) {
  return (
    <span className="name">
      <Link to="/houdini/bares/$barId" params={{ barId: id }}>
        {name}
      </Link>
      <span className="place"> · {place}</span>
    </span>
  )
}

function EndingRow({
  bar,
  busy,
  disabled,
  onPick
}: {
  bar: Ending
  busy: boolean
  disabled: boolean
  onPick: (days: Days) => void
}) {
  const plan = `${PLAN_NAMES[bar.plan]} teste`
  const pay = bar.pixAfterTrialAt ? (
    <span className="pay is-ok">
      <Icon name="check" size={14} />
      Pix agendado
    </span>
  ) : (
    <span className="pay is-none">sem pagamento</span>
  )
  const ends =
    bar.day === 0
      ? 'Acaba hoje'
      : bar.day === 1
        ? 'Acaba amanhã'
        : `Acaba em ${dm.format(bar.currentPeriodEnd ? new Date(bar.currentPeriodEnd) : new Date())}`
  return (
    <li className="hd-amp-row">
      <BarName id={bar.id} name={bar.name} place={bar.neighborhood} />
      <span className="meta">
        <span className="plan">{plan}</span>
        <span className="games">{games(bar.upcomingGames)}</span>
      </span>
      {pay}
      <ExtendButton
        verb="Estender"
        busyLabel="Estendendo…"
        title="Estender o teste por"
        sheetTitle={`Estender o teste do ${bar.name}`}
        sheetSub={`${ends}. ${PLAN_NAMES[bar.plan]} em teste, ${games(bar.upcomingGames)}, ${bar.pixAfterTrialAt ? 'com Pix agendado' : 'sem pagamento'}.`}
        currentEnd={bar.currentPeriodEnd}
        busy={busy}
        disabled={disabled}
        onPick={onPick}
      />
    </li>
  )
}

function GoneRow({
  bar,
  busy,
  disabled,
  onPick
}: {
  bar: Gone
  busy: boolean
  disabled: boolean
  onPick: (days: Days) => void
}) {
  const left = bar.upcomingGames
    ? plural(bar.upcomingGames, 'jogo que ninguém vê', 'jogos que ninguém vê')
    : 'nenhum jogo'
  return (
    <li className="hd-amp-row is-gone">
      <BarName id={bar.id} name={bar.name} place={bar.neighborhood} />
      <span className="meta">
        <span className="when">{venceu(bar.daysAgo)}</span>
        <span className="was">
          era {PLAN_NAMES[bar.plan]}
          <span className="left"> · {left}</span>
        </span>
      </span>
      <ExtendButton
        verb="Religar"
        busyLabel="Religando…"
        title="Religar com teste por"
        sheetTitle={`Religar o ${bar.name}`}
        sheetSub={`${cap(venceu(bar.daysAgo))}. Era ${PLAN_NAMES[bar.plan]} em teste, ${left}. Volta ao ar na hora.`}
        currentEnd={null}
        busy={busy}
        disabled={disabled}
        onPick={onPick}
      />
    </li>
  )
}

/**
 * O botão que abre a escolha ali mesmo: no computador um menu sob o botão
 * (tocar num prazo já estende), no celular uma folha com os três prazos e o
 * botão de confirmar. Cada prazo diz a data em que o teste passa a acabar.
 */
function ExtendButton({
  verb,
  busyLabel,
  title,
  sheetTitle,
  sheetSub,
  currentEnd,
  busy,
  disabled,
  onPick
}: {
  verb: string
  busyLabel: string
  title: string
  sheetTitle: string
  sheetSub: string
  currentEnd: string | null
  busy: boolean
  disabled: boolean
  onPick: (days: Days) => void
}) {
  const [open, setOpen] = useState<null | 'menu' | 'sheet'>(null)
  const [chosen, setChosen] = useState<Days>(14)
  const wrap = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!open || !d) return
    if (open === 'sheet') {
      d.showModal()
      return
    }
    d.show()
    const onDown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(null)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function go(days: Days) {
    setOpen(null)
    onPick(days)
  }

  return (
    <div ref={wrap} className="hd-amp-act">
      <button
        type="button"
        className="hd-btn"
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        disabled={disabled}
        onClick={() =>
          setOpen((current) =>
            current
              ? null
              : window.matchMedia('(max-width: 760px)').matches
                ? 'sheet'
                : 'menu'
          )
        }
      >
        {busy ? busyLabel : verb}
        <span className="chev" aria-hidden="true">
          <Icon name="next" size={14} />
        </span>
      </button>
      {open ? (
        // biome-ignore lint/a11y/useKeyWithClickEvents: o clique é no fundo, fora da folha; pelo teclado, o Esc do <dialog> fecha.
        <dialog
          ref={dialog}
          className="hd-amp-pop"
          data-sheet={open === 'sheet' || undefined}
          aria-label={open === 'sheet' ? sheetTitle : title}
          onClose={() => setOpen(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget && open === 'sheet')
              setOpen(null)
          }}
        >
          {open === 'menu' ? (
            <>
              <p className="t">{title}</p>
              {DAYS.map((n) => (
                <button key={n} type="button" onClick={() => go(n)}>
                  <span>{n} dias</span>
                  <span className="hd-mono">
                    até {ddmm.format(newEnd(currentEnd, n))}
                  </span>
                </button>
              ))}
            </>
          ) : (
            <div className="sheet">
              <span className="grab" aria-hidden="true" />
              <h2>{sheetTitle}</h2>
              <p className="sub">{sheetSub}</p>
              <fieldset className="opts" aria-label="Por quanto tempo">
                {DAYS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={chosen === n}
                    onClick={() => setChosen(n)}
                  >
                    <b>{n} dias</b>
                    <span className="hd-mono">
                      até {ddmm.format(newEnd(currentEnd, n))}
                    </span>
                  </button>
                ))}
              </fieldset>
              <p className="note">
                Fica no Grimório com o seu nome. O dono não é avisado.
              </p>
              <button
                type="button"
                className="hd-btn hd-btn-primary is-lg is-block"
                onClick={() => go(chosen)}
              >
                {verb} até {ddmm.format(newEnd(currentEnd, chosen))}
              </button>
            </div>
          )}
        </dialog>
      ) : null}
    </div>
  )
}
