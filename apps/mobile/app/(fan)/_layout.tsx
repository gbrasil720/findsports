import { useQuery } from '@tanstack/react-query'
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useNewAchievement } from '@/components/achievement-watcher'
import { useAiReady } from '@/components/ai/ready'
import { initials } from '@/components/explore'
import { useExploreState } from '@/components/explore-state'
import { usePendingInvite } from '@/components/friends'
import { useLayout } from '@/components/layout'
import { fanTabs, SideNav } from '@/components/side-nav'
import { useSoon } from '@/components/soon'
import type { MenuItem, YouMenuProps } from '@/components/tab-bar'
import type { YouIcon } from '@/components/tab-icons'
import { TabScreens } from '@/components/tab-screens'
import { usePalette } from '@/components/theme'
import { Tour, TourInvite } from '@/components/tour'
import { ACID, INK, Text, text } from '@/components/ui'
import { YouPanel } from '@/components/you-panel'
import { useFan, useWithAccount } from '@/lib/account'
import { authClient, useAccountWithoutData } from '@/lib/auth-client'
import { useSafeAreaInsets } from '@/lib/insets'
import { freshCount } from '@/lib/suggestions'
import { trpc } from '@/lib/trpc'
import type { SettingsTab } from '../configuracoes'

/*
 * As abas do torcedor: Explorar, Bares (Seus bares), Minha agenda (dono,
 * 28/12/2026) e Você, com a busca com IA no círculo à direita. O design põe o
 * Ranking no lugar dos Favoritos; o dono trocou (16/10/2026), e o Ranking foi
 * para o menu. A barra é nossa (`SideNav`); as telas ficam em
 * `TabScreens`. A IA abre a busca com IA (2h) numa folha; "Você" abre o
 * menu (2c) por cima da tela em que a pessoa está.
 */

/** A tela da pilha "Você": o item do menu que a abre e o ícone da aba. */
const MENU_SCREENS: Record<string, { item: string; icon: YouIcon }> = {
  '/voce/perfil': { item: 'perfil', icon: 'you' },
  '/voce/conquistas': { item: 'conquistas', icon: 'medal' },
  '/voce/ranking': { item: 'ranking', icon: 'ranking' },
  '/voce/ranking-cidade': { item: 'ranking', icon: 'ranking' },
  '/voce/amigos': { item: 'amigos', icon: 'people' },
  '/voce/configuracoes': { item: 'preferencias', icon: 'sliders' }
}

/** O item do menu de cada aba. */
const TAB_ITEM: Record<string, string | undefined> = {
  '/explore': 'explorar',
  '/favoritos': 'bares',
  '/agenda': 'jogos'
}

// O estado do Explorar (`ExploreStateProvider`) mora em `app/_layout.tsx`:
// a folha de filtros (19d) fica fora das abas e mexe nele também.
export default function FanTabs() {
  const router = useRouter()
  const soon = useSoon()
  const session = authClient.useSession()
  useNewAchievement()
  usePendingInvite()
  // "Você" abre o menu por cima de qualquer tela das abas (`over`). A rota
  // `/voce`, sem tela própria, é o mesmo menu para quem chega por link ou é
  // mandado para lá; fechar volta para a última aba.
  const pathname = usePathname()
  const [over, setOver] = useState(false)
  // Sem conta (o app abre no Explorar): Bares, Você e a IA levam ao
  // "Entrar", e nada só do torcedor é consultado.
  const fan = useFan()
  // A última aba fora do "Você": fechar o menu volta para ela. Sem conta,
  // Seus bares e a agenda (abertas por link) não contam: o guarda as troca pelo
  // Você, e fechar o menu voltaria para ela em laço.
  const from = useRef<'/explore' | '/favoritos' | '/agenda'>('/explore')
  useEffect(() => {
    // Saiu da conta com o menu aberto: a última aba também não vale mais.
    if (!fan || pathname === '/explore') from.current = '/explore'
    else if (pathname === '/favoritos' || pathname === '/agenda')
      from.current = pathname
  }, [pathname, fan])
  // Trocar de tela ou de aba fecha o menu aberto por cima.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage à rota
  useEffect(() => setOver(false), [pathname])
  const menuOpen = pathname === '/voce' || over
  // A última rota das abas: com uma tela da conta aberta por cima (Senha,
  // Cidade), o "Você" deitado continua embaixo dela.
  const inTabs =
    pathname === '/explore' ||
    pathname === '/favoritos' ||
    pathname === '/agenda' ||
    pathname.startsWith('/voce')
  const [tabPath, setTabPath] = useState(pathname)
  useEffect(() => {
    if (inTabs) setTabPath(pathname)
  }, [inTabs, pathname])
  const youIcon = MENU_SCREENS[inTabs ? pathname : tabPath]?.icon ?? 'you'
  const closeMenu = () =>
    over ? setOver(false) : router.navigate(from.current)
  // Passeio guiado (rodada 5, 3b), no lugar do aviso só da IA (4o): abre
  // com `?passeio=1` no Explorar (fim do onboarding, Configurações ›
  // Preferências › Rever o passeio, o convite da segunda abertura e o DEV).
  const { passeio, aba } = useGlobalSearchParams<{
    passeio?: string
    aba?: SettingsTab
  }>()
  const [touring, setTouring] = useState(false)
  const insets = useSafeAreaInsets()
  useEffect(() => {
    if (passeio !== '1' || pathname !== '/explore') return
    setTouring(true)
    // Sem apagar, o passeio recomeçava a cada volta ao Explorar.
    router.setParams({ passeio: undefined })
  }, [passeio, pathname, router])
  // Conta no aparelho sem resposta do servidor (WEB-538): o menu da conta,
  // com o erro no lugar do nome, que só o servidor dá.
  const offline = useAccountWithoutData()
  const withAccount = useWithAccount()
  // O `ai.status` já em cache quando a aba da IA abrir: a tela do Jules
  // nasce no estado certo (no ar, limite ou fora do ar), sem o "Chamando o
  // Jules…" na frente (TestFlight 13, 2.1).
  useAiReady()
  const pending = useQuery({
    ...trpc.postGame.pending.queryOptions(),
    enabled: fan,
    retry: false
  })
  // "Bares pra você · N novos" (2c): a rodada de hoje, criada aqui mesmo se
  // ainda não existe e o aparelho sabe onde está.
  const { device, beside, localCity, filters, resting } = useExploreState()
  const suggestions = useQuery({
    ...trpc.recommendations.today.queryOptions({ where: device }),
    enabled: fan && menuOpen,
    retry: false
  })
  const fresh = suggestions.data?.round ? freshCount(suggestions.data.round) : 0
  // O que o menu diz de cada item (rodada 6): o nível, "4 de 10", os
  // pedidos de amizade e a posição no ranking dos amigos. Buscados antes de
  // o menu abrir, para ele abrir já com os números e o texto não pular.
  const medals = useQuery({
    ...trpc.achievements.mine.queryOptions(),
    enabled: fan
  })
  const friendNotices = useQuery({
    ...trpc.friends.notices.queryOptions(),
    enabled: fan
  })
  const ranking = useQuery({
    ...trpc.ranking.friends.queryOptions({ metric: 'bars' }),
    enabled: fan
  })
  const unlocked =
    medals.data?.achievements.filter((a) => a.unlockedAt).length ?? 0
  const requests = friendNotices.data?.requests.length ?? 0
  const myRank = ranking.data?.rows.find(
    (row) => row.id === session.data?.user.id
  )
  const toRate = pending.data?.length ?? 0
  const user = session.data?.user
  const layout = useLayout()
  // Tablet deitado e dobrável aberto: o "Você" é uma tela (menu e seção lado
  // a lado, `YouPanel`), não o menu de vidro; tocar de novo não fecha.
  // Sem conta, o menu (com o cartão da conta), também no tablet.
  const panel = layout.kind === 'split' && fan && !offline
  const panelOpen = panel && (menuOpen || (!inTabs && tabPath === '/voce'))
  const pressYou = () => {
    if (menuOpen) panel || closeMenu()
    else if (panel) router.navigate('/voce')
    else setOver(true)
  }

  // O menu cobre a barra: Explorar e Bares também estão nele, como no Visor.
  const go = (to: '/explore' | '/favoritos') => () => {
    setOver(false)
    router.navigate(to)
  }
  const explore: MenuItem = {
    key: 'explorar',
    icon: 'map',
    label: 'Explorar',
    soon: '',
    open: go('/explore')
  }
  const items: MenuItem[] = [
    explore,
    {
      key: 'bares',
      icon: 'fan',
      label: 'Bares',
      soon: '',
      open: go('/favoritos')
    },
    {
      key: 'perfil',
      icon: 'you',
      label: 'Perfil',
      soon: 'O perfil chega em breve',
      open: () => router.navigate('/voce/perfil')
    },
    {
      key: 'conquistas',
      icon: 'medal',
      label: 'Conquistas',
      soon: 'As conquistas chegam em breve',
      meta: medals.data
        ? `${unlocked} de ${medals.data.achievements.length}`
        : undefined,
      open: () => router.navigate('/voce/conquistas')
    },
    {
      key: 'jogos',
      icon: 'ticket',
      label: 'Minha agenda',
      soon: 'Minha agenda chega em breve',
      badge: toRate ? `${toRate} para avaliar` : undefined,
      open: () => router.navigate('/agenda')
    },
    {
      key: 'sugestoes',
      icon: 'sparkle',
      label: 'Bares pra você',
      soon: 'As sugestões chegam em breve',
      badge: fresh ? `${fresh} ${fresh === 1 ? 'novo' : 'novos'}` : undefined,
      // Por cima, sem a barra, como no design (23a).
      open: () => {
        closeMenu()
        router.push('/bares-pra-voce')
      }
    },
    {
      key: 'amigos',
      icon: 'people',
      label: 'Amigos',
      soon: 'Os amigos chegam em breve',
      badge: requests
        ? `${requests} ${requests === 1 ? 'pedido' : 'pedidos'}`
        : undefined,
      // Na pilha do Você, com a barra, como Ranking e Conquistas.
      open: () => router.navigate('/voce/amigos')
    },
    {
      key: 'ranking',
      icon: 'ranking',
      label: 'Ranking',
      soon: 'O ranking chega em breve',
      meta: myRank ? `${myRank.position}º` : undefined,
      open: () => router.navigate('/voce/ranking')
    },
    {
      key: 'avaliacoes',
      icon: 'star',
      label: 'Avaliações',
      soon: 'As avaliações chegam em breve',
      // ponytail: sem a lista de avaliações (10), o item abre a mais recente.
      open: pending.data?.[0]
        ? () => {
            closeMenu()
            router.push(`/pos-jogo/${pending.data[0]?.eventId}`)
          }
        : undefined
    },
    {
      key: 'preferencias',
      icon: 'sliders',
      label: 'Preferências',
      soon: 'As preferências chegam em breve',
      open: () =>
        router.navigate({
          pathname: '/voce/configuracoes',
          params: { aba: 'preferencias' }
        })
    },
    // Só o admin: impersonar, como no Houdini (`lib/skin.ts`).
    ...(user?.role === 'admin'
      ? [
          {
            key: 'pele',
            icon: 'skin' as const,
            label: 'Entrar na pele',
            soon: '',
            meta: 'admin',
            open: () => {
              closeMenu()
              router.push('/entrar-na-pele')
            }
          }
        ]
      : [])
  ]
  // Sem conta (rodada 2, tela 5): os itens que precisam de conta ficam à
  // vista com "com conta" e abrem a folha de entrar; cidade, raio e termos
  // funcionam sem conta.
  const ask = (what: string) => () => {
    closeMenu()
    withAccount(() => {}, { kind: 'conta', what })
  }
  const visitorItems: MenuItem[] = [
    explore,
    {
      key: 'bares',
      icon: 'fan',
      label: 'Bares',
      soon: '',
      account: true,
      open: ask('ver seus bares')
    },
    {
      key: 'jogos',
      icon: 'ticket',
      label: 'Minha agenda',
      soon: '',
      account: true,
      open: ask('ver sua agenda')
    },
    {
      key: 'conquistas',
      icon: 'medal',
      label: 'Conquistas',
      soon: '',
      account: true,
      open: ask('ver suas conquistas')
    },
    {
      key: 'ranking',
      icon: 'ranking',
      label: 'Ranking',
      soon: '',
      account: true,
      open: ask('ver o ranking')
    },
    {
      key: 'amigos',
      icon: 'people',
      label: 'Amigos',
      soon: '',
      account: true,
      open: ask('ver seus amigos')
    },
    {
      key: 'cidade',
      icon: 'pin',
      label: 'Cidade',
      soon: '',
      meta: localCity?.name ?? 'São Paulo',
      open: () => {
        closeMenu()
        router.push('/cidade')
      }
    },
    {
      key: 'raio',
      icon: 'map',
      label: 'Raio de busca',
      soon: '',
      meta: `${filters.radius ?? 3} km`,
      open: () => {
        closeMenu()
        router.push('/filtros')
      }
    },
    {
      key: 'termos',
      icon: 'doc',
      label: 'Termos e Privacidade',
      soon: '',
      open: () => {
        closeMenu()
        router.push('/legal')
      }
    }
  ]
  // As Configurações (11f–11i), na pilha da aba, com a barra.
  const settings = () => {
    setOver(false)
    router.navigate({
      pathname: '/voce/configuracoes',
      params: { aba: 'conta' }
    })
  }

  // A aba marcada: a da tela, ou a última vista sob o menu de `/voce`.
  const place = inTabs ? pathname : tabPath
  const under = place === '/voce' ? from.current : place
  const menu: YouMenuProps = {
    open: menuOpen && !panel,
    name: user?.name ?? '',
    initials: initials(user?.name ?? ''),
    image: user?.image,
    level: medals.data?.level,
    head: offline ? (
      <OfflineHead
        retrying={session.isRefetching}
        onRetry={() => session.refetch()}
      />
    ) : undefined,
    items: fan ? items : visitorItems,
    visitor: fan
      ? undefined
      : {
          onCreate: () => {
            closeMenu()
            router.push({ pathname: '/entrar', params: { modo: 'criar' } })
          },
          onEnter: () => {
            closeMenu()
            router.push('/entrar')
          }
        },
    // A tela de baixo; em `/voce`, a última aba vista.
    current: MENU_SCREENS[under]?.item ?? TAB_ITEM[under],
    onClose: closeMenu,
    onItem: (item) => {
      if (!item.open) return soon.show(item.soon)
      setOver(false)
      item.open()
    },
    onSettings: fan ? settings : ask('ver as configurações')
  }

  // No dobrável aberto, a página do bar ao lado da lista do Explorar.
  const barOpen = pathname === '/explore' && !!beside
  // Perfil, Conquistas, Ranking e Amigos: uma coluna no meio da tela inteira.
  const centered = !panelOpen && under.startsWith('/voce/')

  return (
    <View style={{ flex: 1 }}>
      <TabScreens
        names={['explore', 'favoritos', 'agenda', 'voce']}
        home={!fan}
      />
      {panelOpen ? (
        <YouPanel
          name={user?.name ?? ''}
          initials={initials(user?.name ?? '')}
          image={user?.image}
          items={items.filter(
            (item) =>
              !['explorar', 'bares', 'perfil', 'preferencias'].includes(
                item.key
              )
          )}
          tab={aba}
          onProfile={() => router.navigate('/voce/perfil')}
          onItem={(item) => (item.open ? item.open() : soon.show(item.soon))}
        />
      ) : null}
      {layout.nav !== 'none' ? (
        <SideNav
          kind={layout.nav}
          tabs={fanTabs(youIcon)}
          menu={menu}
          current={
            panelOpen || under.startsWith('/voce/')
              ? 'voce'
              : under === '/favoritos'
                ? 'favoritos'
                : under === '/agenda'
                  ? 'agenda'
                  : 'explore'
          }
          onTab={(tab) => {
            if (tab === 'voce') return pressYou()
            // Em pé, a barra fica à vista com o menu aberto: tocar na aba que
            // está sob ele também o fecha.
            setOver(false)
            if (tab === 'explore') return router.navigate('/explore')
            withAccount(() => router.navigate(`/${tab}`), {
              kind: 'conta',
              what: tab === 'agenda' ? 'ver sua agenda' : 'ver seus bares'
            })
          }}
          circle={{
            icon: 'jules',
            label: 'Jules, a IA da Onside',
            // A busca com IA (2h) é uma folha por cima da aba atual.
            onPress: () =>
              withAccount(() => router.push('/busca-ia'), {
                kind: 'conta',
                what: 'buscar com a IA'
              })
          }}
          onShortcut={(to) =>
            withAccount(() =>
              to === 'avisos'
                ? router.push('/avisos')
                : router.navigate(`/voce/${to}`)
            )
          }
          initials={initials(user?.name ?? '')}
          // Um lugar só nas quatro abas: no meio do lado direito, sobre o mapa
          // do Explorar (04b) e a seção do "Você" (a07), sem cobrir a lista nem
          // a divisão. Com um bar aberto ao lado da lista, sob a lista (a02).
          left={
            layout.kind === 'split' &&
            layout.nav === 'float' &&
            !barOpen &&
            !centered
              ? layout.split + layout.gap
              : 0
          }
          right={
            layout.kind === 'split' && barOpen ? layout.width - layout.split : 0
          }
        />
      ) : null}
      {pathname === '/explore' &&
      !touring &&
      !menuOpen &&
      !(resting?.top === 0 && resting.height === layout.height) &&
      layout.kind === 'phone' ? (
        <TourInvite top={insets.top + 196} onOpen={() => setTouring(true)} />
      ) : null}
      {touring && pathname === '/explore' && !menuOpen ? (
        <Tour
          fan={fan}
          onClose={() => setTouring(false)}
          onSignup={() =>
            withAccount(() => {}, { kind: 'conta', what: 'guardar sua agenda' })
          }
        />
      ) : null}
      {soon.toast}
    </View>
  )
}

/**
 * O topo do menu Você da conta sem dados (WEB-538): o nome só vem do
 * servidor. As frases são as da abertura e da faixa sem conexão.
 */
function OfflineHead({
  retrying,
  onRetry
}: {
  retrying: boolean
  onRetry: () => unknown
}) {
  const palette = usePalette()
  return (
    <>
      <View accessibilityRole="alert" style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={[text(15, 'Bold', 1.2), { color: palette.ink }]}>
          Sua conta continua aqui.
        </Text>
        <Text style={[text(12.5, 'Regular', 1.35), { color: palette.muted }]}>
          Sem conexão
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: retrying }}
        disabled={retrying}
        hitSlop={6}
        onPress={() => void onRetry()}
        style={({ pressed }) => ({
          minHeight: 36,
          paddingHorizontal: 14,
          borderRadius: 18,
          justifyContent: 'center',
          backgroundColor: ACID,
          transform: [{ scale: pressed ? 0.97 : 1 }]
        })}
      >
        {/* A largura é a do rótulo maior: trocar não empurra o texto. */}
        <Text aria-hidden style={[text(14, 'Bold', 1.2), { opacity: 0 }]}>
          Tentando…
        </Text>
        <Text
          style={[
            text(14, 'Bold', 1.2),
            { color: INK, position: 'absolute', alignSelf: 'center' }
          ]}
        >
          {retrying ? 'Tentando…' : 'Tentar'}
        </Text>
      </Pressable>
    </>
  )
}
