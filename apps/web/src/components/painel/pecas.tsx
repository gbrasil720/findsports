import type { Bolacha as BolachaDoJogo } from '@findsports_oficial/api/lib/bolacha'
import {
  coasterSvg,
  crowdSvg,
  svgSrc
} from '@findsports_oficial/api/lib/share-card/crowd'
import { initialsOf } from '@findsports_oficial/api/lib/share-card/week'
import { type ReactNode, useSyncExternalStore } from 'react'
import { Jules, type JulesEstado } from '@/components/jules/jules'
import { resolvedTheme, useThemeChoice } from '@/lib/theme'

/*
 * As peças desenhadas do painel: a bolacha de chopp de cada jogo, a torcida
 * no balcão, os ícones de traço redondo e o Jules nas cores do tema. CSS em
 * `mesa.css`.
 */

/** A bolacha do jogo; sem cor de time nem pista, as iniciais do campeonato. */
export function Bolacha({
  bolacha,
  campeonato
}: {
  bolacha: BolachaDoJogo | undefined
  campeonato: string
}) {
  return bolacha ? (
    <img
      className="pm-bolacha"
      src={svgSrc(coasterSvg(bolacha))}
      alt=""
      width={80}
      height={80}
      draggable={false}
    />
  ) : (
    <span className="pm-bolacha is-iniciais" aria-hidden="true">
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <text x="40" y="51" textAnchor="middle" fontSize="28">
          {initialsOf(campeonato)}
        </text>
      </svg>
    </span>
  )
}

/** Cores das camisas quando nenhum time do jogo tem cor cadastrada. */
const CAMISAS = ['#c8102e', '#003da5', '#006437', '#febe10', '#6caddf']

const ESTREITA = '(max-width: 700px)'

/** Tela de celular: a torcida cabe em menos gente e mais fileiras. */
export const useTelaEstreita = () =>
  useSyncExternalStore(
    (avisar) => {
      const mq = matchMedia(ESTREITA)
      mq.addEventListener('change', avisar)
      return () => mq.removeEventListener('change', avisar)
    },
    () => matchMedia(ESTREITA).matches,
    () => false
  )

/** A torcida no balcão, com as cores do tema. */
export function Torcida({
  lugares,
  presentes,
  fileiras = 1,
  chegou = false,
  largura,
  camisas = CAMISAS,
  morro = 0,
  troca = 0
}: {
  lugares: number
  presentes: number
  fileiras?: number
  /** O último a chegar entra pulando, em vermelho. */
  chegou?: boolean
  largura: number
  camisas?: readonly string[]
  morro?: number
  troca?: number
}) {
  const { svg } = crowdSvg({
    seats: lugares,
    rows: fileiras,
    present: presentes,
    arrived: chegou,
    width: largura,
    shirts: camisas.length ? camisas : CAMISAS,
    hill: morro,
    shift: troca,
    ink: 'var(--fg)',
    paper: 'var(--chao)',
    empty: 'var(--falta)',
    back: 'color-mix(in srgb, var(--fg) 70%, var(--chao))'
  })
  return (
    <div
      className="pm-torcida"
      aria-hidden="true"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG montado aqui, só com números e cores de `team-colors.ts`
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/** O balcão: o morro acid em que a torcida pisa. */
export function Balcao() {
  return (
    <svg
      className="pm-balcao"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d="M0 10V8Q50-6 100 8V10z" />
    </svg>
  )
}

/**
 * O Jules nas cores do tema: tinta com olhos de papel no claro, acid no
 * escuro. Um por tela, no recado. Quem usa dá a caixa e o tamanho (`--k`).
 */
export function JulesDoPainel({
  estado,
  className = ''
}: {
  estado: JulesEstado
  className?: string
}) {
  const claro = resolvedTheme(useThemeChoice()) === 'light'
  return (
    <Jules
      // A cor vai na URL do palco: outro tema é outro palco.
      key={String(claro)}
      estado={estado}
      tinta={claro}
      papel
      className={`pm-jules ${className}`}
    />
  )
}

const ICONES = {
  megafone:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3.5l8 4.5v-13L7.5 10zM19 9.5a4 4 0 0 1 0 5M8.5 14.5l1 4.5"/></g>',
  whatsapp:
    '<path d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5z" fill="currentColor"/><path d="M8.6 7.6c.3-.6.6-.6.9-.6h.6c.2 0 .4 0 .6.5l.8 1.9c.1.2.1.4 0 .6l-.6.8c-.1.2-.2.3 0 .6.6 1 1.6 2 2.7 2.6.3.2.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.8.9c.3.1.4.3.4.5 0 .5-.3 1.6-1.4 2-1 .4-2.6.3-4.6-1-2.4-1.6-3.7-3.8-3.9-4.8-.2-1 .2-2.2.7-2.9z" fill="var(--furo,var(--fill))"/>',
  stories:
    '<path fill-rule="evenodd" d="M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5zm4 4.7a4.3 4.3 0 1 0 0 8.6 4.3 4.3 0 0 0 0-8.6zm0 2.1a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4zM17.1 5.6a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z" fill="currentColor"/>',
  feed: '<g fill="currentColor"><rect x="4" y="4" width="7.2" height="7.2" rx="2.2"/><rect x="12.8" y="4" width="7.2" height="7.2" rx="2.2"/><rect x="4" y="12.8" width="7.2" height="7.2" rx="2.2"/><rect x="12.8" y="12.8" width="7.2" height="7.2" rx="2.2"/></g>',
  tiktok:
    '<path d="M13.2 3h3c.3 2.2 1.8 3.8 4 4v3.1a7 7 0 0 1-4-1.3v6.7a5.6 5.6 0 1 1-5.6-5.6c.3 0 .6 0 .9.1v3.2a2.5 2.5 0 1 0 1.7 2.3z" fill="currentColor"/>',
  link: '<g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 7.5H8a4.5 4.5 0 0 0 0 9h2M14 7.5h2a4.5 4.5 0 0 1 0 9h-2M8.5 12h7"/></g>',
  baixar:
    '<g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v10M7.5 10 12 14.5 16.5 10M5 19.5h14"/></g>',
  imprimir:
    '<g fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 9V4h9v5M7.5 17H6a2.5 2.5 0 0 1-2.5-2.5v-3A2.5 2.5 0 0 1 6 9h12a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 18 17h-1.5M7.5 14h9v6h-9z"/></g>',
  mais: '<g fill="currentColor"><circle cx="5.5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="18.5" cy="12" r="2"/></g>',
  pessoas:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="8" r="3.5"/><path d="M3 19.5c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5M18.5 8v6M15.5 11h6"/></g>',
  plano:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="3.5"/><path d="M3 10h18M7 14.5h3"/></g>',
  ajustes:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h9M18 8h2M4 16h2M11 16h9"/><circle cx="15.5" cy="8" r="2.5"/><circle cx="8.5" cy="16" r="2.5"/></g>',
  olho: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M2.5 12C5 7.5 8.3 5.5 12 5.5s7 2 9.5 6.5c-2.5 4.5-5.8 6.5-9.5 6.5S5 16.5 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></g>',
  sair: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h3M15 8l4 4-4 4M19 12H9.5"/></g>',
  codigo:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><path d="M14 14h2.5v2.5M20 14v.01M20 17v3h-3M14 20v.01"/></g>',
  balao:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.1-2.9-.4L4.5 20l1-3.7c-1.3-1.2-2-2.9-2-4.8 0-3.9 3.8-7 8.5-7z"/></g>',
  relogio:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></g>',
  camera:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9a2 2 0 0 1 2-2h2l1.5-2.5h5L16 7h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.8" r="3.2"/></g>',
  texto:
    '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h8"/></g>'
} as const

export type IconeNome = keyof typeof ICONES

export function Icone({ nome, size = 22 }: { nome: IconeNome; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: traço fixo da lista acima
      dangerouslySetInnerHTML={{ __html: ICONES[nome] }}
    />
  )
}

function Traco({
  size,
  peso,
  children
}: {
  size: number
  peso: number
  children: ReactNode
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={peso}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const Mais = ({ size = 19, peso = 1.9 }) => (
  <Traco size={size} peso={peso}>
    <path d="M12 5v14M5 12h14" />
  </Traco>
)

export const Fechar = ({ size = 22, peso = 2 }) => (
  <Traco size={size} peso={peso}>
    <path d="M7 7l10 10M17 7 7 17" />
  </Traco>
)

export const Visto = ({ size = 13, peso = 3.6 }) => (
  <Traco size={size} peso={peso}>
    <path d="m5 12.5 4.8 4.8L19 7.5" />
  </Traco>
)

export const Desce = ({ size = 16, peso = 2.4 }) => (
  <Traco size={size} peso={peso}>
    <path d="m6 9 6 6 6-6" />
  </Traco>
)
