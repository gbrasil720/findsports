import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { BarFront } from '@/components/bar-front'
import { Push } from '@/components/layout'
import { EASE, haptic } from '@/components/motion'
import { PlanMedal } from '@/components/plan-medal'
import { usePalette } from '@/components/theme'
import {
  ACID,
  DISPLAY_FONT_SCALE,
  Icon,
  INK,
  Text,
  text
} from '@/components/ui'
import { PLAN_NAMES, type Plan, usePlanPrices } from '@/lib/owner'

/*
 * O corpo do paywall aprovado (dono, 17/12/2026), nativo: o bar enche conforme
 * o plano, a lista diz o que ele libera e as três fichas trocam. É o mesmo
 * desenho de `superwall/paywalls/fim-do-teste`: mudou lá, muda aqui. Usam: o
 * plano do teste (`app/plano-do-teste.tsx`) e o teste vencido
 * (`app/(bar)/(menu)/plano.tsx`).
 */

const PLANS: Plan[] = ['starter', 'pro', 'elite']

/* O catálogo é apps/web/src/lib/plan-catalog.ts: mudou lá, muda aqui. */
const FEATURES: [string, Plan[]][] = [
  ['WhatsApp e rota', ['starter', 'pro', 'elite']],
  ['Destaque na busca', ['pro', 'elite']],
  ['Cardápio e fotos', ['pro', 'elite']],
  ['Lista de quem vai', ['elite']]
]

/** As duas linhas do título em Anton, a segunda apagada. */
export function PlanTitle({ lines }: { lines: [string, string] }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityRole="header" style={{ marginTop: 12 }}>
      {lines.map((line, index) => (
        <Text
          key={line}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.title,
            { color: index === 0 ? palette.ink : palette.muted }
          ]}
        >
          {line}
        </Text>
      ))}
    </View>
  )
}

export function PlanOffer({
  barName,
  title,
  plan,
  indicated,
  onPick,
  frontHeight = 200
}: {
  barName: string
  title: [string, string]
  plan: Plan
  /** O que a rotina do bar indica: leva a etiqueta em cima da ficha. */
  indicated: Plan
  onPick: (plan: Plan) => void
  /** Menor na tela com a barra de abas, para o botão caber acima dela. */
  frontHeight?: number
}) {
  const palette = usePalette()
  const price = usePlanPrices()
  return (
    <>
      <BarFront name={barName} plan={plan} height={frontHeight} />
      <PlanTitle lines={title} />
      <View style={[styles.features, { backgroundColor: palette.card }]}>
        <View accessible style={styles.feature}>
          <Text style={[text(15, 'Regular', 1.3), { color: palette.ink }]}>
            Jogos por mês
          </Text>
          <Text style={[text(15, 'SemiBold', 1.3), { color: palette.ink }]}>
            {plan === 'starter' ? '5' : 'Sem limite'}
          </Text>
        </View>
        {FEATURES.map(([label, plans]) => {
          const on = plans.includes(plan)
          const color = on ? palette.ink : palette.muted
          return (
            <View
              key={label}
              accessible
              accessibilityLabel={`${label}: ${on ? 'incluído' : 'não vem neste plano'}`}
              style={[
                styles.feature,
                { borderTopWidth: 1, borderTopColor: palette.line }
              ]}
            >
              <Text style={[text(15, 'Regular', 1.3), { color }]}>{label}</Text>
              <Icon name={on ? 'check' : 'lock'} size={18} color={color} />
            </View>
          )
        })}
      </View>
      <Push />
      <View accessibilityRole="radiogroup" style={styles.plans}>
        {PLANS.map((id) => (
          <Chip
            key={id}
            plan={id}
            price={price(id).now}
            on={id === plan}
            indicated={id === indicated}
            onPress={() => {
              haptic.select()
              onPick(id)
            }}
          />
        ))}
      </View>
    </>
  )
}

/** A ficha do plano: escolhida, sobe 6 pt e troca para tinta (papel no escuro). */
function Chip({
  plan,
  price,
  on,
  indicated,
  onPress
}: {
  plan: Plan
  price: number
  on: boolean
  indicated: boolean
  onPress: () => void
}) {
  const palette = usePalette()
  const reduced = useReducedMotion()
  const lift = useSharedValue(on ? 1 : 0)
  useEffect(() => {
    lift.set(
      reduced
        ? on
          ? 1
          : 0
        : withTiming(on ? 1 : 0, { duration: 220, easing: EASE })
    )
  }, [on, reduced, lift])
  const move = useAnimatedStyle(() => ({
    transform: [{ translateY: -6 * lift.get() }]
  }))
  const chosen = useAnimatedStyle(() => ({ opacity: lift.get() }))
  const color = on ? palette.bg : palette.muted
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${PLAN_NAMES[plan]}, R$ ${price} por mês${indicated ? ', indicado pela sua rotina' : ''}`}
      onPress={onPress}
      style={{ flex: 1 }}
    >
      <Animated.View style={move}>
        <View style={[styles.chip, { backgroundColor: palette.card }]}>
          <Animated.View style={[StyleSheet.absoluteFill, chosen]}>
            <View style={[styles.chipDrop]} />
            <View style={[styles.chipFace, { backgroundColor: palette.ink }]} />
          </Animated.View>
          <View style={[styles.chipMedal, !on && { opacity: 0.35 }]}>
            <PlanMedal plan={plan} size={28} />
          </View>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[text(14, 'SemiBold', 1.2), { color }]}
          >
            {PLAN_NAMES[plan]}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.chipPrice, { color }]}
          >
            <Text style={{ fontSize: 14 }}>R$ </Text>
            {price}
          </Text>
        </View>
        {indicated ? (
          <View style={styles.badge}>
            <Text
              maxFontSizeMultiplier={1}
              numberOfLines={1}
              style={styles.badgeText}
            >
              INDICADO
            </Text>
          </View>
        ) : null}
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  // 34 pt em 41 de altura: a margem negativa tira a folga da Anton.
  title: {
    fontFamily: 'Anton',
    fontSize: 34,
    textAlign: 'center',
    textTransform: 'uppercase',
    marginVertical: -5
  },
  features: {
    marginTop: 18,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 2
  },
  feature: {
    minHeight: 37,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12
  },
  // Em cima, a folga da ficha que sobe e da etiqueta.
  plans: { flexDirection: 'row', gap: 8, marginTop: 28 },
  chip: {
    height: 74,
    borderRadius: 18,
    justifyContent: 'flex-end',
    paddingLeft: 12,
    paddingRight: 8,
    paddingBottom: 9
  },
  chipFace: { ...StyleSheet.absoluteFill, borderRadius: 18 },
  chipDrop: {
    ...StyleSheet.absoluteFill,
    top: 4,
    bottom: -4,
    borderRadius: 18,
    backgroundColor: '#8a8984'
  },
  chipMedal: { position: 'absolute', top: 7, right: 7 },
  chipPrice: { fontFamily: 'Anton', fontSize: 25, marginVertical: -4.5 },
  badge: {
    position: 'absolute',
    top: -11,
    alignSelf: 'center',
    height: 21,
    justifyContent: 'center',
    paddingHorizontal: 7,
    borderRadius: 5,
    backgroundColor: ACID
  },
  badgeText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6,
    color: INK
  }
})
