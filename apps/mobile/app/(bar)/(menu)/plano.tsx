import {
  readRoutine,
  recommendPlan
} from '@findsports_oficial/api/lib/pub-routine'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useQuery } from '@tanstack/react-query'
import { useIsFocused, useRouter } from 'expo-router'
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState
} from 'react'
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View
} from 'react-native'
import Animated from 'react-native-reanimated'
import { BarFront } from '@/components/bar-front'
import { OwnerLabel } from '@/components/bar-owner'
import { Push, useColumnInsets } from '@/components/layout'
import { haptic, usePressScale } from '@/components/motion'
import { PlanMedal } from '@/components/plan-medal'
import { PlanOffer, PlanTitle } from '@/components/plan-offer'
import { useSoon } from '@/components/soon'
import { usePalette } from '@/components/theme'
import {
  BackButton,
  ErrorState,
  Icon,
  PillButton,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import {
  openPaywall,
  openStoreSubscriptions,
  SELLS_IN_APP
} from '@/lib/app-store'
import { useSafeAreaInsets } from '@/lib/insets'
import {
  PLAN_NAMES,
  type Plan,
  type PlanCharge,
  subscriptionCharge,
  useOwnerBar,
  usePlanPrices
} from '@/lib/owner'
import { useSkin } from '@/lib/skin'
import { queryClient, trpc } from '@/lib/trpc'

/*
 * Plano e cobrança (rodada 10, telas 7, 7b e 7c; item "Plano" do menu do
 * Bar). Os estados: no teste (`Trial`: quanto falta e o que acontece depois;
 * o app só vende quando o teste acaba, dono, 17/12/2026), assinatura em vigor
 * (gerencia onde comprou: no painel do site, com o endereço em texto, sem link,
 * pela regra da Apple, ou nas assinaturas do iPhone), pagamento pendente (o bar
 * segue com o Starter) e teste vencido (o bar fora do ar, WEB-357).
 *
 * Com o bar fora do ar, o paywall do Superwall abre sozinho por cima
 * (`lib/app-store.ts`): fechar sem comprar volta para a tela de antes. O
 * `Ended` nativo é o mesmo desenho e fica onde ele não abre (sem rede, Expo Go,
 * Android). Depois da compra, `Confirming` espera o servidor saber dela.
 */

const DAY = 86_400_000
/** O webhook da compra costuma chegar em segundos. */
const CONFIRM_POLL_MS = 3_000
const CONFIRM_SLOW_MS = 45_000

/*
 * Dizer que o site vende exige o direito da Apple para o Brasil (StoreKit
 * External Purchases or Offers, `br`), iOS 26.5 ou mais e a loja brasileira; o
 * endereço é texto, sem link. ponytail: só em desenvolvimento até a Apple
 * conceder; aí, trocar `__DEV__` pela loja do aparelho, que o SDK do Superwall
 * informa (`storeFrontCountryCode`).
 */
const SELLS_ON_SITE =
  __DEV__ &&
  Platform.OS === 'ios' &&
  Number.parseFloat(Platform.Version) >= 26.5

export default function Plano() {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  // A barra de abas fica à vista (aba Bar).
  const nav = useColumnInsets()
  const soon = useSoon()
  useStatusBar(palette.dark ? 'light' : 'dark')
  const owner = useOwnerBar()
  const router = useRouter()
  const focused = useIsFocused()
  const skin = useSkin() !== null
  const [bought, setBought] = useState(false)
  const [opening, setOpening] = useState(false)
  const sub = useQuery({
    ...trpc.pub.getMySubscription.queryOptions(),
    refetchInterval: bought ? CONFIRM_POLL_MS : false
  })
  const coupon = useQuery(trpc.pub.getFounderCouponAvailable.queryOptions())
  const proof = useQuery(trpc.pub.getMonthProof.queryOptions())
  const month = useQuery(
    trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions({
      from: `${brasiliaDay(Date.now()).slice(0, 8)}01`,
      to: brasiliaDay(Date.now())
    })
  )
  const s = sub.data
  const site = Boolean(s?.externalSubscriptionId)
  const standing = s?.standing ?? null
  const trial = s?.status === 'trialing' && !site && standing === 'current'
  const ended = !s || standing === 'trial_ended' || standing === 'ended'
  const pastDue = standing === 'past_due'
  const plan = (s?.plan ?? 'starter') as Plan
  // Teste vencido: o fluxo normal de escolher o plano (decisão do dono,
  // 11/11/2026). Vem marcado o que a rotina indica, senão o do teste.
  const routine = readRoutine(owner.bar?.routine)
  const indicated: Plan = routine ? recommendPlan(routine).plan : plan
  const [picked, setPicked] = useState<Plan | null>(null)
  const choice = picked ?? indicated
  const end = s?.currentPeriodEnd ? new Date(s.currentPeriodEnd) : null
  const barId = owner.bar?.id
  // Abre o paywall; o que não abre só avisa quando foi a pessoa que pediu.
  const subscribe = async (asked: boolean) => {
    if (opening) return
    if (skin) {
      if (asked) Alert.alert('Na pele, não dá para assinar por outra pessoa.')
      return
    }
    if (!SELLS_IN_APP || !barId) {
      if (asked)
        soon.show(
          `Assinar o ${PLAN_NAMES[choice]}: a compra pela App Store chega em breve.`
        )
      return
    }
    setOpening(true)
    const outcome = await openPaywall(barId, {
      bar_name: owner.bar?.name ?? '',
      reason: !s ? 'no_trial' : standing === 'ended' ? 'ended' : 'trial_ended',
      indicated_plan: indicated,
      ...(picked && { picked_plan: picked }),
      // Sem saber se há vaga, vale o preço de tabela.
      founder: coupon.data?.available === true
    })
    setOpening(false)
    if (outcome === 'bought') setBought(true)
    else if (outcome === 'closed') {
      if (router.canGoBack()) router.back()
    } else if (asked)
      Alert.alert(
        'Não deu para abrir a App Store',
        'Confira a conexão e tente de novo.'
      )
  }
  // Uma vez por abertura da tela, com tudo o que o paywall mostra já lido.
  const opened = useRef(false)
  const ready =
    focused &&
    !sub.isPending &&
    !sub.isError &&
    ended &&
    !coupon.isPending &&
    Boolean(barId)
  const openOnce = useEffectEvent(() => {
    if (opened.current) return
    opened.current = true
    subscribe(false)
  })
  useEffect(() => {
    if (ready) openOnce()
  }, [ready])
  // O webhook chegou: o plano vale, e o resto do painel lê de novo.
  const confirmed = bought && Boolean(sub.data) && !ended
  useEffect(() => {
    if (!confirmed) return
    setBought(false)
    haptic.success()
    queryClient.invalidateQueries()
  }, [confirmed])

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 10,
          paddingBottom: nav.bottom + 10,
          paddingLeft: 20 + nav.left,
          paddingRight: 20 + nav.right,
          gap: 14,
          flexGrow: 1
        }}
      >
        <View style={styles.top}>
          <BackButton />
          <Text style={[text(16, 'SemiBold', 1.25), { color: palette.ink }]}>
            {trial ? 'Seu plano' : 'Plano e cobrança'}
          </Text>
          <View style={{ width: 44 }} />
        </View>

        {sub.isError ? (
          <ErrorState
            title="Não deu para abrir o plano."
            error={sub.error}
            onRetry={() => sub.refetch()}
            retrying={sub.isFetching}
          />
        ) : sub.isPending ? (
          <Text style={[text(15, 'Regular', 1.45), { color: palette.muted }]}>
            Carregando o plano…
          </Text>
        ) : trial && end ? (
          <Trial
            barName={owner.bar?.name ?? ''}
            plan={plan}
            start={s?.createdAt ? new Date(s.createdAt) : null}
            end={end}
          />
        ) : ended && bought ? (
          <Confirming barName={owner.bar?.name ?? ''} plan={choice} />
        ) : ended ? (
          <Ended
            barName={owner.bar?.name ?? ''}
            noTrial={!s}
            choice={choice}
            indicated={indicated}
            onPick={setPicked}
            opening={opening}
            onBuy={() => subscribe(true)}
          />
        ) : (
          <Active
            barName={owner.bar?.name ?? ''}
            plan={plan}
            pastDue={pastDue}
            provider={s?.provider ?? null}
            charge={subscriptionCharge(
              plan,
              s?.monthlyDiscountReais,
              s?.billingInterval
            )}
            yearly={s?.billingInterval === 'year'}
            renews={end}
            cancelAt={s?.cancelAt ? new Date(s.cancelAt) : null}
            people={proof.data?.people ?? null}
            codes={proof.data?.codes ?? null}
            classics={month.data?.classicExposures ?? null}
          />
        )}
      </ScrollView>
      {soon.toast}
    </View>
  )
}

/** O que cada plano pago para de entregar com a cobrança pendente. */
const STOPPED: Record<Plan, string[]> = {
  starter: [],
  pro: ['Jogos sem limite', 'Cardápio e fotos', 'Destaque na busca'],
  elite: [
    'Lista de quem vai',
    'Oferta e código',
    'Topo nos clássicos',
    'Jogos sem limite'
  ]
}
const KEEPS = ['Perfil e mapa', 'WhatsApp e rota', 'Até 5 jogos']
const fullDate = (at: Date) =>
  at.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Sao_Paulo'
  })

/**
 * Assinatura em vigor ou com a cobrança pendente (dono, 17/12/2026): o bar com
 * a medalha do plano em cima, a cobrança em linhas e o site numa frase. O
 * pendente não vende nada: uma ação, o que parou e o que continua.
 */
function Active({
  barName,
  plan,
  pastDue,
  provider,
  charge,
  yearly,
  renews,
  cancelAt,
  people,
  codes,
  classics
}: {
  barName: string
  plan: Plan
  pastDue: boolean
  /** Quem cobra: cartão (Stripe) ou Pix (AbacatePay), no site, ou a Apple. */
  provider: 'stripe' | 'abacatepay' | 'app_store' | null
  charge: PlanCharge
  yearly: boolean
  renews: Date | null
  cancelAt: Date | null
  /** Presenças do mês; nulo com o plano parado. */
  people: number | null
  codes: number | null
  classics: number | null
}) {
  const palette = usePalette()
  const name = PLAN_NAMES[plan]
  const pix = provider === 'abacatepay'
  const store = provider === 'app_store'
  const bold = [text(15, 'Bold', 1.4), { color: palette.ink }]
  const muted = [text(15, 'Regular', 1.4), { color: palette.muted }]
  if (pastDue)
    return (
      <View style={styles.column}>
        <View style={{ opacity: 0.45 }}>
          <BarFront name={barName} plan={plan} height={200} />
        </View>
        <PlanTitle lines={['A cobrança', 'não passou']} />
        <Text style={[...muted, { textAlign: 'center', marginTop: 12 }]}>
          {plan === 'starter'
            ? 'O bar segue no ar enquanto o pagamento não passa.'
            : `O bar segue no ar, com o Starter. Quando o pagamento passar, o ${name} volta sozinho.`}
        </Text>
        {store ? (
          <StoreCard
            title="Atualize o pagamento na App Store"
            action="Abrir a App Store"
          >
            A cobrança é da Apple. Confira a forma de pagamento da sua conta.
          </StoreCard>
        ) : (
          <View
            accessible
            style={[
              styles.siteCard,
              {
                marginTop: 18,
                backgroundColor: palette.card,
                borderWidth: 2,
                borderColor: palette.ink
              }
            ]}
          >
            <Text style={[text(17, 'Bold', 1.35), { color: palette.ink }]}>
              {pix ? 'Acerte o Pix no site' : 'Atualize o cartão no site'}
            </Text>
            <Text style={muted}>
              {'Em '}
              <Text style={bold}>onside.sh</Text>
              {', entre com esta conta e abra Plano e cobrança.'}
            </Text>
          </View>
        )}
        {STOPPED[plan].length ? (
          <>
            <View style={styles.pair}>
              <Column title="PARADO" icon="lock" items={STOPPED[plan]} />
              <Column title="CONTINUA" icon="check" items={KEEPS} />
            </View>
            <Push />
          </>
        ) : null}
        <Text style={[styles.fine, { color: palette.muted }]}>
          Jogos, fotos e avaliações ficam guardados.
        </Text>
      </View>
    )
  const rows = [
    // Na App Store o preço de tabela é o da Apple, que não sabemos aqui.
    store && !charge.list
      ? null
      : [
          'Preço',
          `R$ ${charge.now.toLocaleString('pt-BR')} por ${yearly ? 'ano' : 'mês'}${charge.list ? ' · fundador' : ''}`
        ],
    provider
      ? [
          'Pagamento',
          store ? 'App Store' : `${pix ? 'Pix' : 'Cartão'}, pelo site`
        ]
      : null
  ].filter((row) => row !== null)
  return (
    <View style={styles.column}>
      <BarFront name={barName} plan={plan} height={200} />
      <PlanTitle
        lines={[
          `Seu bar no ${name}`,
          cancelAt
            ? `termina em ${fullDate(cancelAt)}`
            : renews
              ? `renova em ${fullDate(renews)}`
              : 'assinatura ativa'
        ]}
      />
      {plan === 'elite' ? (
        <View style={{ marginTop: 20, gap: 8 }}>
          <OwnerLabel>O Elite neste mês</OwnerLabel>
          <View style={styles.pairRow}>
            <Cell value={people} label="na lista de quem vai" />
            <Cell value={codes} label="códigos no balcão" />
            <Cell value={classics} label="vezes no topo dos clássicos" />
          </View>
        </View>
      ) : null}
      <View
        style={[styles.kv, { backgroundColor: palette.card, marginTop: 16 }]}
      >
        {rows.map(([label, value], index) => (
          <View
            key={label}
            accessible
            style={[
              styles.kvRow,
              index > 0 && { borderTopWidth: 1, borderTopColor: palette.line }
            ]}
          >
            <Text style={muted}>{label}</Text>
            <Text
              style={[
                text(15, 'SemiBold', 1.35),
                { color: palette.ink, flexShrink: 1, textAlign: 'right' }
              ]}
            >
              {value}
            </Text>
          </View>
        ))}
      </View>
      {store ? (
        <StoreCard title="Mudar alguma coisa" action="Abrir assinaturas">
          Trocar de plano, a forma de pagamento e cancelar ficam nas assinaturas
          do iPhone.
        </StoreCard>
      ) : provider ? (
        <View
          accessible
          style={[
            styles.siteCard,
            { marginTop: 12, backgroundColor: palette.card }
          ]}
        >
          <Text style={[text(17, 'Bold', 1.35), { color: palette.ink }]}>
            Mudar alguma coisa
          </Text>
          <Text style={muted}>
            {`Trocar de plano, ${pix ? 'o Pix' : 'o cartão'}, ver as notas e cancelar ficam no site: `}
            <Text style={bold}>onside.sh</Text>, com esta conta.
          </Text>
        </View>
      ) : null}
      <Push />
      {plan === 'elite' ? null : (
        <View accessible style={styles.calm}>
          <PlanMedal plan="elite" size={34} />
          <Text
            style={[
              text(14.5, 'Regular', 1.35),
              { color: palette.muted, flex: 1 }
            ]}
          >
            <Text style={[text(14.5, 'Bold', 1.35), { color: palette.ink }]}>
              {people
                ? `No Elite, ${people} ${people === 1 ? 'pessoa' : 'pessoas'} `
                : 'No Elite, cada presença '}
            </Text>
            {people && people > 1
              ? 'teriam nome e código este mês.'
              : people
                ? 'teria nome e código este mês.'
                : 'vira nome e código.'}
          </Text>
        </View>
      )}
    </View>
  )
}

/** Assinatura da App Store: a frase e o botão que abre as da pessoa. */
function StoreCard({
  title,
  action,
  children
}: {
  title: string
  action: string
  children: ReactNode
}) {
  const palette = usePalette()
  return (
    <View
      style={[
        styles.siteCard,
        { marginTop: 12, backgroundColor: palette.card }
      ]}
    >
      <Text style={[text(17, 'Bold', 1.35), { color: palette.ink }]}>
        {title}
      </Text>
      <Text style={[text(15, 'Regular', 1.4), { color: palette.muted }]}>
        {Platform.OS === 'ios'
          ? children
          : 'A assinatura foi feita na App Store. Abra a Onside no iPhone para mexer nela.'}
      </Text>
      {Platform.OS === 'ios' ? (
        <View style={{ marginTop: 12 }}>
          <PillButton
            label={action}
            height={48}
            onPress={openStoreSubscriptions}
          />
        </View>
      ) : null}
    </View>
  )
}

/** Uma coluna do pendente: o que parou, o que continua. */
function Column({
  title,
  icon,
  items
}: {
  title: string
  icon: 'lock' | 'check'
  items: string[]
}) {
  const palette = usePalette()
  return (
    <View style={[styles.col, { backgroundColor: palette.card }]}>
      <View style={styles.colHead}>
        <Icon name={icon} size={14} color={palette.muted} />
        <Text style={[styles.colTitle, { color: palette.muted }]}>{title}</Text>
      </View>
      {items.map((item) => (
        <Text
          key={item}
          style={[text(14.5, 'Regular', 1.35), { color: palette.ink }]}
        >
          {item}
        </Text>
      ))}
    </View>
  )
}

function Cell({ value, label }: { value: number | null; label: string }) {
  const palette = usePalette()
  return (
    <View
      style={{ flex: 1 }}
      accessible
      accessibilityLabel={`${value ?? 'sem dado'} ${label}`}
    >
      <View style={[styles.cell, { backgroundColor: palette.card }]}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.cellValue, { color: palette.ink }]}
        >
          {value === null ? '—' : value.toLocaleString('pt-BR')}
        </Text>
        <Text style={[text(12.5, 'Regular', 1.3), { color: palette.muted }]}>
          {label}
        </Text>
      </View>
    </View>
  )
}

/** Durante o teste: quanto falta, o que vem depois e onde assinar. */
function Trial({
  barName,
  plan,
  start,
  end
}: {
  barName: string
  plan: Plan
  start: Date | null
  end: Date
}) {
  const router = useRouter()
  const palette = usePalette()
  const press = usePressScale()
  const now = Date.now()
  const left = Math.max(1, Math.ceil((end.getTime() - now) / DAY))
  const share = start
    ? (now - start.getTime()) / (end.getTime() - start.getTime())
    : 0
  const until = end.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'long',
    timeZone: 'America/Sao_Paulo'
  })
  const name = PLAN_NAMES[plan]
  const steps = [
    ['Agora', `Tudo do ${name} liberado para o seu bar.`],
    [until, 'O teste acaba. Aí você escolhe o plano e assina aqui no app.']
  ]
  const muted = [text(15, 'Regular', 1.4), { color: palette.muted }]
  return (
    <View style={styles.trial}>
      <BarFront name={barName} plan={plan} height={200} />
      <View accessible accessibilityRole="header" style={{ marginTop: 12 }}>
        <Text style={[styles.trialTitle, { color: palette.ink }]}>
          {left === 1 ? 'FALTA 1 DIA' : `FALTAM ${left} DIAS`}
        </Text>
        <Text style={[styles.trialTitle, { color: palette.muted }]}>
          DE TESTE GRÁTIS
        </Text>
      </View>
      <View style={{ marginTop: 14, gap: 8 }}>
        <View style={[styles.track, { backgroundColor: palette.line }]}>
          <View
            style={[
              styles.fill,
              {
                backgroundColor: palette.ink,
                width: `${Math.min(1, Math.max(0.03, share)) * 100}%`
              }
            ]}
          />
        </View>
        <View style={styles.trackLabels}>
          <Text
            style={[text(14, 'Regular', 1.4), { color: palette.muted }]}
          >{`${name}, sem cartão`}</Text>
          <Text
            style={[text(14, 'Regular', 1.4), { color: palette.muted }]}
          >{`até ${until}`}</Text>
        </View>
      </View>
      <View style={{ marginTop: 20 }}>
        {steps.map(([when, what], index) => (
          <View key={when} style={styles.step}>
            <View style={styles.rail}>
              <View
                style={[
                  styles.dot,
                  { borderColor: palette.ink },
                  index === 0 && { backgroundColor: palette.ink }
                ]}
              />
              {index === 0 ? (
                <View
                  style={[styles.wire, { backgroundColor: palette.line }]}
                />
              ) : null}
            </View>
            <View accessible style={styles.stepText}>
              <Text style={[text(17, 'Bold', 1.35), { color: palette.ink }]}>
                {when}
              </Text>
              <Text style={muted}>{what}</Text>
            </View>
          </View>
        ))}
      </View>
      <Push />
      {SELLS_ON_SITE ? (
        <View
          accessible
          style={[styles.siteCard, { backgroundColor: palette.card }]}
        >
          <Text style={[text(17, 'Bold', 1.35), { color: palette.ink }]}>
            Quer assinar antes?
          </Text>
          <Text style={muted}>
            {'Pelo site já dá: entre em '}
            <Text style={[text(15, 'Bold', 1.4), { color: palette.ink }]}>
              onside.sh
            </Text>
            {
              ' com esta conta. No cartão, a cobrança só começa quando o teste acabar.'
            }
          </Text>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onPress={() =>
          router.push({ pathname: '/plano-do-teste', params: { atual: plan } })
        }
      >
        <Animated.View
          style={[styles.swap, { borderColor: palette.ink }, press.style]}
        >
          <Text style={[text(17, 'Bold', 1.2), { color: palette.ink }]}>
            Trocar o plano do teste
          </Text>
        </Animated.View>
      </Pressable>
    </View>
  )
}

/** A Apple confirmou a compra e o servidor ainda não: a tela relê até ele saber. */
function Confirming({ barName, plan }: { barName: string; plan: Plan }) {
  const palette = usePalette()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), CONFIRM_SLOW_MS)
    return () => clearTimeout(timer)
  }, [])
  return (
    <View style={styles.column} accessibilityLiveRegion="polite">
      <BarFront name={barName} plan={plan} height={200} />
      <PlanTitle lines={['Compra feita', 'ligando o seu bar']} />
      <Text
        style={[
          text(15, 'Regular', 1.4),
          { color: palette.muted, textAlign: 'center', marginTop: 12 }
        ]}
      >
        {slow
          ? 'Está demorando mais que o normal. A compra está guardada na Apple: pode sair desta tela, o bar volta ao mapa sozinho.'
          : 'A Apple confirmou. Em alguns segundos o bar volta ao mapa.'}
      </Text>
    </View>
  )
}

/**
 * O bar fora do ar (WEB-357): teste vencido, assinatura encerrada ou e-mail que
 * já usou o teste. É o desenho do paywall, para onde ele não abre.
 */
function Ended({
  barName,
  noTrial,
  choice,
  indicated,
  opening,
  onPick,
  onBuy
}: {
  barName: string
  /** Sem assinatura: o e-mail já tinha usado o teste do cadastro. */
  noTrial: boolean
  choice: Plan
  indicated: Plan
  opening: boolean
  onPick: (plan: Plan) => void
  onBuy: () => void
}) {
  const palette = usePalette()
  const cost = usePlanPrices()(choice)
  return (
    <View style={styles.column}>
      <PlanOffer
        barName={barName}
        title={['Coloque seu bar', noTrial ? 'no mapa' : 'de volta no mapa']}
        plan={choice}
        indicated={indicated}
        onPick={onPick}
        frontHeight={124}
      />
      <View style={{ marginTop: 18 }}>
        <PillButton
          label={opening ? 'Abrindo…' : `Assinar o ${PLAN_NAMES[choice]}`}
          busy={opening}
          onPress={onBuy}
        />
      </View>
      <Text style={[styles.fine, { color: palette.muted }]}>
        {`${cost.list ? `Preço de fundador: R$ ${cost.now} por mês em vez de R$ ${cost.list}.` : `R$ ${cost.now} por mês.`}\n${noTrial ? 'O teste grátis já foi usado neste e-mail.' : 'Jogos, fotos e avaliações continuam guardados.'}`}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  // Sobe 14: o desenho já tem respiro em cima do ícone.
  column: {
    flexGrow: 1,
    marginTop: -14,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center'
  },
  fine: {
    ...text(13, 'Regular', 1.5),
    textAlign: 'center',
    marginTop: 14
  },
  kv: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 2 },
  kvRow: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8
  },
  calm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 4,
    paddingTop: 16
  },
  pair: { flexDirection: 'row', gap: 10, marginTop: 12 },
  pairRow: { flexDirection: 'row', gap: 8 },
  col: { flex: 1, borderRadius: 20, padding: 14, gap: 4 },
  colHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4
  },
  colTitle: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12,
    letterSpacing: 1.1
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  // Sobe 14: o desenho já tem respiro em cima do ícone.
  trial: {
    flexGrow: 1,
    marginTop: -14,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center'
  },
  // 35 pt em 42 de altura: a margem negativa tira a folga da Anton.
  trialTitle: {
    fontFamily: 'Anton',
    fontSize: 35,
    textAlign: 'center',
    marginVertical: -5.3
  },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  trackLabels: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 12
  },
  step: { flexDirection: 'row', gap: 14 },
  rail: { width: 20, alignItems: 'center', paddingTop: 5 },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2.2 },
  wire: { flex: 1, width: 2.2, marginBottom: -5 },
  stepText: { flex: 1, gap: 2, paddingBottom: 16 },
  siteCard: { borderRadius: 20, padding: 16, paddingHorizontal: 18, gap: 3 },
  swap: {
    minHeight: 56,
    marginTop: 14,
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cell: { flex: 1, borderRadius: 18, padding: 12, gap: 2 },
  cellValue: {
    fontFamily: 'Anton',
    fontSize: 34,
    marginVertical: -8.2,
    marginBottom: 2
  }
})
