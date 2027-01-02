import { useQuery } from '@tanstack/react-query'
import {
  Redirect,
  useGlobalSearchParams,
  usePathname,
  useRouter
} from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { alertFailure } from '@/components/bar-owner'
import { BarTour, useBarGuide, useBarTourAsk } from '@/components/bar-tour'
import { initials } from '@/components/explore'
import { BarOnCover, useLayout } from '@/components/layout'
import { SideNav } from '@/components/side-nav'
import { useSoon } from '@/components/soon'
import type { MenuItem } from '@/components/tab-bar'
import { TabScreens } from '@/components/tab-screens'
import { usePalette } from '@/components/theme'
import { useTourTarget } from '@/components/tour'
import { ACID, INK, Text, text } from '@/components/ui'
import { delta } from '@/lib/bar-owner'
import { type TourStep, tourSteps } from '@/lib/bar-tour'
import { useOwnerBar } from '@/lib/owner'
import { trpc } from '@/lib/trpc'

/*
 * A barra do dono do bar (rodada 10, tela 1): a mesma do torcedor
 * (`SideNav`), com Hoje, Jogos, Desempenho e Bar; o círculo da direita, que no torcedor é
 * a IA, é Validar código, a ação do turno, a um toque de qualquer tela.
 * "Bar" abre o menu (30m/30n) por cima da tela, como o "Você" do torcedor, e
 * as telas dele abrem nessa aba, com a barra à vista e o ícone da tela no
 * lugar do copo.
 */

/** A tela da pilha "Bar": o item do menu e o ícone da aba. */
const MENU_SCREENS = {
  '/casa': { item: 'casa', icon: 'bar' },
  '/jogos': { item: 'jogos', icon: 'bar' },
  '/desempenho': { item: 'desempenho', icon: 'bar' },
  '/quem-vai': { item: 'quem-vai', icon: 'people' },
  '/meu-espaco': { item: 'espaco', icon: 'bar' },
  '/fotos-do-bar': { item: 'fotos', icon: 'camera' },
  '/plano': { item: 'plano', icon: 'star' },
  '/configuracoes-bar': { item: 'config', icon: 'gear' }
} as const
/** As abas com tela própria; as outras rotas são da pilha "Bar". */
const TABS = ['/casa', '/jogos', '/desempenho'] as const
type Tab = (typeof TABS)[number]
const isTab = (path: string): path is Tab => TABS.includes(path as Tab)
const screenOf = (path: string) =>
  MENU_SCREENS[path as keyof typeof MENU_SCREENS]

export default function OwnerTabs() {
  const router = useRouter()
  const palette = usePalette()
  const layout = useLayout()
  const soon = useSoon()
  const pathname = usePathname()
  const owner = useOwnerBar()
  // Tocar em "Bar" abre o menu por cima de qualquer tela (`over`); trocar de
  // tela o fecha. `/menu`, sem tela própria, é o mesmo menu para quem chega
  // por link.
  const [over, setOver] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage à rota
  useEffect(() => setOver(false), [pathname])
  const menuOpen = pathname === '/menu' || over
  // A última aba fora do "Bar": é ela que está sob o menu, e fechar volta
  // para ela.
  const from = useRef<Tab>('/casa')
  useEffect(() => {
    if (isTab(pathname)) from.current = pathname
  }, [pathname])
  // A última rota das abas: com Validar ou Novo jogo por cima, o ícone fica.
  const inTabs = pathname === '/menu' || Boolean(screenOf(pathname))
  const [tabPath, setTabPath] = useState(pathname)
  useEffect(() => {
    if (inTabs) setTabPath(pathname)
  }, [inTabs, pathname])
  const closeMenu = () =>
    over ? setOver(false) : router.navigate(from.current)
  // O passeio do bar (rodada 11): `?passeio=1` do começo, `continuar` das
  // telas não vistas (Perfil completo, Primeiros passos, Configurações).
  const { passeio } = useGlobalSearchParams<{ passeio?: string }>()
  const guide = useBarGuide()
  const [tour, setTour] = useState<TourStep[] | null>(null)
  const [ask, setAsk] = useState<'start' | 'continuar' | null>(null)
  useBarTourAsk(
    useCallback((resume: boolean) => setAsk(resume ? 'continuar' : 'start'), [])
  )
  useEffect(() => {
    if (!passeio) return
    setAsk(passeio === 'continuar' ? 'continuar' : 'start')
    router.setParams({ passeio: undefined })
  }, [passeio, router])
  useEffect(() => {
    if (!ask) return
    if (guide.ready) {
      setAsk(null)
      setTour(
        tourSteps(
          guide.items,
          guide.facts.elite,
          ask === 'continuar' ? guide.local.vistos : undefined
        )
      )
    } else if (guide.lost.length) {
      // O pedido não espera calado: avisa e relê, para o próximo toque abrir.
      setAsk(null)
      alertFailure('Não deu para abrir o passeio')(guide.lost[0]?.error)
      for (const query of guide.lost) query.refetch()
    }
  }, [ask, guide])
  const tourQuemVai = useTourTarget('menu-quem-vai')
  const tourEspaco = useTourTarget('menu-espaco')
  const tourDesempenho = useTourTarget('menu-desempenho')
  const here = screenOf(inTabs ? pathname : tabPath)
  // Conta de bar sem bar (cadastro não feito ou interrompido): o cadastro.
  // É o servidor quem diz, não a sessão em cache, que pode ser da conta de
  // antes logo depois de entrar.
  // O que o menu diz de cada item, buscado antes de ele abrir.
  const month = useQuery(
    trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions(last30())
  )
  const photos = useQuery(trpc.pub.photos.queryOptions())
  const inReview =
    photos.data?.filter((photo) => photo.status === 'pending').length ?? 0
  const growth = delta(month.data?.uniqueVisitorsChange)
  const bar = owner.bar

  const items: MenuItem[] = [
    {
      key: 'casa',
      icon: 'calendar',
      label: 'Hoje na casa',
      soon: '',
      open: () => router.navigate('/casa')
    },
    {
      key: 'jogos',
      icon: 'ticket',
      label: 'Jogos',
      soon: '',
      open: () => router.navigate('/jogos')
    },
    {
      key: 'desempenho',
      icon: 'ranking',
      label: 'Desempenho',
      soon: '',
      ref: tourDesempenho,
      open: () => router.navigate('/desempenho'),
      meta: growth
        ? `${growth.startsWith('−') ? '▼' : '▲'} ${growth.replace(/[+−]/, '')}`
        : undefined,
      metaHot: growth !== null && !growth.startsWith('−')
    },
    {
      key: 'quem-vai',
      icon: 'people',
      label: 'Quem vai',
      soon: '',
      ref: tourQuemVai,
      open: () => router.navigate('/quem-vai')
    },
    {
      key: 'espaco',
      icon: 'beer',
      label: 'Meu espaço',
      soon: '',
      ref: tourEspaco,
      open: () => router.navigate('/meu-espaco')
    },
    {
      key: 'fotos',
      icon: 'camera',
      label: 'Fotos',
      soon: '',
      open: () => router.navigate('/fotos-do-bar'),
      badge: inReview ? `${inReview} em revisão` : undefined
    },
    {
      key: 'plano',
      icon: 'star',
      label: 'Plano',
      soon: '',
      open: () => router.navigate('/plano'),
      meta: owner.planName ?? undefined
    },
    {
      key: 'config',
      icon: 'gear',
      label: 'Configurações',
      soon: '',
      open: () => router.navigate('/configuracoes-bar')
    }
  ]
  // "BZ" de "Bar do Zé": a primeira e a última palavra.
  const words = (bar?.name ?? '').trim().split(/\s+/)
  const mark = `${words[0]?.charAt(0) ?? ''}${words.length > 1 ? (words.at(-1)?.charAt(0) ?? '') : ''}`

  // A aba marcada: a da tela, a do menu nas telas dele, ou a última vista.
  const place = inTabs ? pathname : tabPath
  const under = isTab(place) ? place : screenOf(place) ? '/menu' : from.current

  if (owner.noBar) return <Redirect href="/cadastro-bar" />

  return (
    <BarOnCover value={true}>
      <View style={{ flex: 1 }}>
        <TabScreens names={['casa', 'jogos', 'desempenho', '(menu)']} />
        <SideNav
          // Na tela de fora do Flip, a do celular (`BarOnCover`).
          kind={layout.nav === 'none' ? 'tabs' : layout.nav}
          tabs={[
            { key: '/casa', label: 'Hoje na casa', icon: 'hoje' },
            { key: '/jogos', label: 'Jogos', icon: 'agenda' },
            { key: '/desempenho', label: 'Desempenho', icon: 'desempenho' },
            {
              key: '/menu',
              label: 'Bar, abre o menu',
              icon: here?.icon ?? 'bar',
              menu: true
            }
          ]}
          current={under}
          onTab={(tab) => {
            if (tab === '/menu') return menuOpen ? closeMenu() : setOver(true)
            // Em pé, a barra fica à vista com o menu aberto: tocar na aba que
            // está sob ele também o fecha.
            setOver(false)
            router.navigate(tab)
          }}
          circle={{
            icon: 'qr',
            label: 'Validar código',
            onPress: () => {
              setOver(false)
              router.push('/validar-codigo')
            }
          }}
          menu={{
            open: menuOpen,
            name: bar?.name ?? '',
            initials: initials(bar?.name ?? ''),
            items,
            // Em `/menu`, a tela de baixo é a última aba vista.
            current: screenOf(pathname === '/menu' ? from.current : pathname)
              ?.item,
            onClose: closeMenu,
            onItem: (item) => {
              setOver(false)
              item.open?.()
            },
            onSettings: () => {
              setOver(false)
              router.navigate('/configuracoes-bar')
            },
            head: (
              <>
                <View style={styles.mark}>
                  <Text style={styles.markText}>{mark}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text
                    numberOfLines={1}
                    style={[text(16, 'Bold', 1.2), { color: palette.ink }]}
                  >
                    {bar?.name}
                  </Text>
                  {owner.planName ? (
                    <View style={styles.plan}>
                      <View style={styles.planDot}>
                        <Text style={styles.planLetter}>
                          {owner.planName.charAt(0)}
                        </Text>
                      </View>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={styles.planText}
                      >
                        {`${owner.planName}${owner.trial ? ' · teste' : ''} · ${bar?.isActive ? 'no ar' : 'fora do ar'}`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </>
            )
          }}
        />
        {tour ? (
          <BarTour
            steps={tour}
            onMenu={(open) => {
              if (open) setOver(true)
              else if (menuOpen) closeMenu()
            }}
            onClose={() => setTour(null)}
          />
        ) : null}
        {soon.toast}
      </View>
    </BarOnCover>
  )
}

/** Os últimos 30 dias, como o "Seu bar nos últimos 30 dias" do painel. */
function last30() {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
  return { from: day(-29), to: day(0) }
}

const styles = StyleSheet.create({
  mark: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  markText: {
    fontFamily: 'Anton',
    fontSize: 22,
    color: ACID,
    textTransform: 'uppercase'
  },
  plan: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 26,
    paddingLeft: 3,
    paddingRight: 10,
    borderRadius: 999,
    backgroundColor: ACID
  },
  planDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  planLetter: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, color: ACID },
  planText: {
    flexShrink: 1,
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    color: INK
  }
})
