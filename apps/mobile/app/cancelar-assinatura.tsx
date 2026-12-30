import { useQuery } from '@tanstack/react-query'
import { ScrollView, StyleSheet, View } from 'react-native'
import { ObTitle } from '@/components/ob-frame'
import { usePalette } from '@/components/theme'
import { PillButton, Text, text } from '@/components/ui'
import { openStoreSubscriptions } from '@/lib/app-store'
import { trpc } from '@/lib/trpc'

/*
 * "Antes de excluir, cancele" (WEB-521): com assinatura da App Store em vigor o
 * servidor recusa a exclusão (`APP_STORE_SUBSCRIPTION`), porque só a pessoa
 * cancela na Apple. A exclusão libera quando o período pago acaba.
 */

const STEPS = [
  'Abra as suas assinaturas no iPhone.',
  'Toque em Onside e em Cancelar assinatura.',
  'Quando o período pago acabar, volte aqui e exclua a conta.'
]

export default function CancelFirst() {
  const palette = usePalette()
  const check = useQuery(trpc.pub.getAccountDeletionEligibility.queryOptions())
  const until = check.data?.appStore?.until
  const day = until
    ? new Date(until).toLocaleDateString('pt-BR', {
        day: 'numeric',
        month: 'long',
        timeZone: 'America/Sao_Paulo'
      })
    : null
  const body = [text(16, 'Regular', 1.45), { color: palette.muted }]
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.bg }}
      contentContainerStyle={styles.body}
    >
      <ObTitle plain="Antes de excluir," hot="cancele" size={34} breakLine />
      <Text style={body}>
        {`Sua assinatura é pela App Store${day ? ` e vale até ${day}` : ''}. Só você consegue cancelar, e a Apple seguiria cobrando com a conta excluída.`}
      </Text>
      <View style={{ gap: 14 }}>
        {STEPS.map((step, index) => (
          <View key={step} accessible style={styles.step}>
            <View style={[styles.number, { borderColor: palette.ink }]}>
              <Text style={[text(15, 'Bold', 1.2), { color: palette.ink }]}>
                {index + 1}
              </Text>
            </View>
            <Text
              style={[
                text(16, 'Regular', 1.4),
                { color: palette.ink, flex: 1, paddingTop: 3 }
              ]}
            >
              {step}
            </Text>
          </View>
        ))}
      </View>
      <PillButton label="Abrir assinaturas" onPress={openStoreSubscriptions} />
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  body: { padding: 20, paddingTop: 30, paddingBottom: 40, gap: 20 },
  step: { flexDirection: 'row', gap: 12 },
  number: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
