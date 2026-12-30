/*
 * O que o app manda ao abrir o paywall:
 *
 *   bar_name         texto, vai na placa do desenho
 *   reason           'trial_ended' | 'ended' | 'no_trial' (nunca esteve no mapa)
 *   indicated_plan   'starter' | 'pro' | 'elite', só com a rotina respondida
 *   picked_plan      o que a pessoa já marcou na tela nativa do app
 *   founder          true só enquanto houver vaga de fundador
 *
 * Tudo pode faltar ou vir como texto: cada leitura confere o tipo. Sem
 * `founder`, vale o preço de tabela.
 */
export const PLANS = ['starter', 'pro', 'elite'] as const
export type Plan = (typeof PLANS)[number]

export function readParams(params: Record<string, unknown>) {
  return {
    barName: typeof params.bar_name === 'string' ? params.bar_name.trim() : '',
    newcomer: params.reason === 'no_trial',
    indicated: PLANS.find((p) => p === params.indicated_plan),
    chosen: PLANS.find((p) => p === params.picked_plan),
    founder: params.founder === true || params.founder === 'true'
  }
}

/** O produto que a ficha mostra e o botão compra: um só, para não divergirem. */
export const productFor = <P extends Plan>(plan: P, founder: boolean) =>
  founder ? (`${plan}_founder` as const) : plan

/** "R$ 69,00" vira "R$ 69", como no app. Centavo que existe fica. */
export const shortPrice = (price: unknown) =>
  typeof price === 'string' ? price.replace(/[.,]00(?=\D*$)/, '') : ''

/** A moeda sai menor que o número: "R$ 69" vira ["R$", "69"]. */
export const splitPrice = (price: string) => {
  const digits = price.search(/\d/)
  return [price.slice(0, digits).trim(), price.slice(digits)] as const
}
