import { createContext, type ReactNode, useContext } from 'react'
import { Appearance, Platform, useColorScheme } from 'react-native'

/*
 * A tabela de cores do app, claro e escuro. É a fonte das duas formas de cor:
 * `usePalette()` (JS, para cor calculada) e as constantes de
 * `components/ui.tsx` (`FG`, `BG`...), que saem daqui.
 */

/** O tema do sistema quando o app abriu. */
export const DARK_AT_OPEN = Appearance.getColorScheme() === 'dark'

/**
 * O app está no escuro? Use no lugar do `useColorScheme` do react-native. No
 * Android vale o tema da abertura até o app abrir de novo: só o iOS tem cor
 * dinâmica, e lá as constantes são fixas. Com metade da tela seguindo o
 * sistema, saía papel sobre papel.
 */
export function useDark() {
  const now = useColorScheme() === 'dark'
  return Platform.OS === 'ios' ? now : DARK_AT_OPEN
}

export const INK = '#12120f'
export const PAPER = '#f1eee6'
export const ACID = '#c9f135'
export const LIVE = '#e8320c'
export const MUTED = '#55554f'
export const ACCENT = '#c92b0c'

export const PALETTE = {
  light: {
    dark: false,
    bg: PAPER,
    sheet: PAPER,
    card: '#faf8f3',
    ink: INK,
    muted: MUTED,
    line: 'rgba(18,18,15,.12)',
    ring: 'rgba(18,18,15,.08)',
    mark: '#e7e3db',
    markRing: 'rgba(18,18,15,.08)',
    dash: 'rgba(18,18,15,.16)',
    grabber: 'rgba(18,18,15,.18)',
    live: ACCENT,
    accent: LIVE,
    shadow: 'rgba(18,18,15,.09)',
    liveShadow: 'rgba(232,50,12,.28)',
    /** O trecho em destaque do título: vermelho no claro, acid no escuro. */
    hot: ACCENT,
    /** Caixa de texto. */
    field: '#fffdf8',
    /** Borda fina de card das telas de conta. */
    cardLine: 'rgba(18,18,15,.08)',
    /** Borda de campo e trilho vazio. */
    fieldLine: 'rgba(18,18,15,.14)',
    /** A sombra dura dos botões acid: tinta some no fundo de tinta, vira preto. */
    edge: INK,
    /** A sombra dura dos cards das telas de conta ("4px 4px 0"). */
    drop: 'rgba(18,18,15,.09)',
    /** Alerta amarelo do painel do bar (`.wa` do web): fundo, borda, texto, apoio, ícone. */
    warnBg: '#fff4c7',
    warnLine: '#e8c547',
    warnFg: '#3d3000',
    warnSub: '#5f4b00',
    warnIcon: '#a87600',
    /** Selos do card do bar (tinta inclinada) e a faixa da oferta. */
    liveTagBg: 'rgba(243,66,29,0.12)',
    liveTagFg: '#C9300F',
    eliteTagBg: 'rgba(200,245,42,0.5)',
    eliteTagFg: INK,
    offerBg: 'rgba(200,245,42,0.28)'
  },
  dark: {
    dark: true,
    bg: INK,
    sheet: '#161613',
    card: '#1c1c18',
    ink: PAPER,
    muted: '#aaa9a4',
    line: 'rgba(241,238,230,.1)',
    ring: 'rgba(241,238,230,.09)',
    mark: '#2a2a25',
    markRing: 'rgba(241,238,230,.12)',
    dash: 'rgba(241,238,230,.16)',
    grabber: 'rgba(241,238,230,.2)',
    live: '#f3421d',
    accent: ACID,
    shadow: 'rgba(0,0,0,.35)',
    liveShadow: 'rgba(232,50,12,.30)',
    hot: ACID,
    field: '#1c1c18',
    cardLine: 'rgba(241,238,230,.1)',
    fieldLine: 'rgba(241,238,230,.16)',
    edge: '#000',
    drop: '#000',
    warnBg: '#2a2410',
    warnLine: '#6b5a1c',
    warnFg: '#fbe7a1',
    warnSub: '#d9c88a',
    warnIcon: '#f5c84b',
    liveTagBg: 'rgba(243,66,29,0.2)',
    liveTagFg: '#FF6A4A',
    eliteTagBg: 'rgba(212,245,60,0.15)',
    eliteTagFg: ACID,
    offerBg: 'rgba(212,245,60,0.1)'
  }
}
export type Palette = (typeof PALETTE)['light'] | (typeof PALETTE)['dark']

const Current = createContext<Palette>(PALETTE.light)

/** A paleta do trecho: a do tema do sistema, ou a que um `PaletteProvider` pôs. */
export const usePalette = () => useContext(Current)

/**
 * Sem `value`, segue o tema do sistema (montado uma vez, em `app/_layout`).
 * Com `value`, troca a paleta daquele trecho, e de tudo dentro dele: o
 * ingresso escuro sobre a tela clara, por exemplo. Para mudar uma cor de uma
 * peça só, prefira o prop dela (`Card fill`).
 */
export function PaletteProvider({
  value,
  children
}: {
  value?: Palette
  children: ReactNode
}) {
  const system = PALETTE[useDark() ? 'dark' : 'light']
  return <Current.Provider value={value ?? system}>{children}</Current.Provider>
}

/**
 * Cartão de tinta no escuro (`.td .ah`, `.duel`, `.today6`, `.mini3` da
 * rodada 6): a tinta some no fundo, então ele sobe um tom e ganha o filete.
 */
export const INK_ON_DARK = {
  backgroundColor: '#1f1f1a',
  borderWidth: 1,
  borderColor: 'rgba(241,238,230,.08)'
} as const
