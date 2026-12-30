import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { ScrollView, StyleSheet, View } from 'react-native'
import { ObTitle } from '@/components/ob-frame'
import { usePalette } from '@/components/theme'
import { PillButton, Text, text } from '@/components/ui'
import { openStoreSubscriptions } from '@/lib/app-store'
import { trpc } from '@/lib/trpc'

/*
 * "Antes de excluir, cancele" (WEB-521): com assinatura da App Store em vigor o
 * servidor recusa a exclusão (`APP_STORE_SUBSCRIPTION`), porque só a pessoa
 * cancela na Apple. Cancelada, a exclusão libera assim que a Apple avisa.
 */

const STEPS = [
  'Abra as suas assinaturas no iPhone.',
  'Toque em Onside e em Cancelar assinatura.',
  'Volte aqui e exclua a conta. A Apple pode levar um minuto para avisar.'
]

export default function CancelFirst() {
  const palette = usePalette()
  const router = useRouter()
  const check = useQuery({
    ...trpc.pub.getAccountDeletionEligibility.queryOptions(),
    staleTime: 0,
    // O aviso da Apple chega com a tela aberta.
    refetchInterval: (query) =>
      query.state.data?.appStore?.renews ? 5_000 : false
  })
  const until = check.data?.appStore?.until
  const day = until
    ? new Date(until).toLocaleDateString('pt-BR', {
        day: 'numeric',
        month: 'long',
        timeZone: 'America/Sao_Paulo'
      })
    : null
  const body = [text(16, 'Regular', 1.45), { color: palette.muted }]
  // Cancelada: volta às Configurações, que pedem a confirmação de sempre.
  if (check.data && !check.data.appStore?.renews)
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: palette.bg }}
        contentContainerStyle={styles.body}
      >
        <ObTitle plain="Assinatura" hot="cancelada" size={34} breakLine />
        <Text style={body}>
          {`A Apple não cobra mais, e já dá para excluir a conta.${day ? ` O período pago até ${day} se perde.` : ''}`}
        </Text>
        <PillButton label="Voltar" onPress={() => router.back()} />
      </ScrollView>
    )
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.bg }}
      contentContainerStyle={styles.body}
    >
      <ObTitle plain="Antes de excluir," hot="cancele" size={34} breakLine />
      <Text style={body}>
        {`Sua assinatura é pela App Store${day ? ` e renova em ${day}` : ''}. Só você consegue cancelar, e a Apple seguiria cobrando com a conta excluída.`}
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
