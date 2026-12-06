import { fillScript } from '@findsports_oficial/api/lib/crm/text'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useRouteContext } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState
} from 'react'
import { toast } from 'sonner'

import { Confirm } from '@/components/houdini/confirm'
import { leadName } from '@/components/houdini/crm'
import { Icon } from '@/components/houdini/icons'
import { RemovableList } from '@/components/houdini/removable-list'
import { PageHead } from '@/components/houdini/shell'
import {
  dueFromParts,
  dueLabel,
  dueParts,
  GROUP_LABEL,
  groupTasks,
  mailtoLink,
  type TaskGroup,
  taskGroup,
  telLink,
  waLink
} from '@/components/houdini/tasks'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/tarefas')({
  head: () => ({ meta: [{ title: 'Tarefas · Houdini' }] }),
  // Só no navegador, como Anúncios: o SSR não resolve o `/api/trpc` relativo.
  loader: ({ context }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchQuery(
      context.trpc.houdiniCrmTasks.list.queryOptions({})
    )
    void context.queryClient.prefetchQuery(
      context.trpc.houdiniCrm.config.get.queryOptions()
    )
  },
  component: TarefasPage
})

type Outputs = inferRouterOutputs<AppRouter>
type Task = Outputs['houdiniCrmTasks']['list'][number]
type Config = Outputs['houdiniCrm']['config']['get']
type Lead = Pick<Task['lead'], 'id' | 'companyName' | 'contactName'>
type Priority = Task['priority']

const PRIORITIES: ReadonlyArray<{ id: Priority; label: string }> = [
  { id: 'low', label: 'Baixa' },
  { id: 'medium', label: 'Média' },
  { id: 'high', label: 'Alta' }
]

const VARIABLES: ReadonlyArray<[string, string]> = [
  ['[NOME]', 'o contato do cliente'],
  ['[EMPRESA]', 'a empresa do cliente'],
  ['[SEU NOME]', 'quem está no Houdini'],
  ['[SUA EMPRESA]', 'Onside']
]

function useTaskMutations() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries(trpc.houdiniCrmTasks.list.pathFilter())
  const onError = (fallback: string) => (error: unknown) =>
    toast.error(getUserFacingMessage(error, fallback))
  const reopen = useMutation(
    trpc.houdiniCrmTasks.reopen.mutationOptions({
      onSettled: refresh,
      onError: onError('Não deu para reabrir.')
    })
  )
  const complete = useMutation(
    trpc.houdiniCrmTasks.complete.mutationOptions({
      onSettled: refresh,
      onSuccess: (_, { id }) =>
        toast.success('Tarefa concluída.', {
          action: { label: 'Desfazer', onClick: () => reopen.mutate({ id }) }
        }),
      onError: onError('Não deu para concluir.')
    })
  )
  return { complete, reopen, refresh }
}

function TarefasPage() {
  const trpc = useTRPC()
  const [tab, setTab] = useState<'tasks' | 'scripts'>('tasks')
  const [type, setType] = useState<string | null>(null)
  const [lead, setLead] = useState<Lead | null>(null)
  const [dialog, setDialog] = useState<
    | { kind: 'new' }
    | { kind: 'edit'; task: Task }
    | { kind: 'script'; task: Task }
    | null
  >(null)

  const config = useQuery({
    ...trpc.houdiniCrm.config.get.queryOptions(),
    meta: { errorToast: false }
  })
  const tasks = useQuery({
    ...trpc.houdiniCrmTasks.list.queryOptions({
      type: type ?? undefined,
      leadId: lead?.id
    }),
    meta: { errorToast: false }
  })
  const types = config.data?.values['crm.task_types'] ?? []

  return (
    <div className="hd-page hd-tk">
      <PageHead
        title="Tarefas"
        summary="O que o time tem a fazer com cada cliente, com o script de cada tipo."
        actions={
          <button
            type="button"
            className="hd-btn hd-btn-ink"
            onClick={() => setDialog({ kind: 'new' })}
          >
            Nova tarefa
          </button>
        }
      />

      <div className="hd-tabs" role="tablist" aria-label="Tarefas e scripts">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tasks'}
          onClick={() => setTab('tasks')}
        >
          Tarefas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scripts'}
          onClick={() => setTab('scripts')}
        >
          Scripts
        </button>
      </div>

      {tab === 'scripts' ? (
        <ScriptsManager config={config} />
      ) : (
        <>
          <div className="hd-tk-filters">
            <fieldset className="hd-chips" aria-label="Tipo">
              <button
                type="button"
                aria-pressed={type === null}
                onClick={() => setType(null)}
              >
                Todos os tipos
              </button>
              {types.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={type === t}
                  onClick={() => setType(type === t ? null : t)}
                >
                  {t}
                </button>
              ))}
            </fieldset>
            <LeadPicker
              label="Cliente"
              placeholder="Filtrar por cliente"
              value={lead}
              onChange={setLead}
              compact
            />
          </div>

          {tasks.isError ? (
            <div className="hd-card" role="alert">
              <p className="hd-small" style={{ margin: 0 }}>
                {getUserFacingMessage(
                  tasks.error,
                  'Não foi possível ler as tarefas.'
                )}
              </p>
              <div>
                <button
                  type="button"
                  className="hd-btn is-sm"
                  onClick={() => void tasks.refetch()}
                >
                  Tentar de novo
                </button>
              </div>
            </div>
          ) : !tasks.data ? (
            <>
              <div className="hd-skeleton" style={{ height: 120 }} />
              <div className="hd-skeleton" style={{ height: 220 }} />
            </>
          ) : (
            <TaskGroups
              tasks={tasks.data}
              config={config.data}
              filtered={Boolean(type || lead)}
              onEdit={(task) => setDialog({ kind: 'edit', task })}
              onScript={(task) => setDialog({ kind: 'script', task })}
            />
          )}
        </>
      )}

      {dialog?.kind === 'new' || dialog?.kind === 'edit' ? (
        <Dialog
          label={dialog.kind === 'new' ? 'Nova tarefa' : 'Editar tarefa'}
          onClose={() => setDialog(null)}
        >
          <TaskForm
            task={dialog.kind === 'edit' ? dialog.task : null}
            config={config.data}
            onDone={() => setDialog(null)}
          />
        </Dialog>
      ) : null}
      {dialog?.kind === 'script' ? (
        <Dialog label="Script" onClose={() => setDialog(null)}>
          <ScriptView task={dialog.task} config={config.data} />
        </Dialog>
      ) : null}
    </div>
  )
}

function TaskGroups({
  tasks,
  config,
  filtered,
  onEdit,
  onScript
}: {
  tasks: Task[]
  config: Config | undefined
  filtered: boolean
  onEdit: (task: Task) => void
  onScript: (task: Task) => void
}) {
  const groups = groupTasks(tasks)
  const open = groups.filter((g) => g.group !== 'done')
  const done = groups.find((g) => g.group === 'done')
  return (
    <>
      {open.length === 0 ? (
        <p className="hd-empty">
          {filtered
            ? 'Nenhuma tarefa aberta com esses filtros.'
            : 'Nada a fazer por enquanto.'}
        </p>
      ) : null}
      {open.map(({ group, tasks: list }) => (
        <section key={group} aria-labelledby={`tk-${group}`}>
          <div className="hd-section-hd">
            <h2 id={`tk-${group}`} data-tone={group}>
              {GROUP_LABEL[group]}
            </h2>
            <span className="meta">{list.length}</span>
          </div>
          <ul className="hd-list">
            {list.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                group={group}
                config={config}
                onEdit={onEdit}
                onScript={onScript}
              />
            ))}
          </ul>
        </section>
      ))}
      {done ? (
        <details className="hd-tk-done">
          <summary className="hd-section-hd">
            <h2>{GROUP_LABEL.done}</h2>
            <span className="meta">{done.tasks.length}</span>
          </summary>
          <ul className="hd-list">
            {done.tasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                group="done"
                config={config}
                onEdit={onEdit}
                onScript={onScript}
              />
            ))}
          </ul>
        </details>
      ) : null}
    </>
  )
}

function TaskRow({
  task,
  group,
  config,
  onEdit,
  onScript
}: {
  task: Task
  group: TaskGroup
  config: Config | undefined
  onEdit: (task: Task) => void
  onScript: (task: Task) => void
}) {
  const { complete, reopen } = useTaskMutations()
  const done = Boolean(task.doneAt)
  const busy = complete.isPending || reopen.isPending
  const script = useFilledScript(task, config)
  const tel = telLink(task.lead.phone)
  const wa = waLink(task.lead.phone, script)
  const mail = mailtoLink(task.lead.email, task.title, script ?? '')
  return (
    <li className="hd-tk-row" data-done={done || undefined}>
      <button
        type="button"
        className="hd-tk-check"
        aria-pressed={done}
        aria-label={done ? `Reabrir ${task.title}` : `Concluir ${task.title}`}
        disabled={busy}
        onClick={() =>
          done
            ? reopen.mutate({ id: task.id })
            : complete.mutate({ id: task.id })
        }
      >
        <Icon name="check" size={16} strokeWidth={2.5} />
      </button>
      <div className="hd-tk-main">
        <button
          type="button"
          className="hd-tk-title"
          onClick={() => onEdit(task)}
        >
          {task.title}
        </button>
        <span className="hd-tk-sub">
          <a href={`/houdini/clientes?lead=${task.lead.id}`}>
            {task.lead.companyName}
          </a>
          {task.lead.contactName ? (
            <span> · {task.lead.contactName}</span>
          ) : null}
          {task.type ? (
            <span>
              {' · '}
              <span className="hd-tk-kind">{task.type}</span>
            </span>
          ) : null}
        </span>
      </div>
      <div className="hd-tk-meta">
        {task.priority !== 'medium' ? (
          <span
            className="hd-pill"
            data-tone={task.priority === 'high' ? 'ink' : undefined}
          >
            {task.priority === 'high' ? 'Alta' : 'Baixa'}
          </span>
        ) : null}
        {task.dueAt ? (
          <span
            className="hd-mono hd-tk-due"
            data-overdue={(!done && taskGroup(task) === 'overdue') || undefined}
          >
            {dueLabel(task.dueAt, task.dueAllDay)}
          </span>
        ) : null}
      </div>
      {group === 'done' ? null : (
        <div className="hd-tk-actions">
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => onScript(task)}
          >
            Script
          </button>
          {tel ? (
            <a className="hd-btn is-sm" href={tel}>
              Ligar
            </a>
          ) : null}
          {wa ? (
            <a
              className="hd-btn is-sm"
              href={wa}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
          ) : null}
          {mail ? (
            <a className="hd-btn is-sm" href={mail}>
              E-mail
            </a>
          ) : null}
        </div>
      )}
    </li>
  )
}

/** O script do tipo, preenchido pelo cliente e por quem está no Houdini. */
function useFilledScript(task: Task, config: Config | undefined) {
  const { admin } = useRouteContext({ from: '/houdini/_app' })
  const raw = task.type ? config?.values['crm.scripts'][task.type] : undefined
  return raw
    ? fillScript(raw, {
        name: task.lead.contactName,
        company: task.lead.companyName,
        myName: admin.name
      })
    : null
}

function ScriptView({
  task,
  config
}: {
  task: Task
  config: Config | undefined
}) {
  const text = useFilledScript(task, config)
  const mail = mailtoLink(task.lead.email, task.title, text ?? '')
  return (
    <>
      <div>
        <h2 className="hd-tk-dialog-title">{task.type ?? 'Sem tipo'}</h2>
        <p className="hd-small" style={{ margin: '4px 0 0' }}>
          {leadName(task.lead)}
        </p>
      </div>
      {text ? (
        <pre className="hd-tk-script">{text}</pre>
      ) : (
        <p className="hd-empty">
          {task.type
            ? 'Este tipo ainda não tem script. Escreva um na aba Scripts.'
            : 'A tarefa não tem tipo, então não tem script.'}
        </p>
      )}
      <div className="hd-actions">
        {text ? (
          <button
            type="button"
            className="hd-btn hd-btn-ink"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(text)
                .then(() => toast.success('Script copiado.'))
            }}
          >
            Copiar
          </button>
        ) : null}
        {mail ? (
          <a className="hd-btn" href={mail}>
            Abrir no e-mail
          </a>
        ) : (
          <span className="hd-small">O cliente não tem e-mail.</span>
        )}
      </div>
    </>
  )
}

function TaskForm({
  task,
  config,
  onDone
}: {
  task: Task | null
  config: Config | undefined
  onDone: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { refresh } = useTaskMutations()
  const initialDue = dueParts(task?.dueAt ?? null, task?.dueAllDay)
  const [title, setTitle] = useState(task?.title ?? '')
  const [lead, setLead] = useState<Lead | null>(task?.lead ?? null)
  // Nula até escolher: o padrão sai do primeiro tipo da config, que pode
  // chegar depois de o formulário abrir.
  const [pickedType, setType] = useState<string | null>(task?.type ?? null)
  const type = pickedType ?? config?.values['crm.task_types'][0] ?? ''
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'medium')
  const [day, setDay] = useState(initialDue.day)
  const [time, setTime] = useState(initialDue.time)
  // Tarefa nova nasce só data: a hora é o caso de quem combinou um horário.
  const [allDay, setAllDay] = useState(task ? task.dueAllDay : true)
  const [description, setDescription] = useState(task?.description ?? '')
  const [customizing, setCustomizing] = useState(false)
  const [newType, setNewType] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const done = () => {
    void refresh()
    onDone()
  }
  const onError = (fallback: string) => (error: unknown) =>
    toast.error(getUserFacingMessage(error, fallback))
  const create = useMutation(
    trpc.houdiniCrmTasks.create.mutationOptions({
      onSuccess: () => {
        toast.success('Tarefa criada.')
        done()
      },
      onError: onError('Não deu para criar a tarefa.')
    })
  )
  const update = useMutation(
    trpc.houdiniCrmTasks.update.mutationOptions({
      onSuccess: () => {
        toast.success('Tarefa salva.')
        done()
      },
      onError: onError('Não deu para salvar a tarefa.')
    })
  )
  const remove = useMutation(
    trpc.houdiniCrmTasks.delete.mutationOptions({
      onSuccess: () => {
        toast.success('Tarefa apagada.')
        done()
      },
      onError: onError('Não deu para apagar a tarefa.')
    })
  )
  const addType = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: (_, { value }) => {
        void queryClient.invalidateQueries(
          trpc.houdiniCrm.config.get.pathFilter()
        )
        setType((value as string[]).at(-1) ?? '')
        setNewType('')
        setCustomizing(false)
      },
      onError: onError('Não deu para acrescentar o tipo.')
    })
  )
  const removeType = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: () => {
        toast.success('Tipo removido.')
        void queryClient.invalidateQueries(
          trpc.houdiniCrm.config.get.pathFilter()
        )
      },
      onError: onError('Não deu para remover o tipo.')
    })
  )
  const types = config?.values['crm.task_types'] ?? []
  // O tipo de uma tarefa antiga pode ter saído da lista: continua escolhível.
  const typeOptions = type && !types.includes(type) ? [...types, type] : types
  const busy = create.isPending || update.isPending || remove.isPending

  return (
    <form
      method="post"
      className="hd-tk-form"
      aria-label={task ? 'Editar tarefa' : 'Nova tarefa'}
      onSubmit={(event) => {
        event.preventDefault()
        if (!lead) {
          toast.error('Escolha o cliente.')
          return
        }
        const fields = {
          title,
          leadId: lead.id,
          type: type || null,
          priority,
          dueAt: dueFromParts(day, allDay ? '' : time),
          dueAllDay: allDay && Boolean(day),
          description
        }
        if (task) update.mutate({ id: task.id, ...fields })
        else create.mutate(fields)
      }}
    >
      <h2 className="hd-tk-dialog-title">
        {task ? 'Editar tarefa' : 'Nova tarefa'}
      </h2>
      <label className="hd-label">
        Título
        <input
          className="hd-input"
          required
          maxLength={200}
          autoComplete="off"
          disabled={busy}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <LeadPicker
        label="Cliente"
        placeholder="Buscar por empresa, contato ou telefone"
        value={lead}
        onChange={setLead}
      />
      <div className="hd-label">
        <span id="tk-type">Tipo</span>
        <div className="hd-tk-type">
          <select
            className="hd-select"
            aria-labelledby="tk-type"
            disabled={busy}
            value={type}
            onChange={(event) => setType(event.target.value)}
          >
            <option value="">Sem tipo</option>
            {typeOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="hd-btn"
            aria-expanded={customizing}
            onClick={() => setCustomizing(!customizing)}
          >
            Personalizar
          </button>
        </div>
        {customizing ? (
          <RemovableList
            label="Tipos de tarefa"
            items={types}
            confirmText={(t) =>
              `Remover o tipo “${t}”? O script dele sai junto; as tarefas que já têm esse tipo continuam com ele.`
            }
            busy={removeType.isPending}
            onRemove={(t) =>
              removeType.mutate({
                key: 'crm.task_types',
                value: types.filter((x) => x !== t)
              })
            }
          />
        ) : null}
        {customizing ? (
          <div className="hd-tk-type">
            <input
              className="hd-input"
              aria-label="Tipo novo"
              placeholder="Visita, Proposta…"
              maxLength={40}
              autoComplete="off"
              value={newType}
              onChange={(event) => setNewType(event.target.value)}
            />
            <button
              type="button"
              className="hd-btn"
              disabled={!newType.trim() || addType.isPending}
              onClick={() => {
                const name = newType.trim()
                if (types.includes(name)) {
                  setType(name)
                  setCustomizing(false)
                  return
                }
                addType.mutate({
                  key: 'crm.task_types',
                  value: [...types, name]
                })
              }}
            >
              {addType.isPending ? 'Acrescentando…' : 'Acrescentar'}
            </button>
          </div>
        ) : null}
      </div>
      <div className="hd-label">
        <span id="tk-priority">Prioridade</span>
        <fieldset className="hd-seg" aria-labelledby="tk-priority">
          {PRIORITIES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={priority === p.id}
              disabled={busy}
              onClick={() => setPriority(p.id)}
            >
              {p.label}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="hd-tk-due-fields">
        <label className="hd-label">
          Vencimento
          <input
            type="date"
            className="hd-input"
            disabled={busy}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </label>
        {allDay ? null : (
          <label className="hd-label">
            Hora
            <input
              type="time"
              className="hd-input"
              required={Boolean(day)}
              disabled={busy || !day}
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        )}
      </div>
      <span className="hd-ia-switch">
        <button
          type="button"
          role="switch"
          className="hd-switch"
          aria-checked={allDay}
          aria-label="Sem horário"
          disabled={busy}
          onClick={() => setAllDay(!allDay)}
        />
        Sem horário
      </span>
      <label className="hd-label">
        Descrição
        <textarea
          className="hd-input hd-textarea"
          maxLength={5000}
          disabled={busy}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      {confirmDelete && task ? (
        <Confirm
          text={`Apagar “${task.title}”? Não tem volta.`}
          confirmLabel="Apagar tarefa"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate({ id: task.id })}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
      <div className="hd-tk-form-foot">
        {task ? (
          <button
            type="button"
            className="hd-btn hd-btn-danger"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            Apagar
          </button>
        ) : (
          <span className="hd-small">Fica no Grimório com o seu nome.</span>
        )}
        <button type="submit" className="hd-btn hd-btn-ink" disabled={busy}>
          {create.isPending || update.isPending
            ? 'Salvando…'
            : task
              ? 'Salvar'
              : 'Criar tarefa'}
        </button>
      </div>
    </form>
  )
}

/** Busca entre os leads; escolhido, vira uma pílula com "Trocar". */
function LeadPicker({
  label,
  placeholder,
  value,
  onChange,
  compact = false
}: {
  label: string
  placeholder: string
  value: Lead | null
  onChange: (lead: Lead | null) => void
  compact?: boolean
}) {
  const trpc = useTRPC()
  const [q, setQ] = useState('')
  const query = useDeferredValue(q.trim())
  const results = useQuery({
    ...trpc.houdiniCrm.list.queryOptions({ q: query, limit: 8 }),
    enabled: !value && query.length > 0,
    meta: { errorToast: false }
  })

  if (value) {
    return (
      <div className={compact ? 'hd-tk-picked is-compact' : 'hd-label'}>
        {compact ? null : <span>{label}</span>}
        <div className="hd-tk-picked-row">
          <span
            className="hd-tk-picked-name"
            title={compact ? leadName(value) : undefined}
            data-polish-inteiro
          >
            <b>{value.companyName}</b>
            {value.contactName ? ` · ${value.contactName}` : ''}
          </span>
          <button
            type="button"
            className="hd-btn is-sm"
            aria-label={
              compact ? `Tirar o filtro de ${value.companyName}` : undefined
            }
            onClick={() => {
              setQ('')
              onChange(null)
            }}
          >
            {compact ? 'Limpar' : 'Trocar'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={compact ? 'hd-tk-picker is-compact' : 'hd-label hd-tk-picker'}
    >
      <label className={compact ? 'hd-search' : 'hd-label'}>
        {compact ? (
          <>
            <Icon name="search" size={16} />
            <span className="hd-sr">{label}</span>
          </>
        ) : (
          label
        )}
        <input
          className="hd-input"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          placeholder={placeholder}
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
      </label>
      {query ? (
        <ul className="hd-list hd-tk-results" aria-label="Clientes encontrados">
          {results.isError ? (
            <li className="hd-tk-result is-note">Não deu para buscar.</li>
          ) : !results.data ? (
            <li className="hd-tk-result is-note">Buscando…</li>
          ) : results.data.leads.length === 0 ? (
            <li className="hd-tk-result is-note">Nenhum cliente com “{q}”.</li>
          ) : (
            results.data.leads.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className="hd-tk-result"
                  onClick={() => onChange(l)}
                >
                  <b>{l.companyName}</b>
                  <span>{l.contactName ?? 'Sem contato'}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}

function ScriptsManager({
  config
}: {
  config: {
    data?: Config
    isError: boolean
    error: unknown
    refetch: () => unknown
  }
}) {
  const types = config.data?.values['crm.task_types'] ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const current = picked && types.includes(picked) ? picked : types[0]

  if (config.isError) {
    return (
      <div className="hd-card" role="alert">
        <p className="hd-small" style={{ margin: 0 }}>
          {getUserFacingMessage(
            config.error,
            'Não foi possível ler os scripts.'
          )}
        </p>
        <div>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void config.refetch()}
          >
            Tentar de novo
          </button>
        </div>
      </div>
    )
  }
  if (!config.data || !current) {
    return <div className="hd-skeleton" style={{ height: 320 }} />
  }
  return (
    <div className="hd-tk-scripts">
      <fieldset className="hd-chips" aria-label="Tipo do script">
        {types.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={t === current}
            onClick={() => setPicked(t)}
          >
            {t}
          </button>
        ))}
      </fieldset>
      <ScriptEditor
        key={`${current}:${config.data.values['crm.scripts'][current] ?? ''}`}
        type={current}
        config={config.data}
      />
      <section className="hd-card" aria-labelledby="tk-vars">
        <h2 id="tk-vars" className="hd-h2">
          Variáveis
        </h2>
        <dl className="hd-tk-vars">
          {VARIABLES.map(([tag, meaning]) => (
            <div key={tag}>
              <dt className="hd-mono">{tag}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}

function ScriptEditor({ type, config }: { type: string; config: Config }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const scripts = config.values['crm.scripts']
  const saved = scripts[type] ?? ''
  const fallback = (config.defaults['crm.scripts'] as Record<string, string>)[
    type
  ]
  const [text, setText] = useState(saved)
  const save = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: () => {
        toast.success('Script salvo.')
        void queryClient.invalidateQueries(
          trpc.houdiniCrm.config.get.pathFilter()
        )
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não deu para salvar.'))
    })
  )
  const write = (value: string) => {
    const next = { ...scripts }
    if (value.trim()) next[type] = value
    else delete next[type]
    save.mutate({ key: 'crm.scripts', value: next })
  }
  return (
    <form
      method="post"
      className="hd-card hd-tk-editor"
      aria-label={`Script de ${type}`}
      onSubmit={(event) => {
        event.preventDefault()
        write(text)
      }}
    >
      <label className="hd-label">
        Script de {type}
        <textarea
          className="hd-input hd-textarea hd-tk-script-input"
          maxLength={5000}
          disabled={save.isPending}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="hd-tk-form-foot">
        {fallback !== undefined && saved !== fallback ? (
          <button
            type="button"
            className="hd-btn"
            disabled={save.isPending}
            onClick={() => write(fallback)}
          >
            Restaurar padrão
          </button>
        ) : (
          <span className="hd-small">
            {fallback === undefined
              ? 'Tipo criado pelo time, sem padrão.'
              : 'É o texto padrão.'}
          </span>
        )}
        <button
          type="submit"
          className="hd-btn hd-btn-ink"
          disabled={save.isPending || text === saved}
        >
          {save.isPending ? 'Salvando…' : 'Salvar script'}
        </button>
      </div>
    </form>
  )
}

/** Folha no celular, janela no centro no desktop, como em Anúncios. */
function Dialog({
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
