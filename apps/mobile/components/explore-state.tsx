import { useQuery } from '@tanstack/react-query'
import * as Location from 'expo-location'
import * as SecureStore from 'expo-secure-store'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState
} from 'react'
import { useFan } from '@/lib/account'
import type { ChatBar } from '@/lib/ai-events'
import { onAccountGone } from '@/lib/auth-client'
import { type Coordinates, searchCenter } from '@/lib/explore'
import { type Filters, NO_FILTERS, type Shortcut } from '@/lib/filters'
import type { MapFrame } from '@/lib/map-layers'
import { trpc } from '@/lib/trpc'

/*
 * O estado do Explorar que outras telas também leem ou mudam: a folha de
 * filtros (19d), os atalhos (19e), a busca com IA e as outras abas.
 */

/** Onde a folha parou: `top` abaixo do cabeçalho (`head`), na tela de `height`. */
type SheetRest = { top: number; head: number; height: number }

type ExploreState = {
  /** Localização do aparelho, se já deu permissão (o onboarding pede). */
  device: Coordinates | null
  /** O bairro de onde a pessoa está ("Vila Madalena"), ou a cidade. */
  district: string | null
  liveOnly: boolean
  setLiveOnly: (on: boolean) => void
  /** Dia, esporte, características e raio (19d); o raio vale só na visita. */
  filters: Filters
  setFilters: (filters: Filters) => void
  /**
   * Os atalhos fixados no topo do mapa (19e), guardados no aparelho. `null`:
   * a pessoa nunca mexeu, e a fileira é a padrão (`defaultShortcuts`).
   */
  shortcuts: Shortcut[] | null
  setShortcuts: (list: Shortcut[]) => void
  /**
   * "Ver no mapa" da busca (19b) e da busca com IA: o Explorar leva o mapa
   * até o quadro e limpa. Um quadro novo troca os bares da resposta pelos de
   * `answer` (só a busca com IA manda; a outra busca os tira).
   */
  focus: MapFrame | null
  setFocus: (focus: MapFrame | null, answer?: ChatBar[]) => void
  /**
   * Os bares da resposta da busca com IA que o "Ver no mapa" levou: o
   * Explorar os desenha como gotas junto com os da busca dele, até a pessoa
   * mexer na busca (filtros, atalhos, "Ao vivo", "Ampliar"), pedir outro
   * "Ver no mapa" ou voltar ao raio (`clearAnswer`).
   */
  answer: ChatBar[] | null
  clearAnswer: () => void
  /**
   * Onde a folha parou (distância do topo) e a altura da tela naquela hora;
   * `null` até a primeira vez.
   */
  resting: SheetRest | null
  setResting: (rest: SheetRest) => void
  /**
   * O bar aberto ao lado da lista no tablet deitado (a02): o Explorar troca
   * o mapa pela página dele, e a barra flutuante volta para baixo da lista.
   */
  beside: BesideBar | null
  setBeside: (bar: BesideBar | null) => void
  /** Lê a localização de novo: depois de a pessoa dar a permissão no toque. */
  locate: () => Promise<void>
  /**
   * A cidade escolhida sem conta ("escolher a cidade" de O jogo de hoje),
   * guardada no aparelho. Com conta, a cidade é a do perfil.
   */
  localCity: City | null
  setLocalCity: (city: City) => void
  /**
   * O jogo escolhido na fileira (chave da régua, `início|título`); `null`, o
   * primeiro. Vem também de "O jogo de hoje" (`?jogo=`).
   */
  game: string | null
  setGame: (key: string | null) => void
}

export type City = Coordinates & { name: string; uf: string }

/** O que a página do bar desenha antes da resposta (os parâmetros dela). */
export type BesideBar = {
  id: string
  km?: string
  name?: string
  photo?: string
  walk?: string
}

const SHORTCUTS_KEY = 'onside.atalhos-do-mapa'
const CITY_KEY = 'onside.cidade'

const Context = createContext<ExploreState | null>(null)

export function ExploreStateProvider({ children }: { children: ReactNode }) {
  const [device, setDevice] = useState<Coordinates | null>(null)
  const [district, setDistrict] = useState<string | null>(null)
  const [liveOnly, saveLiveOnly] = useState(false)
  const [filters, saveFilters] = useState<Filters>(NO_FILTERS)
  const [shortcuts, saveShortcuts] = useState<Shortcut[] | null>(null)
  const [focus, saveFocus] = useState<ExploreState['focus']>(null)
  const [answer, setAnswer] = useState<ChatBar[] | null>(null)
  const clearAnswer = () => setAnswer(null)
  // Os bares da resposta da IA são da conta: saem com ela.
  useEffect(() => onAccountGone(() => setAnswer(null)), [])
  // Mexer na busca solta os bares da resposta: os pinos voltam a ser só os
  // da busca à vista.
  const setLiveOnly = (on: boolean) => {
    saveLiveOnly(on)
    clearAnswer()
  }
  const setFilters = (next: Filters) => {
    saveFilters(next)
    clearAnswer()
  }
  const setFocus: ExploreState['setFocus'] = (next, bars) => {
    saveFocus(next)
    if (next) setAnswer(bars ?? null)
  }
  const [game, setGame] = useState<string | null>(null)
  const [localCity, saveLocalCity] = useState<City | null>(null)
  const setLocalCity = (city: City) => {
    saveLocalCity(city)
    SecureStore.setItemAsync(CITY_KEY, JSON.stringify(city)).catch(() => {})
  }
  useEffect(() => {
    SecureStore.getItemAsync(CITY_KEY)
      .then((raw) => {
        if (raw) saveLocalCity(JSON.parse(raw))
      })
      .catch(() => {})
  }, [])
  useEffect(() => {
    SecureStore.getItemAsync(SHORTCUTS_KEY)
      .then((raw) => {
        if (raw) saveShortcuts(JSON.parse(raw))
      })
      .catch(() => {})
  }, [])
  const setShortcuts = (list: Shortcut[]) => {
    saveShortcuts(list)
    SecureStore.setItemAsync(SHORTCUTS_KEY, JSON.stringify(list)).catch(
      () => {}
    )
  }
  const [resting, setResting] = useState<SheetRest | null>(null)
  const [beside, setBeside] = useState<BesideBar | null>(null)

  // Só lê se a permissão já foi dada: quem pede é o toque em "Ver bares
  // perto de mim" (O jogo de hoje) ou o onboarding.
  const locate = () =>
    Location.getForegroundPermissionsAsync()
      .then(({ granted }) =>
        granted
          ? Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced
            })
          : null
      )
      .then(async (position) => {
        if (!position) return
        const coords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude
        }
        setDevice(coords)
        const [place] = await Location.reverseGeocodeAsync({
          latitude: coords.lat,
          longitude: coords.lng
        })
        setDistrict(place?.district ?? place?.subregion ?? place?.city ?? null)
      })
      .catch(() => {})
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao montar
  useEffect(() => {
    locate()
  }, [])

  return (
    <Context.Provider
      value={{
        device,
        district,
        liveOnly,
        setLiveOnly,
        filters,
        setFilters,
        shortcuts,
        setShortcuts,
        focus,
        setFocus,
        answer,
        clearAnswer,
        resting,
        setResting,
        beside,
        setBeside,
        locate,
        localCity,
        setLocalCity,
        game,
        setGame
      }}
    >
      {children}
    </Context.Provider>
  )
}

export function useExploreState() {
  const value = useContext(Context)
  if (!value) throw new Error('useExploreState fora de app/(fan)')
  return value
}

/**
 * De onde a busca parte: o aparelho, senão a cidade do perfil (sem conta, a
 * escolhida no aparelho), senão São Paulo. `known` falso: a cidade da conta
 * ainda não veio ou falhou, e buscar ali traria São Paulo para quem mora em
 * outro lugar.
 */
export function useSearchOrigin() {
  const { device, localCity } = useExploreState()
  const fan = useFan()
  const mine = useQuery({ ...trpc.pubs.getMyCity.queryOptions(), enabled: fan })
  const city = fan ? mine.data : localCity
  const known = device !== null || !fan || mine.data !== undefined
  return {
    center: searchCenter(device, city),
    city,
    known,
    /** A leitura da cidade, para o erro e a nova tentativa. */
    reading: mine,
    /**
     * O que falta para saber o ponto. Vai junto no `LoadFailed` da tela: com
     * a cidade falhando, a busca que espera o `known` nem sai, e sem isto a
     * parte dela some ou fica carregando sem erro.
     */
    waiting: known ? [] : [mine]
  }
}
