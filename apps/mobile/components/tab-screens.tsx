import { useQueryClient } from '@tanstack/react-query'
import { withLayoutContext } from 'expo-router'
import { TabRouter, useNavigationBuilder } from 'expo-router/react-navigation'
import { type ReactNode, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { usePalette } from '@/components/theme'

/*
 * As telas das abas, sem barra: a barra é nossa (`SideNav`) e quem marca a aba
 * é o endereço. As quatro ficam montadas, na mesma ordem, e a que não está à
 * vista só sai da janela. Os prontos não serviram (iOS 27.3, trocas rápidas):
 *
 * - `NativeTabs` escondida manda a troca ao `UITabBarController` com atraso e
 *   perdia uma: a barra dizia Perfil com Seus bares na tela.
 * - `Tabs` desanexa a aba, e a pilha do "Você" abria em branco; sem desanexar,
 *   troca o `zIndex`, o Fabric repõe a tela inteira e, com um `exiting` do
 *   Reanimated nela, cria a mesma view duas vezes e derruba o app.
 *
 * Também não é `opacity: 0` (o vidro do sistema não desenha depois) nem
 * `display: none` (refaz o layout, e as listas animam ao voltar).
 *
 * A última é a pilha do menu ("Você", "Bar"), de fundo transparente: sob ela
 * fica a aba de onde se veio, viva. Já foi uma foto dela, e fotografar travava a
 * lente da barra a cada troca.
 */
function Screens({ children, home }: { children?: ReactNode; home?: boolean }) {
  const palette = usePalette()
  const queryClient = useQueryClient()
  const { state, descriptors, NavigationContent } = useNavigationBuilder(
    TabRouter,
    { children, backBehavior: 'initialRoute' }
  )
  // Montada o tempo todo, a tela não relê ao aparecer como a que abre: trocar
  // de aba busca o que venceu (ou o que uma mutation venceu em outra tela).
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage à aba
  useEffect(() => {
    queryClient.refetchQueries(
      { type: 'active', stale: true },
      { cancelRefetch: false }
    )
  }, [state.index, queryClient])
  const menu = state.routes.length - 1
  const [last, setLast] = useState(0)
  if (state.index !== menu && state.index !== last) setLast(state.index)
  const under = state.index === menu ? (home ? 0 : last) : null
  return (
    <NavigationContent>
      {state.routes.map((route, index) => {
        const focused = index === state.index
        return (
          <View
            key={route.key}
            collapsable={false}
            aria-hidden={!focused}
            pointerEvents={focused ? 'auto' : 'none'}
            style={[
              StyleSheet.absoluteFill,
              index === menu ? null : { backgroundColor: palette.bg },
              {
                transform: [
                  { translateX: focused || index === under ? 0 : 10_000 }
                ]
              }
            ]}
          >
            {descriptors[route.key].render()}
          </View>
        )
      })}
    </NavigationContent>
  )
}

const Navigator = withLayoutContext(Screens, undefined, true)

/** `home`: sob o menu, sempre a primeira aba (sem conta, as outras não abrem). */
export function TabScreens({
  names,
  home = false
}: {
  names: string[]
  home?: boolean
}) {
  return (
    <Navigator home={home}>
      {names.map((name) => (
        <Navigator.Screen key={name} name={name} />
      ))}
    </Navigator>
  )
}
