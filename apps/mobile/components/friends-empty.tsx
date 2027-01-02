import type { ReactNode } from 'react'
import { Pressable, Share, StyleSheet, View } from 'react-native'
import { INK_ON_DARK, usePalette } from '@/components/theme'
import { ACID, Icon, INK, PAPER, PillButton, Text, text } from '@/components/ui'
import { inviteMessage, inviteUrl } from '@/lib/invite'

/*
 * As peças dos vazios de Amigos, da busca de amigos e do convite que não vale
 * mais (canvas "App · Vazios de Amigos, Perfil e Convite", opções A, dono em
 * 07/12/2026): o convite em destaque, os outros jeitos de achar alguém e a
 * nota tracejada do que aparece ali depois.
 */

export const shareInvite = (code: string) =>
  Share.share({ message: inviteMessage(code) }).catch(() => {})

/** O cartão de tinta com o código e "Compartilhar convite". */
export function InviteCard({ code }: { code: string | undefined }) {
  const palette = usePalette()
  return (
    <View style={[styles.invite, styles.dark, palette.dark && INK_ON_DARK]}>
      <Text style={[styles.eyebrow, { color: ACID }]}>CONVIDE A TURMA</Text>
      <Text style={[styles.inviteTitle, { color: PAPER }]}>
        Assistir é melhor com quem vai junto
      </Text>
      <Text style={[text(15, 'Regular', 1.45), { color: '#c9c7c0' }]}>
        Vocês veem quem vai a cada transmissão, marcam presença juntos e
        disputam o duelo do mês.
      </Text>
      <View style={styles.codeRow}>
        <Text style={styles.code}>{code ?? ' '}</Text>
        {code ? (
          <Text
            numberOfLines={1}
            style={[text(12, 'Regular'), styles.url, { color: '#aaa9a4' }]}
          >
            {inviteUrl(code).replace(/^https?:\/\/(www\.)?/, '')}
          </Text>
        ) : null}
      </View>
      <PillButton
        label="Compartilhar convite"
        leading="share"
        edge="#7f9a12"
        disabled={!code}
        onPress={() => code && shareInvite(code)}
      />
    </View>
  )
}

export type Way = {
  icon: 'qr' | 'people' | 'search'
  title: string
  sub: string
  onPress: () => void
}

/** "Da sua agenda", "Buscar": uma linha por jeito de achar alguém. */
export function Ways({ items }: { items: Way[] }) {
  const palette = usePalette()
  return (
    <View
      style={[
        styles.box,
        { backgroundColor: palette.card, shadowColor: palette.drop }
      ]}
    >
      {items.map((way, index) => (
        <Pressable
          key={way.title}
          accessibilityRole="button"
          onPress={way.onPress}
          style={({ pressed }) => [
            styles.way,
            index > 0 && { borderTopWidth: 1, borderTopColor: palette.line },
            pressed && { opacity: 0.7 }
          ]}
        >
          <Icon
            name={way.icon}
            size={22}
            color={palette.ink}
            accent={palette.ink}
          />
          <View style={{ flex: 1 }}>
            <Text style={[text(16, 'Bold', 1.25), { color: palette.ink }]}>
              {way.title}
            </Text>
            <Text style={[text(13, 'Regular', 1.3), { color: palette.muted }]}>
              {way.sub}
            </Text>
          </View>
          <Icon name="next" size={13} color={palette.muted} />
        </Pressable>
      ))}
    </View>
  )
}

/** A nota tracejada: o que vai aparecer neste lugar. */
export function DashedNote({
  title,
  children,
  icon
}: {
  title?: string
  children: ReactNode
  icon?: 'ranking' | 'bar'
}) {
  const palette = usePalette()
  return (
    <View style={[styles.dashed, { borderColor: palette.dash }]}>
      {icon ? <Icon name={icon} size={26} color={palette.muted} /> : null}
      <Text
        style={[text(14, 'Regular', 1.45), { color: palette.muted, flex: 1 }]}
      >
        {title ? (
          <Text style={[text(14, 'Bold', 1.45), { color: palette.ink }]}>
            {`${title} `}
          </Text>
        ) : null}
        {children}
      </Text>
    </View>
  )
}

/** "OUTROS JEITOS": o rótulo em mono acima de um bloco. */
export function MonoLabel({ children }: { children: string }) {
  const palette = usePalette()
  return (
    <Text style={[styles.eyebrow, { color: palette.muted, marginBottom: -4 }]}>
      {children.toLocaleUpperCase('pt-BR')}
    </Text>
  )
}

const styles = StyleSheet.create({
  // Os cards do canvas: cantos de 22 a 26 e a sombra dura só para baixo.
  invite: { padding: 20, gap: 12, borderRadius: 26 },
  dark: {
    backgroundColor: INK,
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  box: {
    borderRadius: 22,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  eyebrow: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.88
  },
  // Anton 28: margem negativa no lugar do entrelinha curto.
  inviteTitle: {
    fontFamily: 'Anton',
    fontSize: 28,
    lineHeight: 42,
    marginVertical: -6,
    textTransform: 'uppercase'
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 12,
    // Tracejada de um lado só não aparece no iOS: linha cheia.
    borderTopWidth: 1,
    borderTopColor: '#34342d',
    paddingTop: 12
  },
  code: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 22,
    letterSpacing: 3,
    color: ACID
  },
  url: { flex: 1, textAlign: 'right' },
  way: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 16
  },
  dashed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 14
  }
})

/** O cartão de tinta e o cartão claro dos vazios, para as outras telas. */
export const emptyCard = { dark: styles.dark, box: styles.box }
