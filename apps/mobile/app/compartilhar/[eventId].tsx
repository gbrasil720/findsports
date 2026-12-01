import {
  type ShareCardFont,
  type ShareCardKind,
  type ShareCardOptions,
  type ShareCardPalette,
  shareCardImagePath
} from '@findsports_oficial/db/share-card'
import { useMutation, useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { File, Paths } from 'expo-file-system'
import { useLocalSearchParams, useRouter } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { type ReactNode, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import { haptic } from '@/components/motion'
import { ACID, errorMessage, Icon, INK, Text, text } from '@/components/ui'
import { env } from '@/lib/env'
import { trpc } from '@/lib/trpc'

/*
 * "Compartilhar jogo" (canvas de 01/12/2026, molde do post do Instagram): a
 * folha escura com o cartão gerado no servidor (`/api/share/card.png`, o
 * mesmo do web e da prévia do WhatsApp), as escolhas e para onde mandar.
 * Stories, feed, TikTok e Status abrem a folha do sistema com a imagem (o
 * atalho direto dos Stories pede o App ID da Meta); o link vai copiado.
 */

const PAPER = '#f1eee6'
const RAISED = '#1c1c18'
const WELL = '#26261f'
const LINE = '#34342d'
const MUTED = '#aaa9a4'

const KINDS: { id: ShareCardKind; label: string }[] = [
  { id: 'jogo', label: 'Jogo' },
  { id: 'bar', label: 'Bar' },
  { id: 'oferta', label: 'Oferta' }
]
const PALETTES: { id: ShareCardPalette; label: string; color?: string }[] = [
  { id: 'noite', label: 'Noite', color: INK },
  { id: 'dia', label: 'Dia', color: PAPER },
  { id: 'foto', label: 'Foto' }
]
const FONTS: { id: ShareCardFont; label: string; family: string }[] = [
  { id: 'anton', label: 'ANTON', family: 'Anton' },
  { id: 'archivo', label: 'Archivo', family: 'Archivo-Bold' },
  { id: 'mono', label: 'Mono', family: 'GeistMono-SemiBold' }
]

const server = env.EXPO_PUBLIC_SERVER_URL.replace(/\/$/, '')

export default function CompartilharJogo() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const sheet = useQuery(
    trpc.share.sheet.queryOptions({ eventId: eventId ?? '' })
  )
  const createLink = useMutation(trpc.share.createLink.mutationOptions())
  const [kind, setKind] = useState<ShareCardKind>('jogo')
  const [palette, setPalette] = useState<ShareCardPalette>('noite')
  const [font, setFont] = useState<ShareCardFont>('anton')
  const [call, setCall] = useState(0)
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [showGoing, setShowGoing] = useState(true)
  const [format, setFormat] = useState<'feed' | 'story'>('feed')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const data = sheet.data
  const role = data?.role ?? 'fan'
  const options: ShareCardOptions = {
    kind,
    palette,
    font,
    call,
    role,
    photoId,
    showGoing
  }
  const imageUrl = `${server}${shareCardImagePath(eventId ?? '', options, format)}`

  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/explore')

  async function link() {
    if (!data) throw new Error('Sem dados')
    if (!data.signedIn) return `${server}${data.path}?jogo=${eventId}`
    const created = await createLink.mutateAsync({
      eventId: eventId ?? '',
      kind,
      palette,
      font,
      call,
      photoId,
      showGoing
    })
    return `${server}${created.path}`
  }

  const when = data?.when.replace(' · ', ' às ').toLowerCase() ?? ''
  const message = (url: string) =>
    role === 'bar'
      ? `${data?.title}, ${when}, aqui no ${data?.barName}. Marque presença na Onside: ${url}`
      : `Vou ver ${data?.title} no ${data?.barName}, ${when}. Bora? Marque presença na Onside: ${url}`

  async function act(id: string, run: () => Promise<void>) {
    setBusy(id)
    setNote(null)
    try {
      await run()
    } catch (error) {
      haptic.error()
      setNote(errorMessage(error, 'Não deu para compartilhar. Tente de novo.'))
    } finally {
      setBusy(null)
    }
  }

  /** A imagem para a folha do sistema (Instagram, TikTok, Status). */
  const shareImage = (id: string, hint: string) =>
    act(id, async () => {
      const url = await link()
      await Clipboard.setStringAsync(url)
      const file = await File.downloadFileAsync(
        imageUrl,
        new File(Paths.cache, `onside-${format}.png`),
        { idempotent: true }
      )
      setNote(`Link copiado. ${hint}`)
      await Sharing.shareAsync(file.uri, {
        mimeType: 'image/png',
        UTI: 'public.png',
        dialogTitle: 'Compartilhar o cartão'
      })
    })

  const dests: {
    id: string
    label: string
    bg?: string
    icon: ReactNode
    run: () => void
  }[] = [
    {
      id: 'copiar',
      label: 'Copiar link',
      icon: <Icon name="link" size={24} color={PAPER} accent={ACID} />,
      run: () =>
        act('copiar', async () => {
          await Clipboard.setStringAsync(await link())
          haptic.success()
          setNote('Link copiado')
        })
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      bg: '#25d366',
      icon: <Icon name="whatsapp" size={26} color="#fff" accent="#25d366" />,
      run: () =>
        act('whatsapp', async () => {
          const text = encodeURIComponent(message(await link()))
          const app = `whatsapp://send?text=${text}`
          if (await Linking.canOpenURL(app)) await Linking.openURL(app)
          else await Linking.openURL(`https://wa.me/?text=${text}`)
        })
    },
    {
      id: 'stories',
      label: 'Stories',
      bg: '#e1306c',
      icon: <InstagramGlyph />,
      run: () =>
        shareImage(
          'stories',
          'Escolha o Instagram e cole o link no adesivo do story.'
        )
    },
    {
      id: 'feed',
      label: 'Feed',
      bg: '#833ab4',
      icon: <GridGlyph />,
      run: () => shareImage('feed', 'Escolha o Instagram e poste no feed.')
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      bg: '#000',
      icon: <TikTokGlyph />,
      run: () => shareImage('tiktok', 'Escolha o TikTok.')
    },
    {
      id: 'status',
      label: 'Status',
      bg: '#1fa855',
      icon: <StatusGlyph />,
      run: () => shareImage('status', 'Escolha o WhatsApp e poste no status.')
    },
    {
      id: 'mais',
      label: 'Mais',
      icon: <MoreGlyph />,
      run: () =>
        act('mais', async () => {
          const url = await link()
          await Share.share({ message: message(url), url })
        })
    }
  ]

  const ratio = format === 'feed' ? 4 / 5 : 9 / 16
  const cardWidth = format === 'feed' ? 250 : 200

  // O ScrollView é filho direto da tela (folha `formSheet`): dentro de uma
  // View o react-native-screens mede pelo caminho antigo e o conteúdo some.
  // Os destinos ficam presos embaixo, por cima.
  return (
    <>
      <ScrollView
        style={styles.root}
        contentContainerStyle={{ paddingBottom: insets.bottom + 150 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.head}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.kicker} numberOfLines={1}>
              {data ? `${data.title} · ${data.when}` : 'Carregando…'}
            </Text>
            <Text style={styles.title}>
              {role === 'bar' ? 'DIVULGUE O ' : 'CHAME A '}
              <Text style={[styles.title, { color: ACID }]}>
                {role === 'bar' ? 'JOGO' : 'GALERA'}
              </Text>
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fechar"
            onPress={close}
            style={styles.close}
          >
            <Icon name="close" size={18} color={PAPER} />
          </Pressable>
        </View>

        {sheet.isError ? (
          <Text style={[styles.note, { paddingHorizontal: 20 }]}>
            {errorMessage(sheet.error, 'Não deu para abrir este jogo.')}
          </Text>
        ) : null}

        <View style={styles.stage}>
          <View style={[styles.card, { width: cardWidth, aspectRatio: ratio }]}>
            {data ? (
              <Image
                source={{ uri: imageUrl }}
                style={StyleSheet.absoluteFill}
                onLoadStart={() => setLoading(true)}
                onLoadEnd={() => setLoading(false)}
                accessibilityLabel={`Cartão de ${data.title}`}
              />
            ) : null}
            {loading || !data ? (
              <ActivityIndicator style={styles.spin} color={ACID} />
            ) : null}
          </View>
        </View>

        <View style={styles.controls}>
          <Segmented
            items={KINDS.filter(
              (item) => item.id !== 'oferta' || data?.hasOffer || role === 'bar'
            ).map((item) => ({
              key: item.id,
              label: item.label,
              on: kind === item.id,
              disabled: item.id === 'oferta' && !data?.hasOffer,
              onPress: () => setKind(item.id)
            }))}
          />

          <Label>FUNDO</Label>
          <View style={styles.row}>
            {PALETTES.map((item) => {
              const photo = data?.photos[0]?.url
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: palette === item.id }}
                  onPress={() => setPalette(item.id)}
                  style={[
                    styles.swatch,
                    { backgroundColor: item.color ?? LINE },
                    palette === item.id && styles.on
                  ]}
                >
                  {!item.color && photo ? (
                    <Image
                      source={{ uri: photo }}
                      style={[StyleSheet.absoluteFill, { borderRadius: 22 }]}
                    />
                  ) : null}
                </Pressable>
              )
            })}
          </View>

          <Label>FONTE DO TÍTULO</Label>
          <Segmented
            items={FONTS.map((item) => ({
              key: item.id,
              label: item.label,
              family: item.family,
              on: font === item.id,
              onPress: () => setFont(item.id)
            }))}
          />

          <Label>CHAMADA DA FAIXA</Label>
          <View style={styles.wrap}>
            {(data?.calls ?? []).map((label, index) => (
              <Chip
                key={label}
                label={label}
                on={call === index}
                onPress={() => setCall(index)}
              />
            ))}
          </View>

          {data && data.photos.length > 1 ? (
            <>
              <Label>FOTO DO BAR</Label>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.row}>
                  {data.photos.map((photo, index) => (
                    <Pressable
                      key={photo.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Foto ${index + 1}`}
                      onPress={() => setPhotoId(photo.id)}
                      style={[
                        styles.photo,
                        (photoId === photo.id || (!photoId && index === 0)) &&
                          styles.on
                      ]}
                    >
                      <Image
                        source={{ uri: photo.url }}
                        style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
                      />
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            </>
          ) : null}

          <Label>FORMATO</Label>
          <Segmented
            items={[
              {
                key: 'feed',
                label: 'Feed 4:5',
                on: format === 'feed',
                onPress: () => setFormat('feed')
              },
              {
                key: 'story',
                label: 'Story 9:16',
                on: format === 'story',
                onPress: () => setFormat('story')
              }
            ]}
          />
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: showGoing }}
            onPress={() => setShowGoing(!showGoing)}
            style={styles.toggleRow}
          >
            <Text style={[text(15), { color: PAPER }]}>
              Mostrar quantos vão
            </Text>
            <View
              style={[
                styles.toggle,
                { backgroundColor: showGoing ? ACID : LINE }
              ]}
            >
              <View
                style={[
                  styles.knob,
                  {
                    backgroundColor: showGoing ? INK : PAPER,
                    transform: [{ translateX: showGoing ? 18 : 0 }]
                  }
                ]}
              />
            </View>
          </Pressable>
        </View>
      </ScrollView>

      <View style={[styles.dests, { paddingBottom: insets.bottom + 12 }]}>
        {note ? <Text style={styles.note}>{note}</Text> : null}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, gap: 4 }}
        >
          {dests.map((dest) => (
            <Pressable
              key={dest.id}
              accessibilityRole="button"
              accessibilityLabel={dest.label}
              disabled={!data || busy !== null}
              onPress={dest.run}
              style={styles.dest}
            >
              <View
                style={[
                  styles.destIcon,
                  dest.bg ? { backgroundColor: dest.bg } : null
                ]}
              >
                {busy === dest.id ? (
                  <ActivityIndicator color={PAPER} />
                ) : (
                  dest.icon
                )}
              </View>
              <Text style={styles.destLabel} numberOfLines={2}>
                {dest.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </>
  )
}

function Label({ children }: { children: string }) {
  return <Text style={styles.label}>{children}</Text>
}

function Chip({
  label,
  on,
  onPress
}: {
  label: string
  on: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.chip, on && { backgroundColor: PAPER }]}
    >
      <Text style={[text(14, 'SemiBold', 1.2), { color: on ? INK : PAPER }]}>
        {label}
      </Text>
    </Pressable>
  )
}

function Segmented({
  items
}: {
  items: {
    key: string
    label: string
    on: boolean
    disabled?: boolean
    family?: string
    onPress: () => void
  }[]
}) {
  return (
    <View style={styles.seg}>
      {items.map((item) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          accessibilityState={{ selected: item.on, disabled: item.disabled }}
          disabled={item.disabled}
          onPress={item.onPress}
          style={[
            styles.segItem,
            item.on && { backgroundColor: PAPER },
            item.disabled && { opacity: 0.4 }
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              text(14.5, 'SemiBold', 1.2),
              { color: item.on ? INK : '#c9c7c0' },
              item.family ? { fontFamily: item.family } : null
            ]}
          >
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

function InstagramGlyph() {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Rect
        x={3}
        y={3}
        width={18}
        height={18}
        rx={5.5}
        fill="#fff"
        opacity={0.3}
      />
      <Path
        fillRule="evenodd"
        d="M12 7.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6zm0 2.3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"
        fill="#fff"
      />
      <Circle cx={17.2} cy={6.8} r={1.3} fill="#fff" />
    </Svg>
  )
}
function GridGlyph() {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Rect
        x={3}
        y={3}
        width={18}
        height={18}
        rx={4}
        fill="#fff"
        opacity={0.3}
      />
      <Rect x={5.5} y={5.5} width={5.5} height={5.5} rx={1.2} fill="#fff" />
      <Rect x={13} y={5.5} width={5.5} height={5.5} rx={1.2} fill="#fff" />
      <Rect x={5.5} y={13} width={5.5} height={5.5} rx={1.2} fill="#fff" />
      <Rect x={13} y={13} width={5.5} height={5.5} rx={1.2} fill="#fff" />
    </Svg>
  )
}
function TikTokGlyph() {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Path
        d="M13.2 3h3c.3 2.2 1.8 3.8 4 4v3.1a7 7 0 0 1-4-1.3v6.7a5.6 5.6 0 1 1-5.6-5.6c.3 0 .6 0 .9.1v3.2a2.5 2.5 0 1 0 1.7 2.3z"
        fill="#fff"
      />
    </Svg>
  )
}
function StatusGlyph() {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Circle
        cx={12}
        cy={12}
        r={8.5}
        fill="none"
        stroke="#fff"
        strokeWidth={2.4}
        strokeDasharray="4 2.6"
      />
      <Circle cx={12} cy={12} r={4} fill="#fff" />
    </Svg>
  )
}
function MoreGlyph() {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Circle cx={5.5} cy={12} r={2.2} fill={PAPER} opacity={0.35} />
      <Circle cx={12} cy={12} r={2.2} fill={PAPER} />
      <Circle cx={18.5} cy={12} r={2.2} fill={ACID} />
    </Svg>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 22
  },
  kicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    letterSpacing: 0.9,
    color: MUTED,
    textTransform: 'uppercase'
  },
  title: {
    fontFamily: 'Anton',
    fontSize: 30,
    color: PAPER,
    // Anton: altura natural da fonte, senão o iOS corta o topo.
    lineHeight: 45,
    marginVertical: -7
  },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: WELL,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stage: { alignItems: 'center', paddingTop: 18, paddingBottom: 6 },
  card: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: RAISED
  },
  spin: { position: 'absolute', right: 12, bottom: 12 },
  controls: { paddingHorizontal: 16, paddingTop: 16, gap: 10 },
  label: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    letterSpacing: 0.9,
    color: MUTED,
    marginTop: 8
  },
  seg: {
    flexDirection: 'row',
    gap: 2,
    padding: 4,
    borderRadius: 999,
    backgroundColor: WELL
  },
  segItem: {
    flex: 1,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center'
  },
  row: { flexDirection: 'row', gap: 12, paddingVertical: 3, paddingLeft: 3 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  swatch: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: 'rgba(241,238,230,0.25)'
  },
  photo: { width: 60, height: 60, borderRadius: 14, backgroundColor: LINE },
  on: { borderWidth: 2.5, borderColor: ACID },
  chip: {
    height: 36,
    paddingHorizontal: 15,
    borderRadius: 999,
    backgroundColor: WELL,
    justifyContent: 'center'
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    marginTop: 4
  },
  toggle: { width: 46, height: 28, borderRadius: 14, padding: 3 },
  knob: { width: 22, height: 22, borderRadius: 11 },
  dests: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    borderTopColor: LINE,
    backgroundColor: INK,
    paddingTop: 12,
    gap: 8
  },
  note: { ...text(13, 'Regular', 1.35), color: MUTED, paddingHorizontal: 20 },
  dest: { width: 70, alignItems: 'center', gap: 7 },
  destIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: WELL,
    alignItems: 'center',
    justifyContent: 'center'
  },
  destLabel: {
    ...text(12.5, 'Regular', 1.2),
    color: PAPER,
    textAlign: 'center'
  }
})
