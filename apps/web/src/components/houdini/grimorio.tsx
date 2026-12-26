import {
  APP_CONFIG_DEFINITIONS,
  isAppConfigKey
} from '@findsports_oficial/api/lib/app-config/registry'
import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import type { MouseEvent } from 'react'

import { formatDateTime, formatTime, initials, when } from './format'
import { spellFields, spellInfo, spellName } from './spells'

export type GrimorioEntry =
  inferRouterOutputs<AppRouter>['grimorio']['list']['entries'][number]

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function planName(plan: unknown) {
  return typeof plan === 'string' && plan in PLAN_NAMES
    ? PLAN_NAMES[plan as keyof typeof PLAN_NAMES]
    : '?'
}

function duration(seconds: unknown) {
  if (typeof seconds !== 'number') return null
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`
}

function minutesLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  const hours = minutes / 60
  return Number.isInteger(hours) ? `${hours} h` : `${minutes} min`
}

const JOB_LABELS: Record<string, string> = {
  bar_plans: 'a reconciliação dos planos',
  analytics_retention: 'a limpeza dos analytics',
  ai_stale_runs: 'o encerramento das execuções presas da IA',
  bar_notices: 'os avisos da semana dos bares',
  area_alerts: 'os avisos de jogo por perto',
  weekly_games: 'os jogos da semana',
  media_cleanup: 'a limpeza das fotos sem confirmar'
}

/** Rótulo das colunas que aparecem no antes e depois. */
const FIELD_LABELS: Record<string, string> = {
  startsAt: 'Início',
  endsAt: 'Fim',
  championship: 'Campeonato',
  // As duas colunas saíram com a reserva de mesa (WEB-401); ficam aqui para
  // os registros antigos do Grimório continuarem legíveis.
  acceptsReservations: 'Reservas',
  reservationCap: 'Limite',
  role: 'Papel',
  plan: 'Plano',
  isActive: 'No ar',
  currentPeriodEnd: 'Fim do período',
  mode: 'Modo',
  participantFreeText: 'Texto livre',
  teams: 'Times',
  spend: 'Gasto',
  impressions: 'Impressões',
  clicks: 'Cliques',
  companyName: 'Empresa',
  contactName: 'Contato',
  email: 'E-mail',
  phone: 'Telefone',
  notes: 'Observações',
  neighborhood: 'Bairro',
  city: 'Cidade',
  status: 'Etapa',
  barId: 'Bar',
  title: 'Título',
  type: 'Tipo',
  priority: 'Prioridade',
  dueAt: 'Vencimento',
  description: 'Descrição',
  leadId: 'Cliente'
}

/** Etapas do funil do Comercial (`crm_lead_status`). */
const CRM_STAGES: Record<string, string> = {
  lead: 'Lead',
  cold_call: 'Cold Call',
  negotiation: 'Em negociação',
  follow_up: 'Follow-up',
  closed: 'Fechado',
  lost: 'Perdido'
}

const CRM_INTERACTIONS: Record<string, string> = {
  note: 'uma nota em',
  call: 'uma ligação com',
  email: 'um e-mail para',
  meeting: 'uma reunião com'
}

const CRM_CONFIG_NAMES: Record<string, string> = {
  'crm.task_types': 'os tipos de tarefa do Comercial',
  'crm.scripts': 'os scripts do Comercial',
  'crm.event_categories': 'as categorias da agenda do Comercial',
  'crm.goals': 'as metas do Comercial'
}

/** "8,5%", ou "0%" quando o imposto não estava gravado. */
const percent = (value: unknown) =>
  `${(typeof value === 'number' ? value : 0).toLocaleString('pt-BR')}%`

const PRIORITY_NAMES: Record<string, string> = {
  low: 'baixa',
  medium: 'média',
  high: 'alta'
}

const stage = (s: unknown) => CRM_STAGES[String(s)] ?? '?'

const ROLE_NAMES: Record<string, string> = {
  fan: 'torcedor',
  pub: 'dono de bar',
  admin: 'admin'
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** Um valor do antes e depois em texto de gente. */
function cell(key: string, value: unknown): string {
  if (value === null || value === undefined) {
    return key === 'reservationCap' ? 'do bar' : '—'
  }
  if (key === 'role' && typeof value === 'string')
    return ROLE_NAMES[value] ?? value
  if (key === 'plan') return planName(value)
  if (key === 'mode') return value === 'act' ? 'agir' : 'só olhar'
  if (key === 'status' && typeof value === 'string' && value in CRM_STAGES)
    return CRM_STAGES[value] as string
  if (key === 'priority' && typeof value === 'string')
    return PRIORITY_NAMES[value] ?? value
  if (typeof value === 'boolean') return value ? 'sim' : 'não'
  if (typeof value === 'number') return value.toLocaleString('pt-BR')
  if (typeof value === 'string')
    return ISO.test(value) ? formatDateTime(value) : value
  if (Array.isArray(value)) return value.map(String).join(', ')
  return JSON.stringify(value)
}

/** Linha do Grimório de um feitiço: `{ value }` ou `{ padrao: true }`. */
function configValue(key: string, side: unknown) {
  const r = asRecord(side)
  if (r.padrao && isAppConfigKey(key)) return APP_CONFIG_DEFINITIONS[key].padrao
  return 'value' in r ? r.value : side
}

const AI_ARMS: Record<string, string> = {
  'chat:a': 'A · Gemini 2.5 Flash',
  'chat:b': 'B · GPT-6 Luna',
  'recommender:a': 'A · só o algoritmo',
  'recommender:c': 'C · Clef-flash'
}

function aiFeature(feature: unknown) {
  return feature === 'recommender' ? 'recomendador' : 'chat'
}

/** "IA desligada" ou "sempre A · Gemini 2.5 Flash". */
function aiRule(rule: Record<string, unknown>) {
  if (rule.rule === 'off') return 'IA desligada'
  const arm = `${String(rule.feature)}:${String(rule.variant)}`
  return `sempre ${AI_ARMS[arm] ?? String(rule.variant).toUpperCase()}`
}

/** "ligado", "desligado" ou a frase do feitiço para o valor. */
function spellValue(key: string, value: unknown) {
  if (typeof value === 'boolean') return value ? 'ligado' : 'desligado'
  const phrase = spellInfo(key).phrase(value)
  return phrase
    ? phrase.charAt(0).toLowerCase() + phrase.slice(1)
    : JSON.stringify(value)
}

export type Phrase = {
  /** O que vem antes do alvo, o alvo (link para a ficha) e o que vem depois. */
  pre: string
  target: string | null
  post: string
  detail: string | null
  /** Vermelho: só o que tira algo do ar ou some com conta. */
  danger?: boolean
  /** A frase inteira, para quem só quer o texto (Início). */
  text: string
}

function phrase(
  pre: string,
  target: string | null,
  post = '',
  detail: string | null = null,
  danger = false
): Phrase {
  const text = [pre, target, post]
    .filter(Boolean)
    .join(' ')
    .replace(/ ([:,])/g, '$1')
  return { pre, target, post, detail, danger, text }
}

/** Como cada truque aparece no Grimório: uma frase, com o alvo no meio. */
export function describe(entry: GrimorioEntry): Phrase {
  const label = entry.targetLabel
  const detail = asRecord(entry.detail)
  const before = asRecord(entry.before)
  const after = asRecord(entry.after)
  const reason =
    typeof detail.reason === 'string' ? `motivo: ${detail.reason}` : null
  switch (entry.kind) {
    case 'user.impersonate':
      return phrase('entrou na pele de', label)
    case 'user.stop_impersonating': {
      const lasted = duration(detail.seconds)
      return phrase(
        'tirou a pele de',
        label,
        '',
        lasted ? `durou ${lasted}` : null
      )
    }
    case 'user.impersonation_mode':
      return phrase(
        after.mode === 'act'
          ? 'passou a agir na pele de'
          : 'voltou a só olhar na pele de',
        label
      )
    case 'user.ban':
      return phrase('sumiu com', label, '', reason ?? 'sem motivo', true)
    case 'user.unban':
      return phrase('trouxe', label, 'de volta')
    case 'user.set_role':
      return phrase(
        'trocou o papel de',
        label,
        '',
        `${cell('role', before.role)} → ${cell('role', after.role)}`
      )
    case 'user.resend_verification':
      return phrase('pediu o reenvio da verificação de e-mail para', label)
    case 'user.send_password_reset':
      return phrase('pediu o link de troca de senha para', label)
    case 'user.change_email':
      return phrase(
        'trocou o e-mail de',
        label,
        '',
        `${typeof before.email === 'string' ? before.email : '?'} → ${label}${
          detail.requireConfirmation ? ' · pediu confirmação' : ''
        }`
      )
    case 'config.set': {
      const name = spellName(label)
      const from = configValue(label, entry.before)
      const to = configValue(label, entry.after)
      const minutes =
        typeof detail.expiresInMinutes === 'number'
          ? detail.expiresInMinutes
          : null
      const back = minutes
        ? ` · volta às ${formatTime(new Date(new Date(entry.createdAt).getTime() + minutes * 60_000))}`
        : ''
      const por = minutes ? `por ${minutesLabel(minutes)}` : ''
      if (label === 'app.maintenance') {
        const on = asRecord(to).on === true
        return on
          ? phrase(
              'pôs o app em manutenção',
              null,
              '',
              typeof asRecord(to).backAt === 'string'
                ? `previsão de volta ${formatTime(String(asRecord(to).backAt))}`
                : 'sem previsão',
              true
            )
          : phrase('tirou o app da manutenção', null)
      }
      if (typeof to === 'boolean') {
        return phrase(
          to ? 'ligou' : 'desligou',
          name,
          por,
          `${spellValue(label, from)} → ${spellValue(label, to)}${back}`
        )
      }
      return phrase('mudou', name, por, `${spellValue(label, to)}${back}`)
    }
    case 'ai.override': {
      if (!entry.after)
        return phrase(
          'removeu a exceção da IA de',
          label,
          `no ${aiFeature(before.feature)}`,
          `era ${aiRule(before)}`
        )
      const off = after.rule === 'off'
      return phrase(
        off ? 'desligou a IA de' : 'fixou o modelo de',
        label,
        `no ${aiFeature(after.feature)}`,
        [
          aiRule(after),
          typeof after.expiresAt === 'string'
            ? `até ${formatDateTime(after.expiresAt)}`
            : 'sem prazo',
          reason
        ]
          .filter(Boolean)
          .join(' · '),
        off
      )
    }
    case 'config.expire':
      return phrase(
        'desfez',
        spellName(label),
        ': o prazo acabou',
        `${spellValue(label, configValue(label, entry.before))} → padrão`
      )
    case 'config.reset':
      return phrase(
        'voltou',
        spellName(label),
        'ao padrão',
        `${spellValue(label, configValue(label, entry.before))} → padrão`
      )
    case 'system.run_job':
      return phrase(
        `rodou ${JOB_LABELS[label] ?? label} na hora`,
        null,
        '',
        detail.ok ? null : 'falhou: o erro está em Bastidores'
      )
    case 'event.update':
      return phrase(
        'corrigiu o jogo',
        label,
        '',
        Object.keys(after)
          .map(
            (key) =>
              `${(FIELD_LABELS[key] ?? key).toLowerCase()} ${cell(key, before[key])} → ${cell(key, after[key])}`
          )
          .join(' · ')
      )
    case 'event.delete':
      return phrase(
        'apagou o jogo',
        label,
        '',
        cell('startsAt', before.startsAt)
      )
    case 'event.fix':
      return detail.warning === 'duplicate'
        ? phrase(
            'apagou o duplicado',
            label,
            '',
            cell('startsAt', before.startsAt)
          )
        : phrase(
            'ligou ao catálogo o jogo',
            label,
            '',
            `“${before.participantFreeText ?? '?'}” → ${(
              (after.teams as string[] | undefined) ?? []
            ).join(' × ')}`
          )
    case 'bar.sync_search':
      return phrase(
        'sincronizou a busca de',
        label,
        '',
        `${planName(before.plan)} → ${planName(after.plan)}`
      )
    case 'bar.extend_trial': {
      const end =
        typeof before.currentPeriodEnd === 'string' &&
        typeof after.currentPeriodEnd === 'string'
          ? `fim ${formatDateTime(before.currentPeriodEnd).slice(0, 5)} → ${formatDateTime(after.currentPeriodEnd).slice(0, 5)}`
          : null
      return phrase(
        'estendeu o teste de',
        label,
        '',
        [
          end,
          `${detail.days ?? '?'} dias`,
          !before.isActive && after.isActive ? 'religou o bar' : null
        ]
          .filter(Boolean)
          .join(' · ')
      )
    }
    case 'bar.start_trial':
      return phrase(
        'liberou o teste de',
        label,
        '',
        typeof after.currentPeriodEnd === 'string'
          ? `até ${formatDateTime(after.currentPeriodEnd)}`
          : null
      )
    case 'bar.take_off_air':
      return phrase('tirou', label, 'do ar', null, true)
    case 'bar.put_on_air':
      return phrase('religou', label)
    case 'bar.photo_approve':
      return phrase(
        'aprovou uma foto de',
        label,
        '',
        detail.cover ? 'virou a capa' : null
      )
    case 'bar.photo_reject':
      return phrase('recusou uma foto de', label, '', reason)
    case 'bar.description_approve':
      return phrase('aprovou a descrição de', label)
    case 'bar.description_reject':
      return phrase('recusou a descrição de', label, '', reason)
    case 'bar.rating_comment_approve':
      return phrase('aprovou um comentário sobre', label)
    case 'bar.rating_comment_reject':
      return phrase('recusou um comentário sobre', label, '', reason)
    case 'bar.export_contacts':
      return phrase(
        'baixou a planilha de contatos dos bares',
        null,
        '',
        `${detail.rows ?? '?'} bares`
      )
    case 'weekly_game.confirm_channels': {
      const channels = Array.isArray(after.channels) ? after.channels : []
      return phrase(
        'conferiu o canal de',
        label,
        '',
        `${channels.join(', ')} · jogos da semana`
      )
    }
    case 'ad.set_numbers':
      return phrase('anotou os números da campanha', label)
    case 'crm.lead_create':
      return phrase('cadastrou o lead', label)
    case 'crm.lead_update':
      if ('status' in after)
        return phrase(
          'moveu o lead',
          label,
          '',
          `${stage(before.status)} → ${stage(after.status)}`
        )
      if ('barId' in after)
        return phrase(
          after.barId ? 'ligou um bar ao lead' : 'desligou o bar do lead',
          label
        )
      return phrase('editou o lead', label)
    case 'crm.lead_delete':
      return phrase('apagou o lead', label)
    case 'crm.lead_import':
      return phrase(
        'importou',
        label,
        '',
        detail.source === 'accorise' ? 'do Accorise' : 'de uma planilha'
      )
    case 'crm.interaction_add':
      return phrase(
        `registrou ${CRM_INTERACTIONS[String(detail.kind)] ?? 'uma interação em'}`,
        label
      )
    case 'crm.task_create':
      return phrase('criou a tarefa', label)
    case 'crm.task_update':
      return phrase('editou a tarefa', label)
    case 'crm.task_complete':
      return phrase('concluiu a tarefa', label)
    case 'crm.task_reopen':
      return phrase('reabriu a tarefa', label)
    case 'crm.task_delete':
      return phrase('apagou a tarefa', label)
    case 'crm.event_create':
      return phrase('marcou o compromisso', label)
    case 'crm.event_update':
      return phrase('editou o compromisso', label)
    case 'crm.event_delete':
      return phrase('apagou o compromisso', label)
    case 'crm.call_session': {
      const calls = Number(detail.calls) || 0
      const minutes = Math.round((Number(detail.durationSeconds) || 0) / 60)
      return phrase(
        'salvou uma sessão de chamada',
        null,
        '',
        `${calls} ${calls === 1 ? 'ligação' : 'ligações'} · ${minutes} min`
      )
    }
    case 'crm.config_set':
      if (detail.rotated)
        return phrase('trocou o link da agenda do Comercial', null)
      if (label === 'crm.tax_rate')
        return phrase(
          'mudou o imposto do Comercial',
          null,
          '',
          `${percent(before.value)} → ${percent(after.value)}`
        )
      return phrase('mudou', CRM_CONFIG_NAMES[label] ?? label)
    default:
      return phrase(`${entry.kind} em`, label)
  }
}

/** Antes e Depois lado a lado: uma linha por campo que aparece em um dos dois. */
export function diffRows(
  entry: GrimorioEntry
): Array<{ label: string; before: string; after: string }> {
  if (entry.targetType === 'config') {
    const from = configValue(entry.targetId, entry.before)
    const to = configValue(entry.targetId, entry.after)
    if (from === undefined && to === undefined) return []
    const a = asRecord(from)
    const b = asRecord(to)
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    if (!keys.length) {
      return [
        {
          label: 'Valor',
          before: spellValue(entry.targetId, from),
          after: spellValue(entry.targetId, to)
        }
      ]
    }
    const labels = Object.fromEntries(
      (spellFields(entry.targetId) ?? []).map((f) => [f.key, f.label])
    )
    return keys.map((key) => ({
      label: labels[key] ?? key,
      before: cell(key, a[key]),
      after: cell(key, b[key])
    }))
  }
  const a = asRecord(entry.before)
  const b = asRecord(entry.after)
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => ({
    label: FIELD_LABELS[key] ?? key,
    before: cell(key, a[key]),
    after: cell(key, b[key])
  }))
}

/** O alvo da frase, com link para a ficha quando há uma. */
function Target({ entry, text }: { entry: GrimorioEntry; text: string }) {
  if (entry.targetType === 'user') {
    return (
      <Link
        to="/houdini/pessoas/$userId"
        params={{ userId: entry.targetId }}
        className="hd-grim-target"
      >
        {text}
      </Link>
    )
  }
  if (entry.targetType === 'bar' && entry.targetId !== 'todos') {
    return (
      <Link
        to="/houdini/bares/$barId"
        params={{ barId: entry.targetId }}
        className="hd-grim-target"
      >
        {text}
      </Link>
    )
  }
  if (entry.targetType === 'config') {
    return (
      <Link to="/houdini/feiticos" className="hd-grim-target">
        {text}
      </Link>
    )
  }
  return <>{text}</>
}

/** Quem fez: as iniciais, ou o traço quando foi o próprio Houdini. */
function Actor({ entry }: { entry: GrimorioEntry }) {
  const system = entry.actorId === 'system'
  return (
    <span
      className="hd-avatar is-sm hd-grim-avatar"
      role="img"
      aria-label={entry.actorName}
      title={entry.actorName}
    >
      {system ? '—' : initials(entry.actorName)}
    </span>
  )
}

/**
 * Uma linha do Grimório. Na página: hora, quem, a frase com o alvo levando à
 * ficha e, aberta, o Antes e Depois. Nas fichas (`compact`): só a frase e a
 * hora no fim.
 */
export function GrimorioRow({
  entry,
  compact = false,
  open = false,
  onToggle
}: {
  entry: GrimorioEntry
  compact?: boolean
  open?: boolean
  onToggle?: () => void
}) {
  const d = describe(entry)
  const iso = new Date(entry.createdAt).toISOString()

  if (compact) {
    return (
      <article
        className="hd-row hd-grim-row"
        style={{ alignItems: 'flex-start', gap: 12, padding: '10px 0' }}
      >
        <Actor entry={entry} />
        <div className="hd-grim-body">
          <span className="hd-grim-line">{d.text}</span>
          {d.detail ? (
            <span
              className="hd-grim-detail"
              data-danger={d.danger || undefined}
            >
              {d.detail}
            </span>
          ) : null}
        </div>
        <time
          className="hd-mono hd-grim-time"
          dateTime={iso}
          title={formatDateTime(entry.createdAt)}
        >
          {when(entry.createdAt).replace(/^hoje /, '')}
        </time>
      </article>
    )
  }

  const rows = open ? diffRows(entry) : []
  // O clique na linha abre; o do link só navega.
  const onClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest('a, button')) return
    onToggle?.()
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado abre pelo botão da hora
    <article
      className="hd-grim-item"
      data-open={open || undefined}
      onClick={onClick}
    >
      <button
        type="button"
        className="hd-grim-when"
        aria-expanded={open}
        aria-label={`${formatTime(entry.createdAt)}, ${open ? 'fechar' : 'ver antes e depois'}`}
        onClick={onToggle}
      >
        <time dateTime={iso}>{formatTime(entry.createdAt)}</time>
      </button>
      <Actor entry={entry} />
      <div className="hd-grim-body">
        <span className="hd-grim-line">
          <b>{entry.actorName}</b> {d.pre}
          {d.target ? (
            <>
              {' '}
              <Target entry={entry} text={d.target} />
            </>
          ) : null}
          {d.post ? `${/^[:,]/.test(d.post) ? '' : ' '}${d.post}` : ''}
        </span>
        {d.detail ? (
          <span className="hd-grim-detail" data-danger={d.danger || undefined}>
            {d.detail}
          </span>
        ) : null}
        <span className="hd-grim-meta">
          {formatTime(entry.createdAt)} · {entry.kind}
        </span>
        {open ? (
          <div className="hd-grim-open">
            {rows.length ? (
              <table className="hd-grim-diff">
                <caption className="hd-sr">Antes e depois</caption>
                <thead>
                  <tr>
                    <td />
                    <th scope="col">Antes</th>
                    <th scope="col">Depois</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      <td className="hd-mono">{row.before}</td>
                      <td className="hd-mono">{row.after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <p className="hd-grim-foot">
              {entry.kind} · {formatDateTime(entry.createdAt)}
            </p>
          </div>
        ) : null}
      </div>
    </article>
  )
}
