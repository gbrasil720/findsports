/** O que a conta dos Anúncios precisa de cada campanha. */
type CampaignNumbers = {
  spendCents: number | null
  signups: number
  barsLive: number
}

/** Custo por unidade em centavos; nulo sem gasto anotado ou sem unidade. */
export function costPer(spendCents: number | null, n: number) {
  return spendCents === null || n === 0 ? null : spendCents / n
}

/**
 * Os quatro totais do topo. O custo por cadastro só soma campanhas com gasto
 * anotado: um cadastro sem custo conhecido baratearia a conta.
 */
export function adTotals(campaigns: readonly CampaignNumbers[]) {
  const paid = campaigns.filter((c) => c.spendCents !== null)
  const spendCents = paid.reduce((sum, c) => sum + (c.spendCents ?? 0), 0)
  return {
    spendCents,
    signups: campaigns.reduce((sum, c) => sum + c.signups, 0),
    perSignupCents: costPer(
      paid.length ? spendCents : null,
      paid.reduce((sum, c) => sum + c.signups, 0)
    ),
    barsLive: campaigns.reduce((sum, c) => sum + c.barsLive, 0)
  }
}
