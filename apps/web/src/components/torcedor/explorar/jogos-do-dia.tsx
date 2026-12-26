import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { brasiliaTime } from '@/components/painel/noite'
import {
  type Distintivo,
  diaPorExtenso,
  JOGOS_A_VISTA,
  type JogoDoDia,
  jogosDoDia,
  proximoDia,
  siglaDoTime
} from '@/domain/explorar'

/*
 * O Explorar quando nenhum bar por perto publicou jogo (WEB-578): os jogos do
 * dia, só para ler, e a faixa que diz que falta bar. As medidas estão em
 * `jogos-do-dia.css`.
 */

const LIGAR = 'Avisar quando tiver'
const DESLIGAR = 'Desligar aviso'

type Props = {
  dia: string
  hoje: string
  raio: number
  proximoRaio: number | undefined
  onRaio: (raio: number) => void
  onDia: (dia: string) => void
  /** `pubs.gamesOfDay`; sem resposta ainda, o esqueleto. */
  dados: { games: JogoDoDia[]; nextDay: string | null } | undefined
  erro: boolean
  /** Sem ele, o erro não se resolve tentando de novo. */
  onTentar: (() => void) | undefined
  now: number
  /** "Avisar quando tiver" (`useAvisoDaArea`). */
  avisoDaArea: AvisoDaArea
}

export type AvisoDaArea = {
  /** O que o botão mostra; `esperando` guarda o lugar dele. */
  fase: 'esperando' | 'desligado' | 'ligando' | 'ligado' | 'desligando'
  onMudar: () => void
}

export function JogosDoDia({
  dia,
  hoje,
  raio,
  proximoRaio,
  onRaio,
  onDia,
  dados,
  erro,
  onTentar,
  now,
  avisoDaArea
}: Props) {
  const quando = diaPorExtenso(dia, hoje)
  const lista = dados ? jogosDoDia(dados.games, now) : []
  const { fase } = avisoDaArea
  const ligado = fase === 'ligado' || fase === 'desligando'
  const ocupado = fase === 'ligando' || fase === 'desligando'
  const aviso = `Nenhum bar até ${raio} km publicou jogo ${dia === hoje ? 'hoje' : `para ${quando}`}.`
  return (
    <div className="jp">
      {dados ? (
        lista.length ? (
          <Lista key={dia} lista={lista} />
        ) : (
          <SemJogo
            titulo={
              dia === hoje && dados.games.length
                ? 'Os jogos de hoje já acabaram'
                : `Sem jogo na lista ${quando}`
            }
            proximo={dados.nextDay ? proximoDia(dados.nextDay, hoje) : null}
            onProximo={() => dados.nextDay && onDia(dados.nextDay)}
          />
        )
      ) : erro ? (
        <div className="empty" role="alert">
          <b>Não carregou</b>
          <p>Não deu para buscar os jogos de {quando}.</p>
          {onTentar ? (
            <button className="btn b-ghost sm" type="button" onClick={onTentar}>
              Tentar de novo
            </button>
          ) : null}
        </div>
      ) : (
        <div className="jp-l" role="status" aria-busy="true">
          <span className="sr">Carregando os jogos de {quando}</span>
          {[0, 1, 2, 3].map((n) => (
            <div key={n} className="jp-j jp-esq" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          ))}
        </div>
      )}
      <div className="jp-n">
        <div role="status">
          {/* A chave refaz o texto quando ele muda, para a opacidade entrar. */}
          <p key={ligado ? `ligado-${raio}` : aviso}>
            {ligado ? (
              <>
                Aviso ligado. Mandamos um <span className="jp-nq">e-mail</span>{' '}
                quando um bar até {raio} km publicar jogo.
              </>
            ) : (
              aviso
            )}
          </p>
        </div>
        {proximoRaio ? (
          <button
            className="jp-km"
            type="button"
            onClick={() => onRaio(proximoRaio)}
          >
            Ver até {proximoRaio} km
          </button>
        ) : null}
        {/* Um botão só, que troca de papel: o foco fica nele. */}
        <button
          className={`btn sm jp-av ${ligado ? 'b-ghost' : 'b-ink'}`}
          type="button"
          hidden={fase === 'esperando'}
          aria-disabled={ocupado}
          onClick={ocupado ? undefined : avisoDaArea.onMudar}
        >
          {/* Salvando, o botão guarda a largura do rótulo parado. */}
          {ocupado ? (
            <span className="jp-av-l" aria-hidden="true">
              {ligado ? DESLIGAR : LIGAR}
            </span>
          ) : null}
          <span key={fase}>
            {fase === 'ligando'
              ? 'Ligando…'
              : fase === 'desligando'
                ? 'Desligando…'
                : ligado
                  ? DESLIGAR
                  : LIGAR}
          </span>
        </button>
      </div>
    </div>
  )
}

function SemJogo({
  titulo,
  proximo,
  onProximo
}: {
  titulo: string
  proximo: { frase: string; botao: string } | null
  onProximo: () => void
}) {
  return (
    <div className="empty">
      <b>{titulo}</b>
      <p>{proximo?.frase ?? 'Nenhum jogo na lista nos próximos dias.'}</p>
      {proximo ? (
        <button className="btn b-ghost sm" type="button" onClick={onProximo}>
          {proximo.botao}
        </button>
      ) : null}
    </div>
  )
}

const maiorPalavra = (texto: string) =>
  Math.max(...texto.split(/\s+/).map((p) => p.length))

/**
 * Quantas letras a linha tem de acomodar sem quebrar palavra: no celular o
 * nome encolhe só quando elas não cabem ("Corinthians × Internacional").
 */
function letras({ sides, championship }: JogoDoDia) {
  if (!sides) return undefined
  const [a, b] = sides.map(maiorPalavra)
  return {
    '--times': a + b,
    '--time': Math.max(a, b),
    // O horário ocupa o mesmo que 7 letras do campeonato.
    '--camp': Math.max(7, maiorPalavra(championship))
  } as CSSProperties
}

/** Remontada a cada dia: "Ver mais" volta a fechar. */
function Lista({ lista }: { lista: ReturnType<typeof jogosDoDia> }) {
  const [aberta, setAberta] = useState(false)
  const nova = useRef<HTMLLIElement>(null)
  // O botão some ao abrir: o foco segue para a primeira linha nova.
  useEffect(() => {
    if (aberta) nova.current?.focus()
  }, [aberta])
  const resto = lista.length - JOGOS_A_VISTA
  return (
    <>
      <ul className="jp-l">
        {(aberta ? lista : lista.slice(0, JOGOS_A_VISTA)).map(
          ({ jogo, aoVivo }, i) => (
            <li
              key={jogo.key}
              ref={i === JOGOS_A_VISTA ? nova : undefined}
              tabIndex={aberta && i === JOGOS_A_VISTA ? -1 : undefined}
              className={[
                'jp-j',
                aoVivo && i === 0 ? 'vivo' : '',
                jogo.sides ? '' : 'um',
                i >= JOGOS_A_VISTA ? 'nova' : ''
              ]
                .filter(Boolean)
                .join(' ')}
              style={letras(jogo)}
            >
              <Jogo jogo={jogo} aoVivo={aoVivo} cartao={aoVivo && i === 0} />
            </li>
          )
        )}
      </ul>
      {!aberta && resto > 0 ? (
        <div className="jp-mais">
          <button
            className="btn b-ghost sm"
            type="button"
            onClick={() => setAberta(true)}
          >
            Ver mais {resto} {resto === 1 ? 'jogo' : 'jogos'}
          </button>
        </div>
      ) : null}
    </>
  )
}

function Jogo({
  jogo,
  aoVivo,
  cartao
}: {
  jogo: JogoDoDia
  aoVivo: boolean
  cartao: boolean
}) {
  const inicio = brasiliaTime(jogo.startsAt)
  const hora = <time dateTime={jogo.startsAt}>{inicio}</time>
  const meio = (
    <>
      <span className="jp-h">
        {aoVivo ? (
          <>
            <i className="pulse" />
            AO VIVO
          </>
        ) : (
          inicio
        )}
      </span>
      {cartao ? <span className="jp-c">começou {inicio}</span> : null}
      {jogo.sides ? null : <span className="jp-t">{jogo.title}</span>}
      <span className="jp-c">{jogo.championship}</span>
    </>
  )
  return (
    <>
      {/* Na tela a hora fica entre os times; a leitura é na ordem da frase. */}
      <span className="sr">
        {aoVivo ? 'Ao vivo, ' : ''}
        {jogo.title}, {aoVivo ? 'começou ' : ''}
        {hora}, {jogo.championship}
      </span>
      {jogo.sides ? (
        <>
          <Lado nome={jogo.sides[0]} cores={jogo.badges[0]} />
          <span className="jp-m" aria-hidden="true">
            {meio}
          </span>
          <Lado nome={jogo.sides[1]} cores={jogo.badges[1]} fora />
        </>
      ) : (
        <span className="jp-m" aria-hidden="true">
          {meio}
        </span>
      )}
    </>
  )
}

function Lado({
  nome,
  cores,
  fora
}: {
  nome: string
  cores: Distintivo | null
  fora?: boolean
}) {
  return (
    <span className={fora ? 'jp-s fora' : 'jp-s'} aria-hidden="true">
      <span
        className="jp-b"
        style={
          cores
            ? ({
                '--cor': cores.main,
                '--faixa': cores.stripe,
                '--letra': cores.ink
              } as CSSProperties)
            : undefined
        }
      >
        {cores?.code ?? siglaDoTime(nome)}
      </span>
      <span className="jp-t">{nome}</span>
    </span>
  )
}
