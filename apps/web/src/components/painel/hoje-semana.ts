import type { Bolacha } from '@findsports_oficial/api/lib/bolacha'
import { WEEK_DAYS } from '@findsports_oficial/api/lib/share-card/week'
import { EVENT_CHANNEL_MAX_LENGTH } from '@findsports_oficial/db/event-limits'
import {
  brasiliaDay,
  brasiliaDayStart,
  fromBrasiliaLocal,
  hasEventEnded
} from '@findsports_oficial/db/event-window'
import type { AdminEvent } from '@/components/admin/admin-model'
import { plural } from '@/lib/plural'
import { isDraft } from './dados'
import { brasiliaTime, eventTitle, shiftDay } from './noite'
import type { SugestaoDeJogo } from './sugestoes-de-jogo'

/*
 * A semana da tela Hoje: os jogos do bar (no ar e em rascunho) e as sugestões
 * numa lista só, dos próximos 7 dias, a mesma janela do cartaz da semana
 * (`share-card/week-data.ts`).
 */

/** Quantas linhas a tela completa com sugestão. */
const SEMANA = 6

/** O que o dono corrigiu numa sugestão que ainda não foi ao ar. */
export type Ajuste = { startsAt: string; canal: string }

export type JogoDaSemana = {
  /** Dia e título: a hora corrigida e a ida ao ar continuam a mesma linha. */
  chave: string
  /** O jogo do bar; a sugestão não tem. */
  evento: AdminEvent | null
  sugestao: SugestaoDeJogo | null
  noAr: boolean
  /** Ordem em que combina com o bar: a dos rascunhos e a das sugestões. */
  relevancia: number
  titulo: string
  campeonato: string
  bolacha: Bolacha | undefined
  startsAt: string
  canal: string
}

/** O canal da sugestão, só quando é certo. */
function canalDaSugestao(s: SugestaoDeJogo) {
  if (s.channelConfirmed === false || !s.channels?.length) return ''
  const dois = s.channels.slice(0, 2).join(' e ')
  return dois.length <= EVENT_CHANNEL_MAX_LENGTH
    ? dois
    : (s.channels[0] ?? '').slice(0, EVENT_CHANNEL_MAX_LENGTH)
}

const chaveDe = (startsAt: string, titulo: string) =>
  `${brasiliaDay(startsAt)}|${titulo}`

/** Quando acaba a janela da semana, a mesma do cartaz. */
export const fimDaSemana = (now: number) =>
  brasiliaDayStart(brasiliaDay(now, WEEK_DAYS)).getTime()

export function montarSemana(
  eventos: readonly AdminEvent[],
  sugestoes: readonly SugestaoDeJogo[],
  ajustes: Record<string, Ajuste>,
  now: number,
  /** Id do catálogo que o e-mail da segunda abriu: entra sempre, na frente. */
  foco?: string
): JogoDaSemana[] {
  const fim = fimDaSemana(now)
  const comecou = (startsAt: string) => Date.parse(startsAt) < now
  const naSemana = (jogo: Pick<AdminEvent, 'startsAt' | 'endsAt'>) =>
    Date.parse(jogo.startsAt) < fim && !hasEventEnded(jogo, now)
  const vistas = new Set<string>()
  // O mesmo título duas vezes no dia: o id separa as linhas.
  const unica = (chave: string, id: string) => {
    const livre = vistas.has(chave) ? `${chave}|${id}` : chave
    vistas.add(livre)
    return livre
  }
  const doBar = eventos
    .filter(
      (evento) =>
        naSemana(evento) && !(isDraft(evento) && comecou(evento.startsAt))
    )
    .map((evento, i): JogoDaSemana => {
      const titulo = eventTitle(evento)
      return {
        chave: unica(chaveDe(evento.startsAt, titulo), evento.id),
        evento,
        sugestao: null,
        noAr: !isDraft(evento),
        relevancia: i,
        titulo,
        campeonato: evento.championship,
        bolacha: evento.bolacha,
        startsAt: evento.startsAt,
        canal: evento.channel ?? ''
      }
    })
  const cabem = sugestoes
    .filter((s) => !vistas.has(chaveDe(s.startsAt, s.title)))
    .map((sugestao) => {
      const { startsAt, title, key } = sugestao
      const chave = unica(chaveDe(startsAt, title), key)
      const ajuste = ajustes[chave]
      const canal = canalDaSugestao(sugestao)
      return { chave, sugestao, ajuste, ...(ajuste ?? { startsAt, canal }) }
    })
    // A hora que o dono corrigiu pode ser a de um jogo que já começou.
    .filter(
      ({ ajuste, startsAt }) =>
        naSemana({ startsAt, endsAt: null }) && (ajuste || !comecou(startsAt))
    )
  const pedida = cabem.filter((s) => foco && s.sugestao.catalogId === foco)
  const novas = [...pedida, ...cabem.filter((s) => !pedida.includes(s))]
    .slice(0, Math.max(pedida.length, SEMANA - doBar.length))
    .map(
      ({ chave, sugestao, startsAt, canal }, i): JogoDaSemana => ({
        chave,
        evento: null,
        sugestao,
        noAr: false,
        relevancia: doBar.length + i,
        titulo: sugestao.title,
        campeonato: sugestao.championship,
        bolacha: sugestao.bolacha,
        startsAt,
        canal
      })
    )
  return [...doBar, ...novas].sort(
    (a, b) =>
      Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
      a.relevancia - b.relevancia
  )
}

/**
 * Os jogos marcados na semana pronta. Sem escolha do dono, entram os que mais
 * combinam, até o limite do plano (`null` é sem limite).
 */
export function marcados(
  jogos: readonly JogoDaSemana[],
  escolhas: Record<string, boolean>,
  limite: number | null
): Set<string> {
  const ordem = [...jogos].sort((a, b) => a.relevancia - b.relevancia)
  return new Set(
    ordem
      .filter((jogo, i) => escolhas[jogo.chave] ?? i < (limite ?? Infinity))
      .map((jogo) => jogo.chave)
  )
}

const DIAS = [
  'Domingo',
  'Segunda',
  'Terça',
  'Quarta',
  'Quinta',
  'Sexta',
  'Sábado'
]

/** "Hoje", "Amanhã" ou "Sábado": a semana tem um de cada. */
export function diaDoJogo(startsAt: string, now: number): string {
  const dia = brasiliaDay(startsAt)
  const hoje = brasiliaDay(now)
  if (dia === hoje) return 'Hoje'
  if (dia === shiftDay(hoje, 1)) return 'Amanhã'
  return DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()] ?? ''
}

/** "Hoje", "Sáb" ou, depois da semana, "14/01", para as bolachas pequenas. */
export const diaCurto = (startsAt: string, now: number) =>
  brasiliaDay(startsAt) === brasiliaDay(now)
    ? 'Hoje'
    : Date.parse(startsAt) >= fimDaSemana(now)
      ? brasiliaDay(startsAt).split('-').slice(1).reverse().join('/')
      : (DIAS[
          new Date(`${brasiliaDay(startsAt)}T12:00:00Z`).getUTCDay()
        ]?.slice(0, 3) ?? '')

/** "Sábado 18:30, Globo". */
export const quandoEOnde = (jogo: JogoDaSemana, now: number) =>
  `${diaDoJogo(jogo.startsAt, now)} ${brasiliaTime(jogo.startsAt)}${jogo.canal ? `, ${jogo.canal}` : ''}`

/** Outra hora no mesmo dia de Brasília. */
export const comOutraHora = (startsAt: string, hora: string) =>
  fromBrasiliaLocal(`${brasiliaDay(startsAt)}T${hora}`)

export const juntar = (itens: readonly string[]) =>
  itens.length > 1
    ? `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`
    : (itens[0] ?? '')

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? nome

/** "Mariana e Rafael marcaram que vão": gente com nome, até quatro. */
export const quemMarcou = (nomes: readonly string[]) =>
  `${juntar(nomes.map(primeiroNome))} ${plural(nomes.length, 'marcou que vai', 'marcaram que vão')}`

export const quemChegou = (nomes: readonly string[]) =>
  `${juntar(nomes.map(primeiroNome))} ${plural(nomes.length, 'chegou', 'chegaram')}`

/** Por que passar este jogo, com o que sabemos dele. */
export function motivo(s: SugestaoDeJogo): string {
  if (s.reason) return `${s.reason}.`
  const bares = s.barsInNeighborhood
  return [
    s.fansInCity
      ? `${s.fansInCity.toLocaleString('pt-BR')} torcedores na cidade.`
      : null,
    bares == null
      ? 'Outros bares da cidade já anunciaram.'
      : bares === 0
        ? 'Na Onside, só você no bairro.'
        : `${bares} ${plural(bares, 'bar do bairro já anunciou', 'bares do bairro já anunciaram')}.`
  ]
    .filter(Boolean)
    .join(' ')
}
