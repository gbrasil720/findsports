/**
 * Regras puras do Comercial (`docs/houdini-comercial.md`): texto para busca,
 * telefone, chave de repetido e as variáveis dos scripts.
 */

/**
 * A categoria da agenda que o Painel conta como reunião agendada: não sai
 * da lista (`houdiniCrm.config.set` recusa). Aqui, sem banco, para a tela ler.
 */
export const MEETING_CATEGORY = 'Reunião'

/** Sem acento e sem caixa, como o `search_normalize` do banco. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Só os dígitos, sem o +55 do Brasil (o mesmo número com e sem DDI é um só).
 * Vazio vira `null`.
 */
export function phoneDigits(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  const local =
    digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits
  return local || null
}

/**
 * As chaves que fazem dois leads serem o mesmo: telefone (só dígitos), e-mail
 * (minúsculo) ou empresa + contato (normalizados). Bate uma, é repetido. Sem
 * contato, empresa + contato não vale: duas filiais com o mesmo nome e sem
 * contato não são o mesmo lead por isso.
 */
export function duplicateKeys(lead: {
  companyName: string
  contactName?: string | null
  email?: string | null
  phone?: string | null
}): string[] {
  const keys: string[] = []
  const phone = phoneDigits(lead.phone)
  if (phone) keys.push(`phone:${phone}`)
  const email = (lead.email ?? '').trim().toLowerCase()
  if (email) keys.push(`email:${email}`)
  const company = normalizeText(lead.companyName)
  const contact = normalizeText(lead.contactName)
  if (company && contact) keys.push(`name:${company}|${contact}`)
  return keys
}

export type ScriptVars = {
  /** `[NOME]`: o contato do lead. */
  name?: string | null
  /** `[EMPRESA]`: a empresa do lead. */
  company?: string | null
  /** `[SEU NOME]`: o admin da sessão. */
  myName?: string | null
  /** `[SUA EMPRESA]`: Onside. */
  myCompany?: string | null
}

/**
 * Preenche as variáveis; a que não tem valor fica escrita, para se ver. A
 * exceção é `[NOME]`: lead sem contato é comum (os do Accorise), e o nome
 * some com a vírgula e o espaço da frente ("Oi, [NOME], tudo bem?" vira
 * "Oi, tudo bem?").
 */
export function fillScript(text: string, vars: ScriptVars): string {
  const named = vars.name?.trim() ? text : text.replace(/,?[ \t]*\[NOME\]/g, '')
  const pairs: [string, string | null | undefined][] = [
    ['[NOME]', vars.name],
    ['[EMPRESA]', vars.company],
    ['[SEU NOME]', vars.myName],
    ['[SUA EMPRESA]', vars.myCompany ?? 'Onside']
  ]
  return pairs.reduce(
    (out, [tag, value]) => (value?.trim() ? out.replaceAll(tag, value) : out),
    named
  )
}
