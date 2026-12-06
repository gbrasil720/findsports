import {
  and,
  asc,
  db,
  eq,
  gt,
  gte,
  isNotNull,
  lt
} from '@findsports_oficial/db'
import { crmEvent, crmLead, crmTask } from '@findsports_oficial/db/schema/crm'
import { readCrmConfig } from './config'
import { buildIcs } from './ics'

/**
 * A agenda do Comercial: compromissos (`crm_event`) e tarefas com vencimento
 * (`crm_task.due_at`), com o nome do lead. Lida pela tela
 * (`houdiniCrmAgenda.range`) e pelo feed ICS.
 */

/**
 * Tarefa com hora ocupa meia hora na agenda e no feed: só o vencimento é
 * gravado. Tarefa só data é um dia inteiro.
 */
export const TASK_SLOT_MS = 30 * 60 * 1000

/** `to` ausente = daqui em diante, sem fim (o feed). */
export async function readAgenda({ from, to }: { from: Date; to?: Date }) {
  const [events, tasks] = await Promise.all([
    db
      .select({
        id: crmEvent.id,
        title: crmEvent.title,
        description: crmEvent.description,
        location: crmEvent.location,
        startsAt: crmEvent.startsAt,
        endsAt: crmEvent.endsAt,
        category: crmEvent.category,
        color: crmEvent.color,
        leadId: crmEvent.leadId,
        leadName: crmLead.companyName
      })
      .from(crmEvent)
      .leftJoin(crmLead, eq(crmLead.id, crmEvent.leadId))
      .where(
        and(
          gt(crmEvent.endsAt, from),
          to ? lt(crmEvent.startsAt, to) : undefined
        )
      )
      .orderBy(asc(crmEvent.startsAt), asc(crmEvent.id)),
    db
      .select({
        id: crmTask.id,
        title: crmTask.title,
        type: crmTask.type,
        priority: crmTask.priority,
        description: crmTask.description,
        dueAt: crmTask.dueAt,
        dueAllDay: crmTask.dueAllDay,
        doneAt: crmTask.doneAt,
        leadId: crmTask.leadId,
        leadName: crmLead.companyName
      })
      .from(crmTask)
      .innerJoin(crmLead, eq(crmLead.id, crmTask.leadId))
      .where(
        and(
          isNotNull(crmTask.dueAt),
          gte(crmTask.dueAt, from),
          to ? lt(crmTask.dueAt, to) : undefined
        )
      )
      .orderBy(asc(crmTask.dueAt), asc(crmTask.id))
  ])
  return {
    events,
    tasks: tasks.map((t) => ({ ...t, dueAt: t.dueAt as Date }))
  }
}

/** Comparação em tempo constante: o tempo da resposta não diz o prefixo certo. */
export function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const FEED_PAST_MS = 30 * 24 * 60 * 60 * 1000

const notFound = () =>
  new Response('Não encontrado.', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  })

/**
 * `GET /api/houdini/agenda.ics?token=…`, sem sessão: quem assina é o Google
 * Agenda. Sem feed, sem token ou token errado: 404, como rota que não existe.
 */
export async function agendaIcsResponse(
  request: Request,
  now = new Date()
): Promise<Response> {
  const token = new URL(request.url).searchParams.get('token')
  if (!token) return notFound()
  const stored = (await readCrmConfig())['crm.ics_token']
  if (!stored || !sameSecret(token, stored)) return notFound()

  const { events, tasks } = await readAgenda({
    from: new Date(now.getTime() - FEED_PAST_MS)
  })
  const lead = (name: string | null) => (name ? `Lead: ${name}` : null)
  const body = buildIcs(
    [
      ...events.map((e) => ({
        uid: `crm-event-${e.id}@onside.sh`,
        title: e.title,
        description: [e.description, lead(e.leadName)]
          .filter(Boolean)
          .join('\n'),
        location: e.location,
        start: e.startsAt,
        end: e.endsAt
      })),
      ...tasks.map((t) => ({
        uid: `crm-task-${t.id}@onside.sh`,
        title: `${t.doneAt ? 'Feita' : 'Tarefa'}: ${t.title}`,
        description: [t.description, lead(t.leadName)]
          .filter(Boolean)
          .join('\n'),
        start: t.dueAt,
        end: new Date(t.dueAt.getTime() + TASK_SLOT_MS),
        allDay: t.dueAllDay
      }))
    ],
    now
  )
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="onside-comercial.ics"',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  })
}
