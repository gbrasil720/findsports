/*
 * De onde veio quem se cadastrou: o link de anúncio traz `utm_source`,
 * `utm_medium` e `utm_campaign`; o servidor os guarda num cookie na primeira
 * página e o cadastro os grava em `signup_origin`. Sem imports: o web escreve
 * o cookie, o auth o lê.
 *
 * O cookie leva só as etiquetas do link (nada da pessoa) e vale 30 dias. O
 * último link com UTM ganha: quem viu dois anúncios conta no que clicou por
 * último antes de se cadastrar.
 */

export const SIGNUP_ORIGIN_COOKIE = 'onside_origem'
export const SIGNUP_ORIGIN_MAX_AGE = 30 * 24 * 3600

export type SignupOrigin = {
  source: string | null
  medium: string | null
  campaign: string | null
  landingPath: string
}

/** Etiqueta de UTM: minúsculas, letras, números, `-`, `_` e `.`, até 80. */
function tag(value: string | null): string | null {
  if (!value) return null
  const clean = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 80)
  return clean || null
}

/** A origem de um endereço com UTM, ou nulo se ele não tem nenhuma. */
export function originFromUrl(url: URL): SignupOrigin | null {
  const source = tag(url.searchParams.get('utm_source'))
  const medium = tag(url.searchParams.get('utm_medium'))
  const campaign = tag(url.searchParams.get('utm_campaign'))
  if (!source && !campaign) return null
  return { source, medium, campaign, landingPath: url.pathname.slice(0, 200) }
}

/** Cada parte codificada antes de juntar: `|` no caminho não vira separador. */
export function encodeSignupOrigin(origin: SignupOrigin): string {
  return [origin.source, origin.medium, origin.campaign, origin.landingPath]
    .map((v) => encodeURIComponent(v ?? ''))
    .join('|')
}

/** Lê o cookie de um cabeçalho `Cookie`. Valor estranho volta nulo. */
export function readSignupOrigin(
  cookieHeader: string | null | undefined
): SignupOrigin | null {
  if (!cookieHeader) return null
  const raw = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SIGNUP_ORIGIN_COOKIE}=`))
    ?.slice(SIGNUP_ORIGIN_COOKIE.length + 1)
  if (!raw) return null
  let parts: string[]
  try {
    parts = raw.split('|').map(decodeURIComponent)
  } catch {
    return null
  }
  if (parts.length !== 4) return null
  const [source = '', medium = '', campaign = '', landingPath = ''] = parts
  const origin = {
    source: tag(source),
    medium: tag(medium),
    campaign: tag(campaign),
    landingPath: landingPath.startsWith('/') ? landingPath.slice(0, 200) : '/'
  }
  return origin.source || origin.campaign ? origin : null
}
