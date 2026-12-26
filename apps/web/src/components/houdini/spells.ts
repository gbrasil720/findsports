import {
  APP_CONFIG_DEFINITIONS,
  type AppConfigKey,
  isAppConfigKey
} from '@findsports_oficial/api/lib/app-config/registry'
import { z } from 'zod'

/**
 * Como cada feitiço aparece no Houdini: nome em português, a frase do que faz
 * e o grupo do que ele afeta. A chave técnica fica pequena, para busca e
 * Grimório. Feitiço novo no registro sem linha aqui aparece com a chave.
 */

export type SpellGroup = 'Torcedor' | 'IA' | 'Jogos da semana' | 'Emergência'

export const SPELL_GROUPS: SpellGroup[] = [
  'Torcedor',
  'IA',
  'Jogos da semana',
  'Emergência'
]

type Field = { label: string; hint?: string }

type SpellInfo = {
  name: string
  group: SpellGroup | null
  /** A frase da linha. Recebe o valor para os feitiços de vários números. */
  phrase: (value: unknown) => string
  /** O que o painel ao lado explica, no lugar da descrição técnica. */
  about?: string
  /** Interruptor: o que acontece ao ligar e ao desligar. */
  on?: string
  off?: string
  /** Pesos e tetos da IA: só levam à tela da IA, que valida os números. */
  inIa?: boolean
  /** Os campos do formulário ao lado, com o rótulo de cada chave do esquema. */
  fields?: Record<string, Field>
}

const reais = (n: unknown) =>
  typeof n === 'number'
    ? `US$ ${n.toLocaleString('pt-BR', {
        minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
        maximumFractionDigits: 2
      })}`
    : 'US$ ?'

const rec = (v: unknown) =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}

const SPELLS: Record<AppConfigKey, SpellInfo> = {
  'rating.public_display': {
    name: 'Nota pública dos bares',
    group: 'Torcedor',
    phrase: () =>
      'Mostra a nota ao torcedor e libera "melhor avaliados" na busca.',
    on: 'O torcedor passa a ver a nota dos bares acima do piso, e a busca ganha "melhor avaliados".',
    off: 'A nota some do perfil dos bares e da busca. A coleta de avaliações continua.'
  },
  'ai.enabled': {
    name: 'IA ligada',
    group: 'IA',
    phrase: () => 'Busca com IA do app e o recomendador.',
    on: 'A busca com IA e o recomendador voltam a responder no app, dentro do teto do mês.',
    off: 'O app avisa que a IA está indisponível. A busca normal continua.'
  },
  'ai.recommender_enabled': {
    name: 'Teste do recomendador',
    group: 'IA',
    phrase: () =>
      'A só o algoritmo, C com Clef-flash. Só vale com a IA ligada.',
    on: 'Cada pessoa do app cai no braço A ou C pelos pesos do teste.',
    off: 'Todo mundo fica no A, só o algoritmo.'
  },
  'ai.variant_weights': {
    name: 'Pesos dos testes',
    group: 'IA',
    inIa: true,
    phrase: (v) => {
      const chat = rec(rec(v).chat)
      const rcm = rec(rec(v).recommender)
      return `Chat ${chat.a ?? '?'}/${chat.b ?? '?'} · recomendador ${rcm.a ?? '?'}/${rcm.c ?? '?'}`
    }
  },
  'ai.limits': {
    name: 'Tetos da IA',
    group: 'IA',
    inIa: true,
    phrase: (v) => {
      const l = rec(v)
      return `${reais(l.monthlyBudgetUsd)} no mês · ${reais(l.userMonthlyUsd)} e ${l.userDailyCalls ?? '?'} chamadas por pessoa`
    }
  },
  'ai.transcript_emails': {
    name: 'Conversas gravadas',
    group: 'IA',
    about:
      'Lista de e-mails (além de admin e contas de teste) cuja conversa com o Jules fica guardada 30 dias, para ver em IA › Registro.',
    phrase: (v) =>
      `Admin, contas de teste e mais ${Array.isArray(v) ? v.length : 0} e-mail(s): a conversa fica 30 dias`
  },
  'weekly_games.config': {
    name: 'Rotina e teto',
    group: 'Jogos da semana',
    about:
      'O cron monta aos domingos a semana que começa e procura o canal que faltou às quintas. Passou do teto, a rotina para e retoma no mês seguinte.',
    phrase: (v) =>
      `Cron ${rec(v).enabled ? 'ligado' : 'desligado'} · teto de ${reais(rec(v).monthlyBudgetUsd)} no mês`,
    fields: {
      enabled: {
        label: 'Cron',
        hint: '"Rodar agora" funciona mesmo desligado'
      },
      monthlyBudgetUsd: { label: 'Teto do mês (US$)' }
    }
  },
  'search.tiered_plan_query': {
    name: 'Busca pelo plano guardado no bar',
    group: 'Emergência',
    phrase: () =>
      'Desligue só se um bar pagante sumir da busca. Fica mais lenta e sempre certa.',
    on: 'A busca volta ao caminho rápido, pelo plano guardado no bar.',
    off: 'A busca passa a ler o plano direto da assinatura: mais lenta (24 ms contra 5 ms) e sempre certa. Use se um bar pagante sumiu da busca.'
  },
  'app.maintenance': {
    name: 'Manutenção do app',
    group: null,
    phrase: (v) => (rec(v).on ? 'App em manutenção' : 'App no ar')
  }
}

/** A ordem da tela: a deste arquivo, não a do registro. */
export const SPELL_ORDER = Object.keys(SPELLS)

export function spellInfo(key: string): SpellInfo {
  if (isAppConfigKey(key)) return SPELLS[key]
  return { name: key, group: null, phrase: () => '' }
}

/** O nome em português, ou a chave se o registro não conhece mais. */
export function spellName(key: string) {
  return spellInfo(key).name
}

export type SpellField =
  | { key: string; label: string; hint?: string; kind: 'boolean' }
  | {
      key: string
      label: string
      hint?: string
      kind: 'number'
      min: number | null
      max: number | null
      int: boolean
    }

/**
 * Os campos do formulário saem do esquema do registro: interruptor para
 * booleano, número com o limite. Campo de outro tipo (texto, objeto dentro de
 * objeto) devolve `null`, e a tela fica só com o JSON.
 */
export function spellFields(key: string): SpellField[] | null {
  if (!isAppConfigKey(key)) return null
  const schema = APP_CONFIG_DEFINITIONS[key].schema
  if (!(schema instanceof z.ZodObject)) return null
  const labels = SPELLS[key].fields ?? {}
  const fields: SpellField[] = []
  for (const [name, field] of Object.entries(
    schema.shape as Record<string, z.ZodType>
  )) {
    const label = labels[name]?.label ?? name
    const hint = labels[name]?.hint
    if (field instanceof z.ZodBoolean) {
      fields.push({ key: name, label, hint, kind: 'boolean' })
    } else if (field instanceof z.ZodNumber) {
      const min = Number.isFinite(field.minValue) ? field.minValue : null
      const max = Number.isFinite(field.maxValue) ? field.maxValue : null
      fields.push({
        key: name,
        label,
        hint,
        kind: 'number',
        min,
        max,
        int: field.isInt
      })
    } else {
      return null
    }
  }
  return fields
}
