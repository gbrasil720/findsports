import {
  brasiliaDay,
  BRASILIA_TIME_ZONE as TZ
} from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { firstName, formatTime } from './explore'
import { matchName, type NearBar } from './search'

/*
 * Avisos (19c do design), montados do que já existe: código validado com
 * oferta, jogo dos seus times perto, conquista desbloqueada, dos amigos,
 * pedido recebido e pedido aceito (`friends.notices`) e, de "Bares pra
 * você" (WEB-425), o jogo novo do bar que você pediu para avisar e o jogo que
 * você pediu para lembrar, no dia, e o chamado de amigo (Rodada 24): o que
 * você recebeu, com a resposta, e o "Marina vai também" do que você fez. Ranking e comunidade do design ainda não
 * existem no produto. Contas puras; a tela fica em `app/avisos.tsx`.
 */

const DAY = 86_400_000

export type Notice =
  | {
      id: string
      kind: 'offer'
      at: string
      eventId: string
      barName: string
      offer: string
    }
  | {
      id: string
      kind: 'game'
      at: string
      title: string
      bars: number
      sides: [string, string] | null
      sport: string | null
    }
  | { id: string; kind: 'medal'; at: string; medalId: string }
  | { id: string; kind: 'friend-request'; at: string; person: FriendNotice }
  | { id: string; kind: 'friend-accepted'; at: string; person: FriendNotice }
  | { id: string; kind: 'call'; at: string; call: CallNotice }
  | { id: string; kind: 'call-accepted'; at: string; call: CallNotice }
  | {
      id: string
      /** "Avisar" (23e): o bar publicou jogo do seu esporte ou time. */
      kind: 'alert'
      at: string
      eventId: string
      barId: string
      barName: string
      title: string
      startsAt: string
      sport: string | null
    }
  | {
      id: string
      /** "Lembrar" (23c): o jogo é hoje. */
      kind: 'reminder'
      at: string
      eventId: string
      barId: string
      barName: string
      title: string
    }

type BarGame = {
  eventId: string
  barId: string
  barName: string
  startsAt: string
  championship: string
  participants: string[]
  participantFreeText: string | null
  sportSlug?: string | null
}

/** Uma pessoa de `friends.notices`. */
export type FriendNotice = {
  id: string
  name: string
  image?: string | null
  at: string
  mutual: number
  mutualInitials: string[]
}

/** Um chamado de amigo de `friends.notices` (Rodada 24). */
export type CallNotice = BarGame & {
  id: string
  status: 'pending' | 'going' | 'not_now'
  at: string
  person: { id: string; name: string; image: string | null }
}

/** "Corinthians × Palmeiras · Bar do Zé · hoje 21:30", a linha do chamado. */
export function callLine(call: CallNotice, now: number) {
  const day = dayKey(call.startsAt)
  const when =
    day === dayKey(now)
      ? 'hoje'
      : day === dayKey(now + DAY)
        ? 'amanhã'
        : noticeTime(call.startsAt, now).toLocaleLowerCase('pt-BR')
  return `${gameTitle(call)} · ${call.barName} · ${when} ${formatTime(call.startsAt)}`
}

export type NoticeTab = 'all' | 'games' | 'friends'

/** As abas do design: Tudo, Jogos e Amigos. Conquista só aparece em Tudo. */
export const inTab = (notice: Notice, tab: NoticeTab) =>
  tab === 'all' ||
  (tab === 'friends'
    ? notice.kind === 'friend-request' ||
      notice.kind === 'friend-accepted' ||
      notice.kind === 'call' ||
      notice.kind === 'call-accepted'
    : notice.kind === 'offer' ||
      notice.kind === 'game' ||
      notice.kind === 'alert' ||
      notice.kind === 'reminder')

type MyGame = {
  eventId: string
  barName: string
  startsAt: string
  offer: string | null
  validated: boolean
}

type Medal = { id: string; unlockedAt: string | null }

const dayKey = (date: string | number) => brasiliaDay(date)

/** Até 30 dias para trás; jogos dos seus times, até sete dias à frente. */
export function buildNotices(
  input: {
    mine: MyGame[]
    medals: Medal[]
    /** Os bares perto com jogo dos times da pessoa (`pubs.search` com `teamIds`). */
    teamBars: NearBar[]
    sides: (game: NonNullable<NearBar['nextEvent']>) => [string, string] | null
    /**
     * `friends.notices`: pedido recebido não vence, aceito vale 30 dias; os
     * chamados vêm do servidor já no prazo.
     */
    friends?: {
      requests: FriendNotice[]
      accepted: FriendNotice[]
      calls?: CallNotice[]
      callsAccepted?: CallNotice[]
    }
    /** `recommendations.notices`: Avisar e Lembrar. */
    alerts?: (BarGame & { publishedAt: string })[]
    reminders?: (BarGame & { remindBeforeMinutes?: number | null })[]
  },
  now: number
): Notice[] {
  const old = now - 30 * DAY
  const notices: Notice[] = []
  for (const game of input.mine) {
    const at = new Date(game.startsAt).getTime()
    if (game.validated && game.offer && at >= old && at <= now)
      notices.push({
        id: `offer:${game.eventId}`,
        kind: 'offer',
        at: game.startsAt,
        eventId: game.eventId,
        barName: game.barName,
        offer: game.offer
      })
  }
  for (const medal of input.medals) {
    if (!medal.unlockedAt) continue
    const at = new Date(medal.unlockedAt).getTime()
    if (at >= old)
      notices.push({
        id: `medal:${medal.id}`,
        kind: 'medal',
        at: medal.unlockedAt,
        medalId: medal.id
      })
  }
  const games = new Map<
    string,
    { at: string; bars: number; game: NonNullable<NearBar['nextEvent']> }
  >()
  for (const bar of input.teamBars) {
    const game = bar.nextEvent
    if (!game) continue
    const at = new Date(game.startsAt).getTime()
    if (at < now || at > now + 7 * DAY) continue
    const key = `${matchName(game)}|${game.startsAt}`
    const entry = games.get(key) ?? { at: game.startsAt, bars: 0, game }
    entry.bars += 1
    games.set(key, entry)
  }
  for (const [key, entry] of games)
    notices.push({
      id: `game:${key}`,
      kind: 'game',
      at: entry.at,
      title: matchName(entry.game),
      bars: entry.bars,
      sides: input.sides(entry.game),
      sport: entry.game.sport?.slug ?? null
    })
  for (const person of input.friends?.requests ?? [])
    notices.push({
      id: `friend-request:${person.id}`,
      kind: 'friend-request',
      at: person.at,
      person
    })
  for (const person of input.friends?.accepted ?? [])
    if (new Date(person.at).getTime() >= old)
      notices.push({
        id: `friend-accepted:${person.id}`,
        kind: 'friend-accepted',
        at: person.at,
        person
      })
  for (const call of input.friends?.calls ?? [])
    notices.push({ id: `call:${call.id}`, kind: 'call', at: call.at, call })
  for (const call of input.friends?.callsAccepted ?? [])
    notices.push({
      id: `call-accepted:${call.id}`,
      kind: 'call-accepted',
      at: call.at,
      call
    })
  for (const game of input.alerts ?? [])
    notices.push({
      id: `alert:${game.eventId}`,
      kind: 'alert',
      at: game.publishedAt,
      eventId: game.eventId,
      barId: game.barId,
      barName: game.barName,
      title: gameTitle(game),
      startsAt: game.startsAt,
      sport: game.sportSlug ?? null
    })
  // O lembrete aparece no dia do jogo, ou só a partir de N minutos antes
  // quando foi pedido assim (o "3 h antes" da busca com IA).
  for (const game of input.reminders ?? [])
    if (
      game.remindBeforeMinutes
        ? now >=
          new Date(game.startsAt).getTime() - game.remindBeforeMinutes * 60_000
        : dayKey(game.startsAt) === dayKey(now)
    )
      notices.push({
        id: `reminder:${game.eventId}`,
        kind: 'reminder',
        at: game.startsAt,
        eventId: game.eventId,
        barId: game.barId,
        barName: game.barName,
        title: gameTitle(game)
      })
  return notices.sort(
    (a, b) =>
      Math.abs(new Date(a.at).getTime() - now) -
      Math.abs(new Date(b.at).getTime() - now)
  )
}

/** "Hoje" para o dia de hoje; o resto em "Esta semana" ou "Antes". */
export function noticeSections(notices: Notice[], now: number) {
  const today = dayKey(now)
  const sections: { key: string; title: string; items: Notice[] }[] = [
    { key: 'today', title: 'Hoje', items: [] },
    { key: 'week', title: 'Esta semana', items: [] },
    { key: 'before', title: 'Antes', items: [] }
  ]
  for (const notice of notices) {
    const t = new Date(notice.at).getTime()
    const index =
      dayKey(notice.at) === today ? 0 : Math.abs(t - now) <= 7 * DAY ? 1 : 2
    sections[index]?.items.push(notice)
  }
  return sections.filter((s) => s.items.length)
}

/** A hora para o que é de hoje; o dia da semana para o resto ("QUA"). */
export function noticeTime(at: string, now: number) {
  if (dayKey(at) === dayKey(now))
    return new Date(at).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: TZ
    })
  // Mais de seis dias: o dia da semana confundiria, vai a data ("12 OUT").
  const far = Math.abs(new Date(at).getTime() - now) > 6 * DAY
  return new Date(at)
    .toLocaleDateString(
      'pt-BR',
      far
        ? { day: 'numeric', month: 'short', timeZone: TZ }
        : { weekday: 'short', timeZone: TZ }
    )
    .replace(/\.| de/g, '')
    .toLocaleUpperCase('pt-BR')
}

/** "começa em 2h28", "começa em 12 min" ou "rolando agora". */
export function startsIn(startsAt: string, now: number) {
  const minutes = Math.round((new Date(startsAt).getTime() - now) / 60_000)
  if (minutes <= 0) return null
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  return `${h}h${String(minutes % 60).padStart(2, '0')}`
}

const twoLetters = (name: string) =>
  name
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word[0] ?? ''))
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toLocaleUpperCase('pt-BR')

/**
 * O rodapé do "Seu jogo de hoje" (19c): "MC RL +32 Marina e mais 33 vão".
 * Amigos primeiro, pelo primeiro nome (o servidor só manda quem deixa amigos
 * verem); sem amigo, a contagem; abaixo do piso e sem amigo, "Você vai".
 */
export function todayGoing(
  going: {
    count: number | null
    initials: string[]
    friends: { name: string }[]
  } | null
) {
  const friends = going?.friends ?? []
  const count = going?.count ?? null
  const faces = [
    ...friends.map((f) => twoLetters(f.name)),
    ...(going?.initials ?? [])
  ]
    .filter(Boolean)
    .slice(0, 2)
  const first = friends[0] ? firstName(friends[0].name) : ''
  if (!friends.length)
    return count === null
      ? { faces: [], more: 0, bold: '', rest: 'Você vai' }
      : {
          faces,
          more: count - faces.length,
          bold: '',
          rest: `${count.toLocaleString('pt-BR')} pessoas vão`
        }
  if (count !== null)
    return {
      faces,
      more: Math.max(count - faces.length, 0),
      bold: first,
      rest:
        count > 1
          ? ` e mais ${(count - 1).toLocaleString('pt-BR')} vão`
          : ' vai'
    }
  const others = friends.length - 1
  const second = friends[1] && firstName(friends[1].name)
  return {
    faces,
    more: Math.max(friends.length - faces.length, 0),
    bold: first,
    rest: !others
      ? ' vai'
      : others === 1
        ? ` e ${second} vão`
        : ` e mais ${others} amigos vão`
  }
}

/**
 * Quando o aviso chegou, como no desenho da rodada 5: "agora", "há 12 min",
 * "há 2 h", "ontem", o dia da semana ("seg") e, com mais de seis dias, a
 * data ("12 out"). Horário futuro (o do jogo) não tem tempo: `null`.
 */
export function noticeAgo(at: string, now: number): string | null {
  const ms = now - new Date(at).getTime()
  if (ms < 0) return null
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'agora'
  if (dayKey(at) === dayKey(now))
    return minutes < 60
      ? `há ${minutes} min`
      : `há ${Math.floor(minutes / 60)} h`
  if (dayKey(at) === dayKey(now - DAY)) return 'ontem'
  return noticeTime(at, now).toLocaleLowerCase('pt-BR')
}
