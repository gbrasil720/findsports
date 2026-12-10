import { db } from '@findsports_oficial/db'
import { aiTranscript } from '@findsports_oficial/db/schema/ai'
import { getAppConfig } from '../app-config'
import type { ChatEvent } from './events'

/**
 * Conta de teste, a única cuja conversa com o Jules fica guardada
 * (`ai_transcript`): admin, os padrões de QA do preview (`+qa`, `*.test`,
 * `@onside.local`, os mesmos de `anonymize-preview.ts`) e os e-mails de
 * `ai.transcript_emails`.
 */
const QA_EMAIL = /(\+qa[^@]*@|@[a-z0-9.-]+\.test$|@onside\.local$)/i

export function isTestAccount(
  user: { email: string; role?: string | null },
  listed: readonly string[]
) {
  const email = user.email.trim().toLowerCase()
  return (
    user.role === 'admin' || QA_EMAIL.test(email) || listed.includes(email)
  )
}

export async function recordsTranscript(user: {
  email: string
  role?: string | null
}) {
  const listed = await getAppConfig('ai.transcript_emails').catch(
    () => [] as string[]
  )
  return isTestAccount(user, listed)
}

export type ToolTrace = { name: string; args: unknown; result: unknown }

/** Grava a conversa; falhar aqui não atrapalha a resposta. */
export async function saveTranscript(row: {
  runId: string
  userId: string
  request: unknown
  events: ChatEvent[]
  tools: ToolTrace[]
}) {
  await db
    .insert(aiTranscript)
    .values(row)
    .onConflictDoNothing()
    .catch((error: unknown) =>
      console.error(
        JSON.stringify({
          msg: 'ai.transcript.save_failed',
          runId: row.runId,
          error: error instanceof Error ? error.message : String(error)
        })
      )
    )
}
