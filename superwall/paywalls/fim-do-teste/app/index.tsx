import { use, useLayoutEffect, useRef, useState } from 'react'
import {
  useActions,
  useHaptics,
  useProducts,
  usePurchase,
  useTranslation,
  useVariables
} from 'superwall/hooks'
import { BarFront } from '@/components/BarFront'
import { BuyButton } from '@/components/BuyButton'
import { PlanMedal } from '@/components/PlanMedal'
import { Notice } from '../notice'
import {
  PLANS,
  type Plan,
  productFor,
  readParams,
  shortPrice,
  splitPrice
} from '../params'

/* O catálogo é apps/web/src/lib/plan-catalog.ts: mudou lá, muda aqui. */
const FEATURES = [
  ['contact', ['starter', 'pro', 'elite']],
  ['search', ['pro', 'elite']],
  ['menu', ['pro', 'elite']],
  ['going', ['elite']]
] as const satisfies [string, Plan[]][]
const STARTER_GAMES = 5

const FLIGHT = { duration: 420, easing: 'cubic-bezier(0.3, 1.07, 0.4, 1)' }

export default function Index() {
  const { openUrl } = useActions()
  const { getProduct } = useProducts()
  const { purchase } = usePurchase()
  const { params } = useVariables()
  const { t } = useTranslation()
  const haptics = useHaptics()
  const { notice, setNotice } = use(Notice)
  const [picked, setPicked] = useState<Plan>()

  const { barName, newcomer, indicated, chosen, founder } = readParams(params)
  const choice = picked ?? chosen ?? indicated ?? 'pro'

  const page = useRef<HTMLElement>(null)
  const seen = useRef(new Map<string, DOMRect>())
  const icons = () =>
    page.current?.querySelectorAll<HTMLElement>('.icon[data-plan]') ?? []

  /*
   * O ícone do plano mora na ficha e, escolhido, no telhado. São dois lugares
   * fixos no CSS: a troca guarda onde cada ícone estava (até no meio de um voo)
   * e o novo sai de lá.
   */
  const pick = (plan: Plan) => {
    haptics.selection()
    setNotice(undefined)
    for (const icon of icons()) {
      seen.current.set(icon.dataset.plan ?? '', icon.getBoundingClientRect())
    }
    setPicked(plan)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: voa quando o plano muda
  useLayoutEffect(() => {
    const before = seen.current
    seen.current = new Map()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const icon of icons()) {
      const from = before.get(icon.dataset.plan ?? '')
      const to = icon.getBoundingClientRect()
      if (!from || (from.x === to.x && from.y === to.y)) continue
      const start = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width})`
      icon.animate(
        [
          { transform: start, zIndex: 3 },
          { transform: 'none', zIndex: 3 }
        ],
        FLIGHT
      )
    }
  }, [choice])

  const priceOf = (plan: Plan) =>
    shortPrice(getProduct(productFor(plan, founder))?.variables.price)
  const price = priceOf(choice)
  const list = founder ? shortPrice(getProduct(choice)?.variables.price) : ''
  const name = t(`plans.${choice}`)
  const copy = newcomer ? 'newcomer' : 'back'

  const buy = async () => {
    haptics.light()
    // Sem preço, a loja não entregou o produto, e o SDK não responde à compra.
    if (!price) return setNotice(t('buy.failed'))
    setNotice(undefined)
    const result = await purchase(productFor(choice, founder), {
      origin: 'sticky_footer'
    })
    if (result.status === 'completed') haptics.success()
    // `superseded`: outro toque assumiu a compra, que segue em curso.
    else if (
      result.status === 'failed' &&
      !('reason' in result && result.reason === 'superseded')
    )
      setNotice(t('buy.failed'))
  }

  return (
    <main ref={page} className="page" data-plan={choice}>
      <div className="scene">
        <BarFront name={barName || t('bar')} />
        <span className="icon" data-plan={choice} key={choice}>
          <PlanMedal plan={choice} size="100%" />
        </span>
      </div>

      <h1 className="title">
        {t(`${copy}.title`)} <span>{t(`${copy}.mark`)}</span>
      </h1>

      <ul className="features" aria-label={t('features.label', { plan: name })}>
        <li>
          {t('features.games')}
          <b>
            {choice === 'starter'
              ? STARTER_GAMES
              : t('features.gamesUnlimited')}
          </b>
        </li>
        {FEATURES.map(([feature, plans]) => {
          const on = (plans as readonly Plan[]).includes(choice)
          return (
            <li key={feature} data-off={!on || undefined}>
              {t(`features.${feature}`)}
              <svg
                viewBox="0 0 18 18"
                role="img"
                aria-label={t(on ? 'features.included' : 'features.locked')}
              >
                {on ? (
                  <path d="m3.5 9.5 4 4 7-9" />
                ) : (
                  <path d="M5.5 8h7A1.5 1.5 0 0 1 14 9.5v4a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 4 13.5v-4A1.5 1.5 0 0 1 5.5 8M6 8V6a3 3 0 0 1 6 0v2" />
                )}
              </svg>
            </li>
          )
        })}
      </ul>

      <footer className="footer">
        <div className="plans" role="radiogroup" aria-label={t('plans.label')}>
          {PLANS.map((plan) => {
            const [currency, amount] = splitPrice(priceOf(plan))
            return (
              <label key={plan} className="plan" data-plan={plan}>
                <input
                  type="radio"
                  name="plan"
                  checked={plan === choice}
                  onChange={() => pick(plan)}
                />
                <span className="plan-name">{t(`plans.${plan}`)}</span>
                {amount ? (
                  <span
                    className="plan-price"
                    data-long={amount.length > 4 || undefined}
                  >
                    <small>{currency}</small> {amount}
                  </span>
                ) : null}
                {plan === choice ? (
                  <svg
                    className="plan-check"
                    viewBox="0 0 22 22"
                    aria-hidden="true"
                  >
                    <circle cx={11} cy={11} r={11} />
                    <path d="m6.5 11.5 3.2 3.2 5.6-7.2" />
                  </svg>
                ) : (
                  <span className="icon" data-plan={plan}>
                    <PlanMedal plan={plan} size="100%" />
                  </span>
                )}
              </label>
            )
          })}
        </div>
        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        <BuyButton onClick={buy}>{t('buy.cta', { plan: name })}</BuyButton>
        <p className="fine">
          {price ? (
            <span>
              {list && list !== price
                ? t('buy.founder', { price, list })
                : t('buy.price', { price })}
            </span>
          ) : null}
          <span>{t('buy.terms')}</span>
        </p>
        <div className="links">
          <button
            type="button"
            className="link"
            onClick={() => openUrl('https://www.onside.sh/termos')}
          >
            {t('legal.terms')}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => openUrl('https://www.onside.sh/privacidade')}
          >
            {t('legal.privacy')}
          </button>
        </div>
      </footer>
    </main>
  )
}
