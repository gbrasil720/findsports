import { definePaywall } from 'superwall/config'

/*
 * O bar fora do ar: teste vencido, assinatura encerrada ou e-mail que já usou o
 * teste (`Ended` em apps/mobile/app/plano.tsx). Durante o teste o app não vende:
 * a tela é nativa.
 *
 * O que o app manda no placement está em `readParams` (params.ts).
 * Os ids são os mesmos nomes do Stripe e do Pix. Fundador é produto à parte,
 * porque a loja não tem cupom.
 */
export default definePaywall({
  name: 'Fim do teste',
  platforms: ['ios'],
  localization: { defaultLocale: 'pt-BR' },
  /* Igual ao --color-bg: é o que aparece quando a rolagem passa do fim. */
  background: { light: '#f1eee6', dark: '#12120f' },
  products: {
    starter: 'starter_monthly',
    pro: 'pro_monthly',
    elite: 'elite_monthly',
    starter_founder: 'starter_founder_monthly',
    pro_founder: 'pro_founder_monthly',
    elite_founder: 'elite_founder_monthly'
  }
})
