/**
 * Admin usa o app como torcedor (dono, 07/12/2026): o que é do torcedor vale
 * para ele também. Só a própria conta: listas de outras pessoas (amigos,
 * ranking) seguem só com `fan`.
 */
export const actsAsFan = (role: unknown) => role === 'fan' || role === 'admin'
