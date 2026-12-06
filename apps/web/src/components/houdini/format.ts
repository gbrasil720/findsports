import {
  BRASILIA_TIME_ZONE,
  brasiliaDay
} from '@findsports_oficial/db/event-window'
import { useEffect, useState } from 'react'

// As colunas são `timestamp` sem fuso, em UTC; o Houdini lê no horário de
// Brasília, que é o de quem opera e o do dono do bar.
const TZ = BRASILIA_TIME_ZONE

export function formatDate(date: Date | string) {
  return new Date(date).toLocaleDateString('pt-BR', { timeZone: TZ })
}

export function formatDateTime(date: Date | string) {
  return new Date(date).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: TZ
  })
}

export function formatTime(date: Date | string) {
  return new Date(date).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TZ
  })
}

const day = (date: Date) => date.toLocaleDateString('pt-BR', { timeZone: TZ })

/** "hoje 14:02", "ontem 22:05" ou "12/10 09:30", no horário de Brasília. */
export function when(value: Date | string, now = new Date()) {
  const date = new Date(value)
  const time = formatTime(date)
  if (brasiliaDay(date) === brasiliaDay(now)) return `hoje ${time}`
  if (brasiliaDay(date) === brasiliaDay(now, -1)) return `ontem ${time}`
  return `${day(date).slice(0, 5)} ${time}`
}

/** "agora", "14 min", "3 h", "2 d": há quanto tempo, sem a palavra "há". */
export function ago(value: Date | string, now = new Date()) {
  const minutes = Math.floor(
    (now.getTime() - new Date(value).getTime()) / 60_000
  )
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

/** "Qui, 22 out · 21:47 em Brasília". */
export function nowLine(now = new Date()) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    now
      .toLocaleDateString('pt-BR', { ...options, timeZone: TZ })
      .replace('.', '')
  const weekday = part({ weekday: 'short' })
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${part({ day: 'numeric' })} ${part({ month: 'short' })} · ${formatTime(now)} em Brasília`
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '?'
  )
}

/** "27,31", "27.31", "1.234,56" ou "27" em centavos; o resto é nulo. */
export function parseReais(text: string): number | null {
  const t = text.trim()
  let normalized: string
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) {
    normalized = t.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+([.,]\d{1,2})?$/.test(t)) {
    normalized = t.replace(',', '.')
  } else {
    return null
  }
  return Math.round(Number(normalized) * 100)
}

/** "38.200" ou "38200" vira 38200; vazio vira 0; o resto (-12, 1,5) é nulo. */
export function parseCount(text: string) {
  const t = text.trim()
  if (!t) return 0
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(t)) return null
  return Number(t.replaceAll('.', ''))
}

/** "qui 3/12" no calendário de Brasília. */
export function shortDay(value: Date | string) {
  const date = new Date(value)
  const weekday = date
    .toLocaleDateString('pt-BR', {
      weekday: 'short',
      timeZone: TZ
    })
    .replace('.', '')
  const [y, m, d] = brasiliaDay(date).split('-')
  return y ? `${weekday} ${Number(d)}/${Number(m)}` : weekday
}

/** "Boa <em>noite</em>." pela hora de Brasília. */
export function greeting(now = new Date()) {
  const hour = Number(
    now.toLocaleString('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: TZ
    })
  )
  if (hour < 5 || hour >= 18) return ['Boa', 'noite'] as const
  if (hour < 12) return ['Bom', 'dia'] as const
  return ['Boa', 'tarde'] as const
}

/**
 * A hora do cabeçalho anda sozinha; no servidor e na hidratação sai a mesma
 * (a do render), e o minuto seguinte só chega no cliente.
 */
export function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
