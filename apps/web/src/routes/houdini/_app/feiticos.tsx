import { maintenanceForecast } from '@findsports_oficial/api/lib/maintenance-forecast'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { formatDateTime, formatTime } from '@/components/houdini/format'
import { PageHead } from '@/components/houdini/shell'
import {
  SPELL_GROUPS,
  SPELL_ORDER,
  type SpellField,
  spellFields,
  spellInfo
} from '@/components/houdini/spells'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/feiticos')({
  head: () => ({ meta: [{ title: 'Feitiços · Houdini' }] }),
  loader: ({ context }) =>
    context.queryClient
      .ensureQueryData(context.trpc.appConfig.list.queryOptions())
      .catch(() => undefined),
  component: FeiticosPage
})

type Spell = inferRouterOutputs<AppRouter>['appConfig']['list'][number]

// WEB-387: passado o prazo, o feitiço volta ao padrão sozinho.
const PRAZOS = [
  { label: '15 min', minutes: 15 },
  { label: '1 h', minutes: 60 },
  { label: '24 h', minutes: 24 * 60 },
  { label: 'Sem prazo', minutes: null }
] as const

// WEB-466: a previsão sai da hora do clique, sem fuso para digitar.
const PREVISOES = [
  { label: '30 min', minutes: 30 },
  { label: '1 h', minutes: 60 },
  { label: '2 h', minutes: 120 },
  { label: 'Sem previsão', minutes: null }
] as const

type Maintenance = { on: boolean; backAt: string | null }

/** O que abre ao lado (no celular, a folha de baixo). */
type Panel =
  | { kind: 'toggle'; key: string }
  | { kind: 'edit'; key: string }
  | { kind: 'maintenance' }

function remaining(expiresAt: string, now = Date.now()) {
  const minutes = Math.max(
    0,
    Math.round((Date.parse(expiresAt) - now) / 60_000)
  )
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** O aviso depois de gravar: o que mudou e por quanto tempo. */
function doneMessage(
  key: string,
  value: unknown,
  minutes: number | null | undefined
) {
  if (key === 'app.maintenance') {
    return (value as Maintenance).on
      ? 'App em manutenção.'
      : 'App de volta ao ar.'
  }
  const por = PRAZOS.find((p) => p.minutes === minutes && minutes)
  const name = spellInfo(key).name
  const state =
    typeof value === 'boolean' ? (value ? 'ligado' : 'desligado') : 'lançado'
  return `${name}: ${state}${por ? ` por ${por.label}` : ''}.`
}

function useSpellMutations(onDone: () => void) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const reload = () =>
    queryClient.invalidateQueries({ queryKey: trpc.appConfig.list.queryKey() })
  const set = useMutation(
    trpc.appConfig.set.mutationOptions({
      onSuccess: async (r, input) => {
        toast.success(doneMessage(r.key, input.value, input.expiresInMinutes))
        onDone()
        await reload()
      },
      onError: (error) =>
        toast.error(
          error.data?.code === 'BAD_REQUEST'
            ? `Valor recusado. ${error.message}`
            : getUserFacingMessage(error, 'Não foi possível mudar o feitiço.')
        )
    })
  )
  const reset = useMutation(
    trpc.appConfig.reset.mutationOptions({
      onSuccess: async (r) => {
        toast.success(`${spellInfo(r.key).name} voltou ao padrão.`)
        onDone()
        await reload()
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível voltar ao padrão.')
        )
    })
  )
  return { set, reset, busy: set.isPending || reset.isPending }
}

function FeiticosPage() {
  const trpc = useTRPC()
  const [panel, setPanel] = useState<Panel | null>(null)
  const list = useQuery({
    ...trpc.appConfig.list.queryOptions(),
    meta: { errorToast: false }
  })
  const spells = list.data ?? []
  const byKey = (key: string) => spells.find((s) => s.key === key)
  const close = () => setPanel(null)
  const mutations = useSpellMutations(close)

  const open =
    panel?.kind === 'maintenance'
      ? byKey('app.maintenance')
      : panel
        ? byKey(panel.key)
        : undefined

  return (
    <div className="hd-page hd-spells-page">
      <PageHead
        title="Feitiços"
        summary={
          <>
            <span className="hd-spell-wide">
              Mudam o app sem publicar código.{' '}
            </span>
            Valem em até 1 minuto.
            <span className="hd-spell-wide">
              {' '}
              Se o banco cair, tudo volta ao padrão.
            </span>
          </>
        }
      />

      <div className={`hd-spells${panel && open ? ' has-panel' : ''}`}>
        <div className="hd-spells-list">
          {list.isError ? (
            <div className="hd-card" role="alert">
              <p style={{ margin: 0 }}>
                {getUserFacingMessage(
                  list.error,
                  'Não foi possível carregar os feitiços.'
                )}
              </p>
              <button
                type="button"
                className="hd-btn"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => void list.refetch()}
              >
                Tentar de novo
              </button>
            </div>
          ) : list.isLoading ? (
            <>
              <div className="hd-skeleton" style={{ height: 96 }} />
              <div className="hd-skeleton" style={{ height: 240 }} />
            </>
          ) : (
            <>
              <MaintenanceCard
                spell={byKey('app.maintenance')}
                onOpen={() => setPanel({ kind: 'maintenance' })}
              />
              {SPELL_GROUPS.map((group) => {
                const inGroup = spells
                  .filter((s) => spellInfo(s.key).group === group)
                  .sort(
                    (a, b) =>
                      SPELL_ORDER.indexOf(a.key) - SPELL_ORDER.indexOf(b.key)
                  )
                if (!inGroup.length) return null
                return (
                  <section
                    key={group}
                    className="hd-spell-group"
                    aria-labelledby={`grupo-${group}`}
                  >
                    <h2 id={`grupo-${group}`} className="hd-spell-group-h">
                      {group}
                    </h2>
                    <div className="hd-card hd-spell-card">
                      {inGroup.map((spell) => (
                        <SpellRow
                          key={spell.key}
                          spell={spell}
                          selected={
                            panel?.kind !== 'maintenance' &&
                            panel?.key === spell.key
                          }
                          busy={mutations.busy}
                          onToggle={() =>
                            setPanel({ kind: 'toggle', key: spell.key })
                          }
                          onEdit={() =>
                            setPanel({ kind: 'edit', key: spell.key })
                          }
                        />
                      ))}
                    </div>
                  </section>
                )
              })}
            </>
          )}
        </div>

        {panel && open ? (
          <SidePanel onClose={close}>
            {panel.kind === 'maintenance' ? (
              <MaintenancePanel
                spell={open}
                mutations={mutations}
                onClose={close}
              />
            ) : panel.kind === 'toggle' ? (
              <TogglePanel spell={open} mutations={mutations} onClose={close} />
            ) : (
              <EditPanel
                key={open.key}
                spell={open}
                mutations={mutations}
                onClose={close}
              />
            )}
          </SidePanel>
        ) : null}
      </div>
    </div>
  )
}

/** Etiqueta da linha: areia com prazo correndo, acid fora do padrão. */
function SpellTag({ spell }: { spell: Spell }) {
  if (spell.expiresAt) {
    const state =
      typeof spell.valor === 'boolean'
        ? `${spell.valor ? 'ligado' : 'desligado'}, `
        : ''
    return (
      <span className="hd-spell-tag" data-tone="sand">
        {state}volta em {remaining(spell.expiresAt)}
      </span>
    )
  }
  if (spell.sobrescrito) {
    return (
      <span className="hd-spell-tag" data-tone="acid">
        lançado
      </span>
    )
  }
  return null
}

function SpellRow({
  spell,
  selected,
  busy,
  onToggle,
  onEdit
}: {
  spell: Spell
  selected: boolean
  busy: boolean
  onToggle: () => void
  onEdit: () => void
}) {
  const info = spellInfo(spell.key)
  const nameId = useId()
  const isBool = typeof spell.valor === 'boolean'
  const text = (
    <span className="hd-spell-text">
      <span className="hd-spell-name">
        <span id={nameId}>{info.name}</span> <SpellTag spell={spell} />
      </span>
      <span className="hd-spell-phrase">{info.phrase(spell.valor)}</span>
      <code className="hd-spell-key">{spell.key}</code>
    </span>
  )

  if (isBool) {
    return (
      <div className="hd-spell-row" data-selected={selected || undefined}>
        {text}
        <button
          type="button"
          role="switch"
          className="hd-switch"
          aria-checked={spell.valor === true}
          aria-labelledby={nameId}
          disabled={busy}
          onClick={onToggle}
        />
      </div>
    )
  }
  if (info.inIa) {
    return (
      <Link to="/houdini/ia" className="hd-spell-row is-link">
        {text}
        <span className="hd-spell-go">na tela da IA ›</span>
      </Link>
    )
  }
  return (
    <button
      type="button"
      className="hd-spell-row is-link"
      data-selected={selected || undefined}
      aria-expanded={selected}
      onClick={onEdit}
    >
      {text}
      <span className="hd-spell-go is-strong">Editar</span>
    </button>
  )
}

/**
 * No computador, a coluna da direita; no celular, a folha de baixo com o
 * fundo escurecido. Esc e o fundo fecham.
 */
function SidePanel({
  children,
  onClose
}: {
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    ref.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <>
      <button
        type="button"
        className="hd-spell-scrim"
        aria-label="Fechar"
        tabIndex={-1}
        onClick={onClose}
      />
      <aside ref={ref} className="hd-spell-panel" tabIndex={-1}>
        <span className="hd-spell-grip" aria-hidden />
        {children}
      </aside>
    </>
  )
}

type Mutations = ReturnType<typeof useSpellMutations>

function PrazoPicker({
  value,
  onChange,
  options = PRAZOS,
  label = 'Por quanto tempo'
}: {
  value: number
  onChange: (index: number) => void
  options?: ReadonlyArray<{ label: string; minutes: number | null }>
  label?: string
}) {
  return (
    <div className="hd-spell-field">
      <span className="hd-spell-label">{label}</span>
      <fieldset className="hd-seg hd-spell-seg" aria-label={label}>
        {options.map((p, index) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={value === index}
            onClick={() => onChange(index)}
          >
            {p.label}
          </button>
        ))}
      </fieldset>
    </div>
  )
}

function backAtClock(minutes: number | null) {
  return minutes === null
    ? null
    : formatTime(new Date(Date.now() + minutes * 60_000))
}

/** Rodapé de quem mudou, como no Grimório. */
function LastChange({ spell }: { spell: Spell }) {
  return (
    <p className="hd-spell-foot">
      {spell.updatedAt
        ? `Mudou em ${formatDateTime(spell.updatedAt)}${
            spell.updatedByNome ? ` por ${spell.updatedByNome}` : ''
          } · `
        : 'Nunca mudou · '}
      <Link to="/houdini/grimorio" className="hd-link-quiet">
        no Grimório
      </Link>
    </p>
  )
}

/**
 * Interruptor: a mudança é confirmada aqui, junto com o prazo. Voltar ao
 * padrão não pergunta prazo: apaga o desvio.
 */
function TogglePanel({
  spell,
  mutations,
  onClose
}: {
  spell: Spell
  mutations: Mutations
  onClose: () => void
}) {
  const info = spellInfo(spell.key)
  const next = !spell.valor
  const toDefault = same(next, spell.padrao)
  const [prazo, setPrazo] = useState(1)
  const minutes = PRAZOS[prazo]?.minutes ?? null
  const verb = next ? 'Ligar' : 'Desligar'
  const clock = backAtClock(minutes)

  return (
    <>
      <code className="hd-spell-key">{spell.key}</code>
      <h2 className="hd-spell-panel-h">
        {verb} {lowerFirst(info.name)}?
      </h2>
      <p className="hd-spell-panel-p">{next ? info.on : info.off}</p>
      {toDefault ? (
        <p className="hd-spell-note">
          Volta ao padrão. Fica assim até alguém mudar, e o Grimório anota.
        </p>
      ) : (
        <>
          <PrazoPicker value={prazo} onChange={setPrazo} />
          <p className="hd-spell-note">
            {clock
              ? `Volta a ${spell.valor ? 'ligar' : 'desligar'} sozinho às ${clock}. O Grimório anota.`
              : 'Fica assim até alguém mudar. O Grimório anota.'}
          </p>
        </>
      )}
      <div className="hd-spell-actions">
        <button
          type="button"
          className="hd-btn hd-btn-ink is-lg"
          disabled={mutations.busy}
          onClick={() =>
            toDefault
              ? mutations.reset.mutate({ key: spell.key })
              : mutations.set.mutate({
                  key: spell.key,
                  value: next,
                  expiresInMinutes: minutes
                })
          }
        >
          {mutations.busy
            ? 'Gravando…'
            : toDefault || minutes === null
              ? verb
              : `${verb} por ${PRAZOS[prazo]?.label}`}
        </button>
        <button type="button" className="hd-btn is-lg" onClick={onClose}>
          Cancelar
        </button>
      </div>
    </>
  )
}

function fieldError(field: SpellField, value: unknown) {
  if (field.kind !== 'number') return null
  if (typeof value !== 'number' || Number.isNaN(value))
    return 'Digite um número.'
  if (field.int && !Number.isInteger(value)) return 'Só número inteiro.'
  if (field.min !== null && value < field.min)
    return `O mínimo é ${field.min.toLocaleString('pt-BR')}.`
  if (field.max !== null && value > field.max)
    return `O máximo é ${field.max.toLocaleString('pt-BR')}.`
  return null
}

const lowerFirst = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1)

function numberField(fields: SpellField[] | null, key: string) {
  const field = fields?.find((f) => f.key === key)
  return field?.kind === 'number' ? field : null
}

function asJson(value: unknown) {
  return JSON.stringify(value, null, 2)
}

/**
 * Feitiço de vários valores: campos de verdade saídos do esquema do registro,
 * com o prazo junto e "Editar como JSON" para o resto.
 */
function EditPanel({
  spell,
  mutations,
  onClose
}: {
  spell: Spell
  mutations: Mutations
  onClose: () => void
}) {
  const info = spellInfo(spell.key)
  const fields = spellFields(spell.key)
  const baseId = useId()
  const [draft, setDraft] = useState<Record<string, unknown>>(
    () => ({ ...(spell.valor as Record<string, unknown>) }) // os campos editam a cópia
  )
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(spell.valor as Record<string, unknown>).map(([k, v]) => [
        k,
        typeof v === 'number'
          ? v.toLocaleString('pt-BR', {
              minimumFractionDigits:
                numberField(fields, k)?.int === false ? 2 : 0
            })
          : ''
      ])
    )
  )
  const [asJsonMode, setAsJsonMode] = useState(!fields)
  const [json, setJson] = useState(asJson(spell.valor))
  const [jsonError, setJsonError] = useState<string | null>(null)
  const [prazo, setPrazo] = useState(3)
  const minutes = PRAZOS[prazo]?.minutes ?? null

  const errors = fields
    ? Object.fromEntries(
        fields.map((f) => [f.key, fieldError(f, draft[f.key])])
      )
    : {}
  const invalid = Object.values(errors).some(Boolean)

  function submit() {
    let value: unknown = draft
    if (asJsonMode) {
      try {
        value = JSON.parse(json)
        setJsonError(null)
      } catch {
        setJsonError('JSON inválido.')
        return
      }
    } else if (invalid) {
      return
    }
    if (same(value, spell.valor)) {
      toast.message('Nada mudou.')
      return
    }
    mutations.set.mutate({
      key: spell.key,
      value,
      expiresInMinutes: minutes
    })
  }

  return (
    <>
      <code className="hd-spell-key">{spell.key}</code>
      <h2 className="hd-spell-panel-h">{info.group ?? info.name}</h2>
      <p className="hd-spell-panel-p">{info.about ?? spell.descricao}</p>

      {asJsonMode ? (
        <div className="hd-spell-field">
          <label className="hd-spell-label" htmlFor={`${baseId}-json`}>
            Valor em JSON
          </label>
          <textarea
            id={`${baseId}-json`}
            className="hd-input hd-textarea hd-mono"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={json}
            onChange={(e) => setJson(e.target.value)}
            aria-invalid={jsonError ? true : undefined}
            aria-describedby={jsonError ? `${baseId}-json-e` : undefined}
          />
          {jsonError ? (
            <p id={`${baseId}-json-e`} className="hd-spell-error" role="alert">
              {jsonError}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="hd-card hd-spell-form">
          {fields?.map((field) => {
            const id = `${baseId}-${field.key}`
            if (field.kind === 'boolean') {
              return (
                <div key={field.key} className="hd-spell-form-row">
                  <span className="hd-spell-text">
                    <span className="hd-spell-name" id={id}>
                      {field.label}
                    </span>
                    {field.hint ? (
                      <span className="hd-spell-phrase">{field.hint}</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    className="hd-switch"
                    aria-checked={draft[field.key] === true}
                    aria-labelledby={id}
                    onClick={() =>
                      setDraft((d) => ({ ...d, [field.key]: !d[field.key] }))
                    }
                  />
                </div>
              )
            }
            const error = errors[field.key]
            const range =
              field.min !== null && field.max !== null
                ? `de ${field.min.toLocaleString('pt-BR', { minimumFractionDigits: field.int ? 0 : 2 })} a ${field.max.toLocaleString('pt-BR')}`
                : null
            return (
              <div key={field.key} className="hd-spell-form-row is-field">
                <label className="hd-spell-name" htmlFor={id}>
                  {field.label}
                </label>
                <input
                  id={id}
                  className="hd-input hd-mono"
                  inputMode={field.int ? 'numeric' : 'decimal'}
                  enterKeyHint="done"
                  autoComplete="off"
                  value={text[field.key] ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value
                    setText((t) => ({ ...t, [field.key]: raw }))
                    const n = Number(raw.replace(/\./g, '').replace(',', '.'))
                    setDraft((d) => ({
                      ...d,
                      [field.key]: raw.trim() === '' ? Number.NaN : n
                    }))
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`${id}-h`}
                />
                <span
                  id={`${id}-h`}
                  className={error ? 'hd-spell-error' : 'hd-spell-phrase'}
                >
                  {error ?? range}
                </span>
              </div>
            )
          })}
        </div>
      )}

      <PrazoPicker value={prazo} onChange={setPrazo} />
      <p className="hd-spell-note">
        Com prazo, volta ao padrão sozinho e o Grimório anota.
      </p>

      <div className="hd-spell-actions">
        <button
          type="button"
          className="hd-btn hd-btn-ink"
          disabled={mutations.busy || (!asJsonMode && invalid)}
          onClick={submit}
        >
          {mutations.set.isPending ? 'Gravando…' : 'Lançar'}
        </button>
        {spell.sobrescrito ? (
          <button
            type="button"
            className="hd-btn"
            disabled={mutations.busy}
            onClick={() => mutations.reset.mutate({ key: spell.key })}
          >
            {mutations.reset.isPending ? 'Gravando…' : 'Voltar ao padrão'}
          </button>
        ) : null}
        <button
          type="button"
          className="hd-btn hd-spell-narrow"
          onClick={onClose}
        >
          Cancelar
        </button>
      </div>

      <div className="hd-spell-meta">
        <p className="hd-spell-foot">
          Padrão: {lowerFirst(info.phrase(spell.padrao))}
        </p>
        <LastChange spell={spell} />
        {fields ? (
          <button
            type="button"
            className="hd-link-quiet hd-spell-json"
            onClick={() => {
              setJson(asJson(asJsonMode ? spell.valor : draft))
              setAsJsonMode((m) => !m)
            }}
          >
            {asJsonMode ? 'Editar com os campos' : 'Editar como JSON'}
          </button>
        ) : null}
      </div>
    </>
  )
}

/**
 * Manutenção do app (WEB-466, 26d e 26e): o interruptor da chave
 * `app.maintenance`, com a previsão de volta. Só o app lê a chave; o painel
 * do bar, o Houdini e o login seguem no ar.
 */
function MaintenanceCard({
  spell,
  onOpen
}: {
  spell: Spell | undefined
  onOpen: () => void
}) {
  const value = (spell?.valor ?? { on: false, backAt: null }) as Maintenance
  const forecast = maintenanceForecast(value.backAt, Date.now())
  return (
    <article
      className={`hd-card hd-maint${value.on ? ' is-live' : ''}`}
      aria-labelledby="manutencao-h"
    >
      <div className="hd-maint-text">
        <h2 id="manutencao-h" className="hd-spell-name">
          Manutenção do app{' '}
          <span
            className="hd-spell-tag"
            data-tone={value.on ? 'live' : 'stone'}
          >
            {value.on ? 'em manutenção' : 'no ar'}
          </span>
        </h2>
        <p className="hd-spell-phrase">
          {value.on
            ? forecast
              ? `Previsão de volta ${forecast.time}, faltam cerca de ${forecast.left}.`
              : 'Sem previsão de volta: o app não mostra contagem.'
            : 'Ligada, quem abre o app vê "Voltamos já já." com a previsão. Painel do bar, Houdini e login seguem no ar.'}
        </p>
      </div>
      <button
        type="button"
        className={`hd-btn${value.on ? ' hd-btn-ink' : ''} hd-maint-btn`}
        disabled={!spell}
        onClick={onOpen}
      >
        {value.on ? 'Tirar da manutenção…' : 'Pôr em manutenção…'}
      </button>
    </article>
  )
}

function MaintenancePanel({
  spell,
  mutations,
  onClose
}: {
  spell: Spell
  mutations: Mutations
  onClose: () => void
}) {
  const value = spell.valor as Maintenance
  const [previsao, setPrevisao] = useState(1)
  const minutes = PREVISOES[previsao]?.minutes ?? null
  const backAt = () =>
    minutes === null
      ? null
      : new Date(Date.now() + minutes * 60_000).toISOString()
  const clock = backAtClock(minutes)
  const put = (next: Maintenance) =>
    mutations.set.mutate({
      key: 'app.maintenance',
      value: next,
      expiresInMinutes: null
    })

  return (
    <>
      <code className="hd-spell-key">app.maintenance</code>
      <h2 className="hd-spell-panel-h">
        {value.on ? 'Tirar o app da manutenção?' : 'Pôr o app em manutenção?'}
      </h2>
      <p className="hd-spell-panel-p">
        {value.on
          ? 'Quem está com o app aberto volta ao normal em até 2 minutos.'
          : 'Em até 2 minutos, quem abrir o app vê "Voltamos já já." no lugar das telas, com o código do jogo de hoje. Painel do bar, Houdini e login seguem no ar.'}
      </p>
      <PrazoPicker
        label={value.on ? 'Ou mudar a previsão de volta' : 'Previsão de volta'}
        value={previsao}
        onChange={setPrevisao}
        options={PREVISOES}
      />
      <p className="hd-spell-note">
        {clock
          ? `O app mostra a volta às ${clock}. A manutenção não desliga sozinha.`
          : 'Sem previsão, o app não mostra contagem.'}
      </p>
      <div className="hd-spell-actions">
        {value.on ? (
          <>
            <button
              type="button"
              className="hd-btn hd-btn-ink is-lg"
              disabled={mutations.busy}
              onClick={() => put({ on: false, backAt: null })}
            >
              {mutations.busy ? 'Gravando…' : 'Tirar da manutenção'}
            </button>
            <button
              type="button"
              className="hd-btn is-lg"
              disabled={mutations.busy}
              onClick={() => put({ on: true, backAt: backAt() })}
            >
              Mudar a previsão
            </button>
          </>
        ) : (
          <button
            type="button"
            className="hd-btn hd-btn-danger is-lg"
            disabled={mutations.busy}
            onClick={() => put({ on: true, backAt: backAt() })}
          >
            {mutations.busy ? 'Gravando…' : 'Pôr em manutenção'}
          </button>
        )}
        <button type="button" className="hd-btn is-lg" onClick={onClose}>
          Cancelar
        </button>
      </div>
      <LastChange spell={spell} />
    </>
  )
}
