import { db, like } from '@findsports_oficial/db'
import { appConfig } from '@findsports_oficial/db/schema/config'
import { z } from 'zod'
import { ptBR } from 'zod/locales'
import { MEETING_CATEGORY } from './text'

/**
 * Configuração do Comercial, na tabela `app_config` com as chaves `crm.*`.
 *
 * Fora do registro dos feitiços (`lib/app-config/registry.ts`) de propósito:
 * não é alavanca de incidente, não deve aparecer em Feitiços, o token do ICS
 * não pode ir ao Grimório nem ficar um minuto no cache depois de trocado. A
 * leitura é direta, sem cache; linha ausente ou malformada = padrão.
 */

export const DEFAULT_TASK_TYPES = [
  'Cold Call',
  'Follow-up',
  'Apresentação de lead'
]

const DEFAULT_SCRIPTS: Record<string, string> = {
  'Cold Call':
    'Oi, [NOME], tudo bem? Aqui é [SEU NOME], da [SUA EMPRESA].\n\n' +
    'A [SUA EMPRESA] mostra ao torcedor quais bares perto dele vão passar o ' +
    'jogo de hoje. O bar publica os jogos que vai passar, de graça, e aparece ' +
    'para quem está procurando onde assistir.\n\n' +
    'A [EMPRESA] costuma passar jogo? Em dia de clássico enche, ou sobra ' +
    'mesa? Posso te mostrar em dois minutos como o bar aparece no app.',
  'Follow-up':
    'Oi, [NOME]! É [SEU NOME], da [SUA EMPRESA], de novo.\n\n' +
    'Conversamos sobre colocar a [EMPRESA] na [SUA EMPRESA] para o torcedor ' +
    'achar o bar nos dias de jogo. Conseguiu pensar? O cadastro leva cinco ' +
    'minutos, o primeiro jogo publicado é por nossa conta, e eu te ajudo a ' +
    'publicar os jogos da semana.',
  'Apresentação de lead':
    'Oi, [NOME]! Aqui é [SEU NOME], da [SUA EMPRESA].\n\n' +
    'Como combinamos, segue como funciona: o torcedor abre a [SUA EMPRESA], ' +
    'escolhe o jogo e vê os bares que vão passar, com telão, som e o que a ' +
    'casa oferece. A [EMPRESA] publica os jogos pelo painel e acompanha ' +
    'quantas pessoas se interessaram, pediram a rota ou chamaram no WhatsApp.\n\n' +
    'Os 90 primeiros dias são de teste, sem cartão. Quer que eu te ajude a ' +
    'cadastrar agora?'
}

const label = z.string().trim().min(1).max(40)

export const CRM_CONFIG = {
  'crm.task_types': {
    schema: z.array(label).min(1).max(30),
    padrao: DEFAULT_TASK_TYPES
  },
  'crm.scripts': {
    schema: z.record(label, z.string().max(5000)),
    padrao: DEFAULT_SCRIPTS
  },
  'crm.event_categories': {
    schema: z.array(label).min(1).max(30),
    padrao: [
      MEETING_CATEGORY,
      'Follow-up',
      'Cold Call',
      'Orçamento',
      'Visita',
      'Outros'
    ]
  },
  'crm.goals': {
    schema: z.object({
      weeklyProspecting: z.number().int().min(0).max(100_000),
      weeklyCalls: z.number().int().min(0).max(100_000),
      monthlyProspecting: z.number().int().min(0).max(100_000),
      monthlyNewLeads: z.number().int().min(0).max(100_000),
      monthlyMeetings: z.number().int().min(0).max(100_000),
      monthlyClosed: z.number().int().min(0).max(100_000),
      /** Faturamento novo por mês, em reais. 0 = sem meta. */
      monthlyNewRevenueReais: z.number().int().min(0).max(10_000_000)
    }),
    padrao: {
      weeklyProspecting: 50,
      weeklyCalls: 80,
      monthlyProspecting: 200,
      monthlyNewLeads: 60,
      monthlyMeetings: 20,
      monthlyClosed: 8,
      monthlyNewRevenueReais: 0
    }
  },
  /** Imposto sobre o faturamento, em % (0 a 100, até 2 casas). 0 = sem imposto. */
  'crm.tax_rate': {
    schema: z.number().min(0).max(100).multipleOf(0.01),
    padrao: 0
  },
  /** O segredo do feed ICS; `null` = sem feed. Só se troca por `newIcsToken`. */
  'crm.ics_token': {
    schema: z
      .string()
      .regex(/^[A-Za-z0-9_-]{32,128}$/)
      .nullable(),
    padrao: null as string | null
  }
} as const

export type CrmConfigKey = keyof typeof CRM_CONFIG
export type CrmConfig = {
  [K in CrmConfigKey]: z.infer<(typeof CRM_CONFIG)[K]['schema']>
}

export const CRM_CONFIG_KEYS = Object.keys(CRM_CONFIG) as CrmConfigKey[]

/** Tudo de uma vez, já com os padrões no que não está gravado. */
export async function readCrmConfig(): Promise<CrmConfig> {
  const rows = await db
    .select({ key: appConfig.key, value: appConfig.value })
    .from(appConfig)
    .where(like(appConfig.key, 'crm.%'))
  const stored = new Map(rows.map((r) => [r.key, r.value]))
  const out: Record<string, unknown> = {}
  for (const key of CRM_CONFIG_KEYS) {
    const parsed = CRM_CONFIG[key].schema.safeParse(stored.get(key))
    out[key] = parsed.success ? parsed.data : CRM_CONFIG[key].padrao
  }
  return out as CrmConfig
}

/** Valida com a mensagem em português; o erro vai a quem gravou. */
export function validateCrmConfig<K extends CrmConfigKey>(
  key: K,
  raw: unknown
): { ok: true; value: CrmConfig[K] } | { ok: false; erro: string } {
  const result = CRM_CONFIG[key].schema.safeParse(raw, {
    error: ptBR().localeError
  })
  return result.success
    ? { ok: true, value: result.data as CrmConfig[K] }
    : { ok: false, erro: result.error.issues[0]?.message ?? 'Valor inválido.' }
}

export async function writeCrmConfig<K extends CrmConfigKey>(
  key: K,
  value: CrmConfig[K],
  updatedBy: string,
  executor: Pick<typeof db, 'insert'> = db
) {
  const set = { value, updatedAt: new Date(), updatedBy }
  await executor
    .insert(appConfig)
    .values({ key, ...set })
    .onConflictDoUpdate({ target: appConfig.key, set })
}

/**
 * Os scripts sem os dos tipos que saíram da lista, ou `null` se nenhum saiu
 * (nada a gravar).
 */
export function pruneScripts(
  scripts: Record<string, string>,
  types: readonly string[]
): Record<string, string> | null {
  const kept = Object.fromEntries(
    Object.entries(scripts).filter(([type]) => types.includes(type))
  )
  return Object.keys(kept).length === Object.keys(scripts).length ? null : kept
}

/** Token novo do feed: 32 bytes aleatórios em hexadecimal. */
export function newIcsToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
