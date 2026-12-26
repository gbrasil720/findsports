import {
  getEventEnd,
  hasEventEnded,
  isEventLive
} from '@findsports_oficial/db/event-window'
import { brasiliaTime, shiftDay } from '@/components/painel/noite'

/*
 * Contas do Explorar do web do torcedor (WEB-501): os dias da régua, a régua
 * em faixas, o filtro e a ordem dos bares de um jogo. Sem React, para o teste.
 */

const MINUTE = 60_000

/** O que a régua e a lista leem de um jogo (`pubs.gameBoard`). */
export type JogoDaRegua = {
  key: string
  title: string
  championship: string
  startsAt: string
  endsAt: string | null
  /** O esporte, para o nome do evento ("esta corrida"); sem ele, "jogo". */
  sport?: { slug: string; name: string }
  bars: BarDoJogo[]
}

export type BarDoJogo = {
  eventId: string
  barId: string
  name: string
  neighborhood: string
  photoUrl: string | null
  latitude: number
  longitude: number
  distanceKm: number
  elite: boolean
  amenities: number[]
  onBigScreen: boolean
  withSound: boolean
  offer: string | null
  rating: { total: number; stars: number | null } | null
  closes: string | null
  attendanceEnabled: boolean
  going: { count: number; initials: string[] } | null
  classic: { reason: string; ruleVersion: number } | null
}

/** Elite num clássico: vai na frente na ordem padrão e conta como entrega. */
export const eliteNoClassico = (bar: BarDoJogo) =>
  bar.elite && bar.classic !== null

const WEEKDAY = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'UTC',
  weekday: 'short'
})

/**
 * A semana a partir de hoje: "Hoje", "Amanhã", "Qui 10" até o sétimo dia, o
 * mesmo alcance do `pubs.gameDays`. Um dia escolhido mais à frente (link de
 * post com `?dia=`) entra no fim; dia passado não entra.
 */
export function diasDaRegua(
  hoje: string,
  escolhido?: string
): { day: string; rotulo: string }[] {
  const dias = [0, 1, 2, 3, 4, 5, 6].map((n) => shiftDay(hoje, n))
  // `?dia=2026-99-99` passa no formato da rota: só entra data que existe.
  const existe =
    escolhido !== undefined &&
    !Number.isNaN(Date.parse(`${escolhido}T12:00:00Z`)) &&
    new Date(`${escolhido}T12:00:00Z`).toISOString().slice(0, 10) === escolhido
  if (existe && escolhido > dias[6]) dias.push(escolhido)
  return dias.map((day, n) => {
    if (n === 0) return { day, rotulo: 'Hoje' }
    if (n === 1) return { day, rotulo: 'Amanhã' }
    const semana = WEEKDAY.format(new Date(`${day}T12:00:00.000Z`)).replace(
      '.',
      ''
    )
    return {
      day,
      rotulo: `${semana[0]?.toUpperCase()}${semana.slice(1)} ${Number(day.slice(8))}`
    }
  })
}

/** Minutos desde a meia-noite de Brasília do dia `day`. */
function minutosNoDia(at: Date | string, day: string): number {
  const [h = 0, m = 0] = brasiliaTime(at).split(':').map(Number)
  const dia =
    new Date(at).getTime() >=
    new Date(`${shiftDay(day, 1)}T03:00:00Z`).getTime()
  return h * 60 + m + (dia ? 24 * 60 : 0)
}

export type EstadoDoJogo = 'past' | 'live' | 'next'

export function estadoDoJogo(
  jogo: { startsAt: string; endsAt: string | null },
  now: number
): EstadoDoJogo {
  const inicio = new Date(jogo.startsAt).getTime()
  if (getEventEnd(jogo).getTime() <= now) return 'past'
  return inicio <= now ? 'live' : 'next'
}

export type FaixaDaRegua = {
  jogo: JogoDaRegua
  /** Início e largura em % da régua. */
  left: number
  width: number
  lane: number
}

/**
 * A régua do dia: das 16h às 2h, como no protótipo, esticada em horas cheias
 * para caber um jogo da tarde ou da madrugada. Jogos que se cruzam vão em
 * faixas.
 */
export function regua(jogos: JogoDaRegua[], day: string, now: number) {
  const spans = jogos
    .map((jogo) => {
      const start = minutosNoDia(jogo.startsAt, day)
      const length = Math.max(
        60,
        (getEventEnd(jogo).getTime() - new Date(jogo.startsAt).getTime()) /
          MINUTE
      )
      return { jogo, start, end: start + length }
    })
    .sort((a, b) => a.start - b.start)
  const from = Math.min(
    16 * 60,
    ...spans.map((s) => Math.floor(s.start / 60) * 60)
  )
  const to = Math.max(26 * 60, ...spans.map((s) => Math.ceil(s.end / 60) * 60))
  const width = to - from
  const at = (minutes: number) => ((minutes - from) / width) * 100

  const laneEnds: number[] = []
  const faixas: FaixaDaRegua[] = spans.map(({ jogo, start, end }) => {
    let lane = laneEnds.findIndex((fim) => fim <= start)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = end
    const left = at(start)
    return { jogo, left, width: at(end) - left, lane }
  })
  const agora = minutosNoDia(new Date(now), day)
  const hoje = new Date(now).getTime() >= new Date(`${day}T03:00:00Z`).getTime()
  return {
    horas: Array.from({ length: width / 60 + 1 }, (_, i) => ({
      hora: (from / 60 + i) % 24,
      at: ((i * 60) / width) * 100
    })),
    faixas,
    lanes: Math.max(1, laneEnds.length),
    agora: hoje && agora >= from && agora <= to ? at(agora) : null,
    /** Largura mínima em px: 98 por hora, como os 980 px do protótipo. */
    minWidth: (width / 60) * 98
  }
}

/** O jogo que a lista abre: o escolhido, senão o ao vivo, senão o próximo. */
export function jogoInicial(
  jogos: JogoDaRegua[],
  escolhido: string | undefined,
  now: number
): JogoDaRegua | undefined {
  return (
    jogos.find((jogo) => jogo.key === escolhido) ??
    jogos.find((jogo) => estadoDoJogo(jogo, now) === 'live') ??
    jogos.find((jogo) => estadoDoJogo(jogo, now) === 'next') ??
    jogos[jogos.length - 1]
  )
}

const dobrar = (texto: string) =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export type Ordem = 'perto' | 'gente' | 'nota'

/** Os bares do jogo que passam nos filtros, na ordem escolhida. */
export function baresDoJogo(
  jogo: JogoDaRegua | undefined,
  filtros: { amenities: number[]; oferta: boolean; busca: string; ordem: Ordem }
): BarDoJogo[] {
  if (!jogo) return []
  const busca = dobrar(filtros.busca.trim())
  const jogoCasa = busca
    ? dobrar(`${jogo.title} ${jogo.championship}`).includes(busca)
    : true
  const lista = jogo.bars.filter(
    (bar) =>
      filtros.amenities.every((id) => bar.amenities.includes(id)) &&
      (!filtros.oferta || bar.offer !== null) &&
      (jogoCasa || dobrar(`${bar.name} ${bar.neighborhood}`).includes(busca))
  )
  const porPerto = (a: BarDoJogo, b: BarDoJogo) => a.distanceKm - b.distanceKm
  if (filtros.ordem === 'gente') {
    return lista.sort(
      (a, b) => (b.going?.count ?? 0) - (a.going?.count ?? 0) || porPerto(a, b)
    )
  }
  if (filtros.ordem === 'nota') {
    return lista.sort(
      (a, b) =>
        (b.rating?.stars ?? 0) - (a.rating?.stars ?? 0) || porPerto(a, b)
    )
  }
  // "Entrega nos clássicos" (WEB-130), como na busca: na ordem padrão o
  // Elite do clássico vem antes, e entre eles vale a distância.
  return lista.sort(
    (a, b) =>
      Number(eliteNoClassico(b)) - Number(eliteNoClassico(a)) || porPerto(a, b)
  )
}

/** "450 m" ou "1,2 km". */
export function distancia(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`
  return `${km.toFixed(1).replace('.', ',')} km`
}

/** Os jogos que casam com a busca: pelo título, campeonato ou um bar dele. */
export function jogosDaBusca(jogos: JogoDaRegua[], busca: string) {
  const termo = dobrar(busca.trim())
  if (!termo) return jogos
  return jogos.filter(
    (jogo) =>
      dobrar(`${jogo.title} ${jogo.championship}`).includes(termo) ||
      jogo.bars.some((bar) =>
        dobrar(`${bar.name} ${bar.neighborhood}`).includes(termo)
      )
  )
}

/** Bar perto sem jogo publicado no dia (`pubs.barsWithoutGame`). */
export type BarSemJogo = {
  barId: string
  name: string
  neighborhood: string
  photoUrl: string | null
  latitude: number
  longitude: number
  distanceKm: number
  amenities: number[]
  opening: {
    open: boolean
    closes: string | null
    opens: { day: string; time: string } | null
  } | null
}

/**
 * Os sem jogo que seguem os filtros da tela, do mais perto ao mais longe. As
 * características valem igual; a busca só pelo nome e o bairro (time e
 * campeonato são de jogo); "Oferta da casa" é de um jogo, então os tira.
 */
export function baresSemJogo(
  bares: BarSemJogo[],
  filtros: { amenities: number[]; oferta: boolean; busca: string }
): BarSemJogo[] {
  if (filtros.oferta) return []
  const busca = dobrar(filtros.busca.trim())
  return bares
    .filter(
      (bar) =>
        filtros.amenities.every((id) => bar.amenities.includes(id)) &&
        (!busca || dobrar(`${bar.name} ${bar.neighborhood}`).includes(busca))
    )
    .sort((a, b) => a.distanceKm - b.distanceKm)
}

/** "Aberto até 02:00", "Abre hoje às 17:00", "Fechado"; nulo sem horário. */
export function abertoAgora(opening: BarSemJogo['opening']): string | null {
  if (!opening) return null
  if (opening.open)
    return opening.closes ? `Aberto até ${opening.closes}` : 'Aberto agora'
  if (opening.opens) return `Abre ${opening.opens.day} às ${opening.opens.time}`
  return 'Fechado'
}

/** Sigla e cores do time: `ink` é a letra, sobre `main`; `stripe`, a faixa. */
export type Distintivo = {
  code: string
  main: string
  stripe: string
  ink: string
}

/** Um jogo da lista da semana, com ou sem bar passando (`pubs.gamesOfDay`). */
export type JogoDoDia = {
  key: string
  title: string
  /** Os dois lados do confronto; nulo numa corrida, por exemplo. */
  sides: [string, string] | null
  /** O distintivo de cada lado; nulo no time sem cor cadastrada. */
  badges: [Distintivo | null, Distintivo | null]
  championship: string
  startsAt: string
}

/** Quantos jogos a lista mostra antes do "Ver mais", contando o ao vivo. */
export const JOGOS_A_VISTA = 4

/**
 * Os jogos do dia que ainda valem, para a tela sem bar por perto (WEB-578): os
 * ao vivo primeiro, depois os próximos, por horário. O que acabou sai.
 */
export function jogosDoDia(
  jogos: JogoDoDia[],
  now: number
): { jogo: JogoDoDia; aoVivo: boolean }[] {
  const lista = jogos
    .map((jogo) => ({ ...jogo, endsAt: null }))
    .filter((jogo) => !hasEventEnded(jogo, now))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((jogo) => ({ jogo, aoVivo: isEventLive(jogo, now) }))
  return [...lista.filter((j) => j.aoVivo), ...lista.filter((j) => !j.aoVivo)]
}

/** "FLA": as três primeiras letras do nome, sem acento, em maiúsculas. */
export const siglaDoTime = (nome: string) =>
  nome
    .normalize('NFD')
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 3)
    .toUpperCase()

const WEEKDAY_LONG = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'UTC',
  weekday: 'long'
})

/** "domingo", "sexta": sem o "-feira". */
const diaDaSemana = (day: string) =>
  WEEKDAY_LONG.format(new Date(`${day}T12:00:00.000Z`)).split('-')[0]

/** O dia no meio da frase: "hoje", "amanhã" ou "domingo, 27". */
export function diaPorExtenso(day: string, hoje: string): string {
  if (day === hoje) return 'hoje'
  if (day === shiftDay(hoje, 1)) return 'amanhã'
  return `${diaDaSemana(day)}, ${Number(day.slice(8))}`
}

/** O convite para o próximo dia com jogo: a frase e o botão. */
export function proximoDia(day: string, hoje: string) {
  const amanha = day === shiftDay(hoje, 1)
  const semana = diaDaSemana(day)
  return {
    frase: amanha
      ? `O próximo é amanhã, ${semana}.`
      : `O próximo é ${diaPorExtenso(day, hoje)}.`,
    botao: `Ver jogos de ${amanha ? 'amanhã' : semana}`
  }
}

/**
 * O aviso ligado é o desta tela? O raio tem de ser o mesmo, e o ponto, que o
 * servidor guarda arredondado, pode variar um pouco: o GPS muda alguns metros
 * a cada leitura e cairia no arredondamento vizinho.
 */
export function mesmaArea(
  aviso: { latitude: number; longitude: number; radiusKm: number },
  centro: { lat: number; lng: number },
  raio: number
): boolean {
  return (
    aviso.radiusKm === raio &&
    Math.abs(aviso.latitude - centro.lat) < 0.015 &&
    Math.abs(aviso.longitude - centro.lng) < 0.015
  )
}
