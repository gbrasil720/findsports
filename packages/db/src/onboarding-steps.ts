/**
 * Onde o onboarding parou (redesign do Houdini, Pessoas, 03/12/2026). Sem
 * imports: o servidor grava, o web e o app mandam o passo, e a ficha do
 * Houdini desenha a linha. Só o passo e os pulados, nunca o que foi digitado.
 *
 * O torcedor tem 5 passos (as boas-vindas não contam); o web junta Onde e Raio
 * num passo só ("Lugar"), que grava `onde`. O cadastro do bar tem 6 no web;
 * no app a rotina vem depois do bar criado, então lá são 5.
 */

export type OnboardingFlow = 'fan' | 'pub'
export type OnboardingVia = 'web' | 'app'

export const ONBOARDING_STEPS = {
  fan: [
    { key: 'esportes', label: 'Esportes' },
    { key: 'times', label: 'Times' },
    { key: 'onde', label: 'Onde' },
    { key: 'raio', label: 'Raio' },
    { key: 'confere', label: 'Confere' }
  ],
  pub: [
    { key: 'boas-vindas', label: 'Boas-vindas' },
    { key: 'estabelecimento', label: 'Estabelecimento' },
    { key: 'caracteristicas', label: 'Características' },
    { key: 'horario', label: 'Horário' },
    { key: 'rotina', label: 'Sua rotina' },
    { key: 'revisao', label: 'Revisão' }
  ]
} as const

export type OnboardingStepKey =
  (typeof ONBOARDING_STEPS)[OnboardingFlow][number]['key']

export const ONBOARDING_STEP_KEYS = [
  ...ONBOARDING_STEPS.fan.map((s) => s.key),
  ...ONBOARDING_STEPS.pub.map((s) => s.key)
] as OnboardingStepKey[]

export function onboardingSteps(flow: OnboardingFlow, via: OnboardingVia) {
  const steps: ReadonlyArray<{ key: OnboardingStepKey; label: string }> =
    ONBOARDING_STEPS[flow]
  return flow === 'pub' && via === 'app'
    ? steps.filter((s) => s.key !== 'rotina')
    : steps
}

/** O que fica em `user.onboarding_progress`. `at` em ISO. */
export type OnboardingProgress = {
  flow: OnboardingFlow
  via: OnboardingVia
  step: OnboardingStepKey
  skipped: OnboardingStepKey[]
  at: string
  // Hora do aparelho ao trocar de tela: pedido atrasado (nova tentativa)
  // não passa por cima de um mais novo.
  sentAt?: number
}

export type OnboardingStepState = 'done' | 'skipped' | 'current' | 'todo'

/**
 * A linha da ficha: antes do passo atual, feito ou pulado; o atual é onde
 * parou; o resto, por fazer.
 */
export function onboardingTimeline(progress: OnboardingProgress) {
  const steps = onboardingSteps(progress.flow, progress.via)
  const current = steps.findIndex((s) => s.key === progress.step)
  return steps.map((s, i) => ({
    key: s.key,
    label: s.label,
    state: (i === current
      ? 'current'
      : i > current
        ? 'todo'
        : progress.skipped.includes(s.key)
          ? 'skipped'
          : 'done') as OnboardingStepState
  }))
}
