import {
  buildShareCard,
  type CardMetrics,
  type Node,
  type ShareCardData
} from '@findsports_oficial/api/lib/share-card/card'
import {
  buildWeekPoster,
  type WeekPosterData
} from '@findsports_oficial/api/lib/share-card/week'
import type { ShareCardOptions } from '@findsports_oficial/db/share-card'
import {
  type CSSProperties,
  createElement,
  type ReactNode,
  useEffect,
  useState
} from 'react'

/*
 * Os cartazes do bar (o de um jogo e o da semana) desenhados na página: a
 * mesma árvore de nós que o servidor transforma em imagem, com as medidas em
 * `cqw` no lugar de px. Trocar o fundo ou a letra aparece na hora, e o
 * arquivo baixado sai de `/api/share/*.png` com o mesmo desenho.
 */

export type Formato = 'story' | 'feed'

const PROPORCAO: Record<Formato, string> = { story: '9 / 16', feed: '4 / 5' }

const FONTES: Record<keyof CardMetrics, string> = {
  anton: '400 100px Anton',
  archivo: '700 100px Archivo',
  mono: '600 100px "Geist Mono"'
}

let medidas: Promise<CardMetrics> | null = null

/** A largura das letras, medida no canvas depois que as fontes chegam. */
function lerMedidas(): Promise<CardMetrics> {
  medidas ??= Promise.all(
    Object.values(FONTES).map((fonte) => document.fonts.load(fonte))
  ).then(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    const de = (fonte: string) => {
      const vistas = new Map<string, number>()
      return {
        advance(letra: string) {
          let largura = vistas.get(letra)
          if (largura === undefined) {
            if (ctx) ctx.font = fonte
            largura = (ctx?.measureText(letra).width ?? 50) / 100
            vistas.set(letra, largura)
          }
          return largura
        }
      }
    }
    return {
      anton: de(FONTES.anton),
      archivo: de(FONTES.archivo),
      mono: de(FONTES.mono)
    }
  })
  // Fonte que não veio (rede) é pedida de novo no próximo cartaz.
  medidas.catch(() => {
    medidas = null
  })
  return medidas
}

function useMedidas() {
  const [m, setM] = useState<CardMetrics | null>(null)
  useEffect(() => {
    let vivo = true
    lerMedidas().then(
      (lidas) => {
        if (vivo) setM(lidas)
      },
      () => {}
    )
    return () => {
      vivo = false
    }
  }, [])
  return m
}

const SEM_UNIDADE = new Set([
  'lineHeight',
  'fontWeight',
  'opacity',
  'flexGrow',
  'flexShrink'
])

/** Px do cartaz em `cqw`; `u` é 1% da largura dele. */
function estilo(style: Record<string, string | number>, u: number) {
  return Object.fromEntries(
    Object.entries(style).map(([nome, valor]) => [
      nome,
      typeof valor === 'number'
        ? SEM_UNIDADE.has(nome)
          ? valor
          : `${+(valor / u).toFixed(3)}cqw`
        : valor.replace(
            /(-?[\d.]+)px/g,
            (_, px: string) => `${+(Number(px) / u).toFixed(3)}cqw`
          )
    ])
  ) as CSSProperties
}

const camelo = (nome: string) =>
  nome.replace(/-([a-z])/g, (_, letra: string) => letra.toUpperCase())

type Filho = Node | string

function pintar(no: Filho, u: number, chave = 0): ReactNode {
  if (typeof no === 'string') return no
  const { style, children, ...resto } = no.props as {
    style?: Record<string, string | number>
    children?: Filho | Filho[]
  } & Record<string, unknown>
  if (no.type === 'svg')
    return (
      <svg
        key={chave}
        aria-hidden="true"
        viewBox={String(resto.viewBox)}
        style={{
          ...estilo(style ?? {}, u),
          width: `${Number(resto.width) / u}cqw`,
          height: `${Number(resto.height) / u}cqw`
        }}
      >
        {[children].flat().map((filho, i) =>
          typeof filho === 'object'
            ? createElement(filho.type, {
                key: i,
                ...Object.fromEntries(
                  Object.entries(filho.props).map(([k, v]) => [camelo(k), v])
                )
              })
            : null
        )}
      </svg>
    )
  if (no.type === 'img')
    return (
      <img
        key={chave}
        alt=""
        src={String(resto.src)}
        style={estilo(style ?? {}, u)}
      />
    )
  return (
    <div key={chave} style={estilo(style ?? {}, u)}>
      {[children].flat().map((filho, i) => filho && pintar(filho, u, i))}
    </div>
  )
}

function Cartaz({
  montar,
  formato,
  rotulo
}: {
  montar: (m: CardMetrics) => { width: number; node: Node }
  formato: Formato
  rotulo: string
}) {
  const m = useMedidas()
  const pronto = m && montar(m)
  return (
    <div
      className="pm-cartaz"
      role="img"
      aria-label={rotulo}
      style={{ aspectRatio: PROPORCAO[formato] }}
    >
      {pronto ? pintar(pronto.node, pronto.width / 100) : null}
    </div>
  )
}

/** O cartaz da semana, ou o permanente ("Aqui passa jogo") sem jogo. */
export function CartazDaSemana({
  dados,
  formato
}: {
  dados: WeekPosterData
  formato: Formato
}) {
  const n = dados.games.length
  return (
    <Cartaz
      formato={formato}
      montar={(m) => buildWeekPoster(dados, formato, m)}
      rotulo={
        n
          ? `Cartaz da semana com ${n} ${n === 1 ? 'jogo' : 'jogos'}`
          : 'Cartaz permanente: aqui passa jogo'
      }
    />
  )
}

/** O cartão de um jogo, o mesmo de "Compartilhar jogo". */
export function CartaoDoJogo({
  dados,
  opcoes,
  formato
}: {
  dados: ShareCardData
  opcoes: ShareCardOptions
  formato: Formato
}) {
  return (
    <Cartaz
      formato={formato}
      montar={(m) => buildShareCard(dados, opcoes, formato, m)}
      rotulo={`Cartaz de ${dados.sides ? dados.sides.join(' e ') : dados.title}`}
    />
  )
}
