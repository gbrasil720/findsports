import { eventCount } from '@findsports_oficial/db/event-noun'
import { type CSSProperties, useEffect, useRef } from 'react'
import { brasiliaTime, longDayLabel } from '@/components/painel/noite'
import { estadoDoJogo, type JogoDaRegua, regua } from '@/domain/explorar'

/*
 * A régua da noite do protótipo (`.night`): os jogos do dia em faixas, das
 * 16h às 2h, com o "agora" em vermelho. No celular vira o carrossel (`.gcar`).
 */

type Dia = { day: string; rotulo: string }

type Props = {
  dias: Dia[]
  /** Quanto passa em cada dia (`pubs.gameDays`); sem resposta, sem número. */
  contagem?: Map<string, number>
  dia: string
  onDia: (day: string) => void
  jogos: JogoDaRegua[]
  escolhido: string | undefined
  onJogo: (key: string) => void
  now: number
  /** Nenhum bar por perto publicou no dia: ficam os dias, sai a régua. */
  soDias?: boolean
}

export function Dias({
  dias,
  contagem,
  dia,
  onDia
}: Pick<Props, 'dias' | 'contagem' | 'dia' | 'onDia'>) {
  const ref = useRef<HTMLDivElement>(null)
  // A semana não cabe no celular: o dia escolhido (o do link, inclusive) vem à vista.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao trocar de dia
  useEffect(() => {
    const el = ref.current
    const sel = el?.querySelector<HTMLElement>('button.on')
    if (!el || !sel) return
    el.scrollLeft = sel.offsetLeft + sel.offsetWidth / 2 - el.clientWidth / 2
  }, [dia])
  return (
    <div ref={ref} className="days" role="tablist" aria-label="Dia">
      {dias.map((d) => {
        const n = contagem?.get(d.day)
        const vazio = n === 0
        return (
          <button
            key={d.day}
            type="button"
            role="tab"
            aria-selected={d.day === dia}
            aria-label={
              n === undefined
                ? undefined
                : `${d.rotulo}, ${vazio ? 'nada marcado perto' : `${n} na tela`}`
            }
            className={
              [d.day === dia ? 'on' : '', vazio ? 'off' : '']
                .filter(Boolean)
                .join(' ') || undefined
            }
            onClick={() => onDia(d.day)}
          >
            {d.rotulo}
            {contagem ? (
              <span className="n" aria-hidden>
                {vazio || n === undefined ? '—' : n}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

function Rotulo({
  jogo,
  now,
  curto
}: {
  jogo: JogoDaRegua
  now: number
  curto?: boolean
}) {
  const estado = estadoDoJogo(jogo, now)
  return (
    <>
      <span className="t1">
        <span>
          {estado === 'live' ? (
            <>
              <span className="pulse" />
              <span className="lv">AO VIVO ·&nbsp;</span>
              <span className="co">começou&nbsp;</span>
            </>
          ) : null}
          <span className="hr">{brasiliaTime(jogo.startsAt)}</span>
          <span className="ch">&nbsp;· {jogo.championship}</span>
        </span>
        <span>{estado === 'past' ? (curto ? 'fim' : 'encerrado') : ''}</span>
      </span>
      <span className="t2">
        <b>{jogo.title}</b>
        <span className="n">
          {curto
            ? jogo.bars.length
            : `${jogo.bars.length} ${jogo.bars.length === 1 ? 'bar' : 'bares'}`}
        </span>
      </span>
    </>
  )
}

export function Regua({
  dias,
  contagem,
  dia,
  onDia,
  jogos,
  escolhido,
  onJogo,
  now,
  soDias
}: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const { horas, faixas, lanes, agora, minWidth } = regua(jogos, dia, now)

  // Abre com o jogo escolhido no meio da régua, como no protótipo.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao trocar de dia ou de jogo
  useEffect(() => {
    const el = wrap.current
    const sel = el?.querySelector<HTMLElement>('.gm.sel')
    if (!el || !sel) return
    el.scrollLeft = sel.offsetLeft + sel.offsetWidth / 2 - el.clientWidth / 2
  }, [dia, escolhido])

  return (
    <section className="night" aria-label="O que passa no dia">
      <div className="night-h">
        <Dias dias={dias} contagem={contagem} dia={dia} onDia={onDia} />
        <span className="now">
          {longDayLabel(dia)}
          {agora !== null ? (
            <>
              {' '}
              · agora <b>{brasiliaTime(new Date(now))}</b>
            </>
          ) : null}{' '}
          · {eventCount(jogos.map((j) => j.sport?.slug))} com bar perto
        </span>
      </div>
      {soDias ? null : (
        <div className="rule-wrap" ref={wrap}>
          <div
            className="rule"
            style={{ minWidth, height: 36 + lanes * 63 + 4 }}
          >
            <div className="hours">
              {horas.map((h) => (
                <span key={h.at} style={{ left: `${h.at}%` }}>
                  {String(h.hora).padStart(2, '0')}h
                </span>
              ))}
            </div>
            <div
              className="grid"
              style={{ backgroundSize: `${100 / (horas.length - 1)}% 100%` }}
            />
            {agora !== null ? (
              <div
                className="nowline"
                style={{ left: `${agora}%`, '--at': agora } as CSSProperties}
              />
            ) : null}
            {faixas.map(({ jogo, left, width, lane }) => {
              const estado = estadoDoJogo(jogo, now)
              const sel = jogo.key === escolhido
              return (
                <button
                  key={jogo.key}
                  type="button"
                  className={`gm${estado === 'next' ? '' : ` ${estado}`}${sel ? ' sel' : ''}`}
                  aria-pressed={sel}
                  onClick={() => onJogo(jogo.key)}
                  style={{
                    left: `calc(${left}% + 3px)`,
                    width: `calc(${width}% - 6px)`,
                    top: 36 + lane * 63
                  }}
                >
                  <Rotulo jogo={jogo} now={now} />
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

export function Carrossel({
  jogos,
  escolhido,
  onJogo,
  now
}: Pick<Props, 'jogos' | 'escolhido' | 'onJogo' | 'now'>) {
  const wrap = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao trocar de jogo
  useEffect(() => {
    const el = wrap.current
    const sel = el?.querySelector<HTMLElement>('.gm.sel')
    if (el && sel) el.scrollLeft = sel.offsetLeft - 16
  }, [escolhido])
  return (
    <div className="gcar" ref={wrap}>
      {jogos.map((jogo) => {
        const estado = estadoDoJogo(jogo, now)
        const sel = jogo.key === escolhido
        return (
          <button
            key={jogo.key}
            type="button"
            className={`gm${estado === 'next' ? '' : ` ${estado}`}${sel ? ' sel' : ''}`}
            aria-pressed={sel}
            onClick={() => onJogo(jogo.key)}
          >
            <Rotulo jogo={jogo} now={now} curto />
          </button>
        )
      })}
    </div>
  )
}
