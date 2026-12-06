import { phoneDigits } from '@findsports_oficial/api/lib/crm/text'
import { brasiliaDay } from '@findsports_oficial/db/event-window'

import { formatDate } from './format'

/** As etapas do funil, na ordem das abas (`crm_lead_status`). */
export const CRM_STATUSES = [
  'lead',
  'cold_call',
  'negotiation',
  'follow_up',
  'closed',
  'lost'
] as const

export type CrmStatus = (typeof CRM_STATUSES)[number]

export const STATUS_LABEL: Record<CrmStatus, string> = {
  lead: 'Lead',
  cold_call: 'Cold Call',
  negotiation: 'Em negociação',
  follow_up: 'Follow-up',
  closed: 'Fechado',
  lost: 'Perdido'
}

/** O tom do selo (`.hd-pill`): fechado acende, perdido apaga. */
export const STATUS_TONE: Partial<Record<CrmStatus, string>> = {
  negotiation: 'sand',
  closed: 'acid',
  lost: 'draft'
}

export const INTERACTION_LABEL = {
  note: 'Nota',
  call: 'Ligação',
  email: 'E-mail',
  meeting: 'Reunião',
  stage: 'Etapa'
} as const

/** "hoje", "ontem", "há 3 dias" ou a data, pelo dia de Brasília. */
export function lastTouch(value: Date | string | null, now = new Date()) {
  if (!value) return 'nunca'
  const days = Math.round(
    (Date.parse(brasiliaDay(now)) - Date.parse(brasiliaDay(new Date(value)))) /
      86_400_000
  )
  if (days <= 0) return 'hoje'
  if (days === 1) return 'ontem'
  if (days < 30) return `há ${days} dias`
  return formatDate(value)
}

/** Conversa no WhatsApp pelo número do Brasil; sem número, nada. */
export function whatsappUrl(phone: string | null | undefined) {
  const digits = phoneDigits(phone)
  return digits && digits.length >= 10 ? `https://wa.me/55${digits}` : null
}

/** "Empresa · Contato", ou só a empresa quando o lead não tem contato. */
export const leadName = (lead: {
  companyName: string
  contactName: string | null
}) =>
  lead.contactName
    ? `${lead.companyName} · ${lead.contactName}`
    : lead.companyName
