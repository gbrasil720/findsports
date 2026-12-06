import { normalizeText } from '@findsports_oficial/api/lib/crm/text'

import type { CrmStatus } from './crm'

/**
 * Planilha de clientes em CSV (`docs/houdini-comercial.md`, Importar): lê o
 * arquivo, acha as colunas pelo cabeçalho e devolve os leads prontos para
 * `houdiniCrm.import`. O repetido é o servidor que decide.
 */

export const IMPORT_MAX_ROWS = 2000

export type ImportField =
  | 'companyName'
  | 'contactName'
  | 'role'
  | 'email'
  | 'phone'
  | 'status'
  | 'neighborhood'
  | 'city'
  | 'notes'

export type ImportLead = Record<Exclude<ImportField, 'status'>, string> & {
  status: CrmStatus
}

/** Cabeçalhos aceitos, sem acento, caixa nem pontuação. */
const SYNONYMS: Record<ImportField, string[]> = {
  companyName: [
    'empresa',
    'company',
    'nome da empresa',
    'company name',
    'estabelecimento',
    'bar'
  ],
  contactName: [
    'contato',
    'nome',
    'name',
    'contact',
    'nome do contato',
    'contact name',
    'responsavel'
  ],
  role: ['cargo', 'role', 'funcao', 'title', 'job title'],
  email: ['e mail', 'email', 'mail'],
  phone: [
    'telefone',
    'celular',
    'whatsapp',
    'phone',
    'fone',
    'tel',
    'mobile',
    'phone number'
  ],
  status: ['etapa', 'status', 'stage', 'fase'],
  neighborhood: ['bairro', 'neighborhood', 'district'],
  city: ['cidade', 'city'],
  notes: [
    'observacoes',
    'observacao',
    'obs',
    'notas',
    'notes',
    'anotacoes',
    'comentarios'
  ]
}

/** As etapas do Accorise e os nomes em inglês; o resto vira Lead. */
const STATUS_WORDS: Record<string, CrmStatus> = {
  lead: 'lead',
  'cold call': 'cold_call',
  'em negociacao': 'negotiation',
  negociacao: 'negotiation',
  negotiation: 'negotiation',
  'follow up': 'follow_up',
  followup: 'follow_up',
  fechado: 'closed',
  ganho: 'closed',
  closed: 'closed',
  won: 'closed',
  perdido: 'lost',
  lost: 'lost'
}

/** Os mesmos tetos do servidor (`leadFields` em `houdini-crm.ts`). */
const MAX: Record<Exclude<ImportField, 'status'>, number> = {
  companyName: 200,
  contactName: 200,
  role: 120,
  email: 254,
  phone: 40,
  neighborhood: 120,
  city: 120,
  notes: 5000
}

const key = (text: string) =>
  normalizeText(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * CSV com `;` (Excel em português) ou `,`, aspas, BOM e quebra de linha
 * dentro de aspas. O separador é o que aparece mais na primeira linha.
 */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, '')
  const firstLine = source.slice(0, source.search(/\r?\n|$/))
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0)
      ? ';'
      : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === sep) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim()))
}

/** Coluna de cada campo pelo cabeçalho; a primeira que casa ganha. */
export function mapHeader(header: string[]) {
  const columns: Partial<Record<ImportField, number>> = {}
  const ignored: string[] = []
  header.forEach((title, index) => {
    const k = key(title)
    const field = (Object.keys(SYNONYMS) as ImportField[]).find((f) =>
      SYNONYMS[f].includes(k)
    )
    if (field && columns[field] === undefined) columns[field] = index
    else if (title.trim()) ignored.push(title.trim())
  })
  return { columns, ignored }
}

export function statusFrom(text: string): CrmStatus {
  return STATUS_WORDS[key(text)] ?? 'lead'
}

export type ParsedSheet =
  | { ok: false; error: string }
  | {
      ok: true
      leads: ImportLead[]
      /** Linhas sem empresa ou sem contato, que não entram. */
      incomplete: number
      columns: Partial<Record<ImportField, number>>
      header: string[]
      ignored: string[]
    }

/** Do texto do arquivo aos leads, ou a frase do que está errado. */
export function readSheet(text: string): ParsedSheet {
  const [header, ...body] = parseCsv(text)
  if (!header || !body.length) {
    return { ok: false, error: 'A planilha está vazia.' }
  }
  if (body.length > IMPORT_MAX_ROWS) {
    return {
      ok: false,
      error: `A planilha tem ${body.length.toLocaleString('pt-BR')} linhas. O limite é ${IMPORT_MAX_ROWS.toLocaleString('pt-BR')} por vez: divida em partes.`
    }
  }
  const { columns, ignored } = mapHeader(header)
  if (columns.companyName === undefined || columns.contactName === undefined) {
    return {
      ok: false,
      error:
        'Não achei as colunas de empresa e de contato. O cabeçalho precisa ter "Empresa" e "Contato" (ou "Company" e "Name").'
    }
  }
  const leads: ImportLead[] = []
  let incomplete = 0
  for (const cells of body) {
    const get = (field: ImportField) => {
      const index = columns[field]
      return index === undefined ? '' : (cells[index] ?? '').trim()
    }
    const lead = {
      status: statusFrom(get('status'))
    } as ImportLead
    for (const field of Object.keys(MAX) as (keyof typeof MAX)[]) {
      lead[field] = get(field).slice(0, MAX[field])
    }
    if (!lead.companyName || !lead.contactName) incomplete++
    else leads.push(lead)
  }
  return { ok: true, leads, incomplete, columns, header, ignored }
}
