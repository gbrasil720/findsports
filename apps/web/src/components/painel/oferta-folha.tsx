import type { Bolacha as BolachaDoJogo } from '@findsports_oficial/api/lib/bolacha'
import {
  effectiveHouseOffer,
  type GameHouseOffer,
  gameHouseOfferFromForm
} from '@findsports_oficial/api/lib/house-offer'
import { hasEventEnded } from '@findsports_oficial/db/event-window'
import {
  HOUSE_OFFER_MAX_LENGTH,
  normalizeHouseOffer
} from '@findsports_oficial/db/house-offer'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import Loader from 'reicon-react/icons/Loader'
import { toast } from 'sonner'
import type { AdminEvent } from '@/components/admin/admin-model'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { isDraft, useReler } from './dados'
import { FolhaNativa } from './folha-nativa'
import { diaCurto } from './hoje-semana'
import { eventTitle } from './noite'
import {
  DesenhoDaOferta,
  desenhoDaOferta,
  OFERTAS_PRONTAS,
  ofertaPronta
} from './oferta-desenho'
import { Bolacha, Fechar, Visto } from './pecas'

/*
 * A oferta da casa (design aprovado em 29/12/2026): uma para todos os jogos, e
 * cada jogo pode ter a sua ou nenhuma. A frase grande é a que o torcedor lê, e
 * é nela que se escreve. Um toque troca; "Outra" abre espaço para escrever.
 */

export type JogoDaOferta = GameHouseOffer & {
  id: string
  titulo: string
  campeonato: string
  bolacha: BolachaDoJogo | undefined
  /** "Hoje", "Sáb". */
  dia: string
}

/** O jogo tem oferta diferente da casa, ou nenhuma. */
export const temOfertaPropria = (jogo: GameHouseOffer, casa: string | null) =>
  effectiveHouseOffer(casa, jogo) !== casa

/** Os jogos no ar que ainda não acabaram, na ordem do horário. */
export const jogosDaOferta = (
  events: readonly AdminEvent[],
  now: number
): JogoDaOferta[] =>
  events
    .filter((event) => !isDraft(event) && !hasEventEnded(event, now))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((event) => ({
      id: event.id,
      titulo: eventTitle(event),
      campeonato: event.championship,
      bolacha: event.bolacha,
      dia: diaCurto(event.startsAt, now),
      houseOffer: event.houseOffer,
      noHouseOffer: event.noHouseOffer
    }))

/** A oferta da casa numa linha: o desenho, onde vale e o botão da folha. */
export function LinhaDaOferta({
  casa,
  jogos,
  botaoId,
  onTrocar
}: {
  casa: string | null
  jogos: readonly JogoDaOferta[]
  botaoId?: string
  onTrocar: () => void
}) {
  const iguais = jogos.filter((jogo) => !temOfertaPropria(jogo, casa)).length
  return (
    <section className="pm-daoferta" aria-label="Oferta da casa">
      <span>
        <DesenhoDaOferta desenho={desenhoDaOferta(casa)} />
      </span>
      <div>
        <b>{casa || 'Sem oferta da casa'}</b>
        <p>
          {!casa
            ? 'O torcedor não vê oferta.'
            : iguais < jogos.length
              ? `Oferta da casa em ${iguais} dos ${jogos.length} jogos.`
              : `Oferta da casa em ${jogos.length > 1 ? 'todos os jogos' : 'todo jogo'}.`}
        </p>
      </div>
      <button
        id={botaoId}
        type="button"
        className="pm-neutro"
        onClick={onTrocar}
      >
        {casa ? 'Trocar' : 'Pôr uma'}
      </button>
    </section>
  )
}

/** Grava a oferta da casa (`alvo` nulo) ou a de um jogo, e conta onde vale. */
export function useSalvarOferta(
  casa: string | null,
  jogos: readonly JogoDaOferta[]
) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const reler = useReler()
  const [salvando, setSalvando] = useState(false)
  const semToast = { meta: { errorToast: false } }
  const daCasa = useMutation({
    ...trpc.pub.updateHouseOffer.mutationOptions(),
    ...semToast
  })
  const doJogo = useMutation({
    ...trpc.pub.updateEvent.mutationOptions(),
    ...semToast
  })

  const salvar = async (alvo: string | null, texto: string | null) => {
    if (salvando) return false
    setSalvando(true)
    const jogo = jogos.find((item) => item.id === alvo)
    const oferta = normalizeHouseOffer(texto)
    try {
      if (jogo) {
        await doJogo.mutateAsync({
          eventId: jogo.id,
          ...gameHouseOfferFromForm(casa, {
            ligada: oferta !== null,
            texto: oferta ?? ''
          })
        })
      } else await daCasa.mutateAsync({ houseOffer: oferta })
      await reler()
    } catch (error) {
      // O plano pode ter mudado com a tela aberta (só o Elite grava).
      void queryClient.invalidateQueries({
        queryKey: trpc.pub.getMySubscription.queryKey()
      })
      toast.error(
        getUserFacingMessage(error, 'A oferta não foi salva. Tente de novo.')
      )
      return false
    } finally {
      setSalvando(false)
    }
    const iguais = jogos.filter((item) => !temOfertaPropria(item, oferta))
    toast.success(
      jogo
        ? oferta === casa
          ? 'Salvo. Igual aos outros jogos'
          : oferta
            ? `Salvo só em ${jogo.titulo}`
            : 'Salvo. Jogo sem oferta'
        : !oferta
          ? 'Salvo. Casa sem oferta'
          : iguais.length === jogos.length
            ? 'Salvo. Vale em todos os jogos'
            : `Salvo. Vale em ${iguais.length} dos ${jogos.length} jogos`
    )
    return true
  }
  return { salvar, salvando }
}

/** As ofertas prontas em bolachas, "Outra" e, na folha, "Sem oferta". */
export function OpcoesDeOferta({
  texto,
  sem,
  onEscolher,
  onOutra,
  onSem,
  disabled
}: {
  texto: string
  sem?: boolean
  onEscolher: (oferta: string) => void
  onOutra: () => void
  onSem?: () => void
  disabled?: boolean
}) {
  const livre = Boolean(texto) && !ofertaPronta(texto)
  const opcao = (
    nome: string,
    desenho: string,
    on: boolean,
    onClick: () => void
  ) => (
    <button
      key={nome}
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
    >
      <i>
        <DesenhoDaOferta desenho={desenho} />
        {on ? (
          <span className="pm-selo is-so">
            <Visto />
          </span>
        ) : null}
      </i>
      {nome}
    </button>
  )
  return (
    <div className="pm-ofertas">
      {OFERTAS_PRONTAS.map(([nome, desenho]) =>
        opcao(nome, desenho, texto === nome, () => onEscolher(nome))
      )}
      {opcao('Outra', livre ? desenhoDaOferta(texto) : 'lapis', livre, onOutra)}
      {onSem ? opcao('Sem oferta', 'nada', Boolean(sem), onSem) : null}
    </div>
  )
}

const COMECOS = ['2 por 1 em', 'Dose dupla de', 'Rodada de']

export function FolhaDaOferta({
  casa,
  jogos,
  inicial,
  escrever = false,
  onClose
}: {
  /** A oferta padrão do bar. */
  casa: string | null
  /** Os jogos no ar, na ordem do horário. */
  jogos: readonly JogoDaOferta[]
  /** O jogo que abre a folha; `null` abre a de todos. */
  inicial: string | null
  /** Abre já em "Outra", com o cursor na frase. */
  escrever?: boolean
  onClose: () => void
}) {
  const id = useId()
  const { salvar, salvando } = useSalvarOferta(casa, jogos)
  const de = (alvo: string | null) => {
    const jogo = jogos.find((item) => item.id === alvo)
    const texto = (jogo ? effectiveHouseOffer(casa, jogo) : casa) ?? ''
    return {
      alvo: jogo?.id ?? null,
      texto,
      sem: Boolean(jogo?.noHouseOffer),
      livre: Boolean(texto) && !ofertaPronta(texto)
    }
  }
  const [estado, setEstado] = useState(() => {
    const inicio = de(inicial)
    return escrever ? { ...inicio, livre: true } : inicio
  })
  const { alvo, texto, sem, livre } = estado
  const mudar = (parte: Partial<typeof estado>) =>
    setEstado((atual) => ({ ...atual, ...parte }))
  const jogo = jogos.find((item) => item.id === alvo)
  const vazio = !texto.trim()

  const frase = useRef<HTMLTextAreaElement>(null)
  const prontas = useRef<HTMLDivElement>(null)
  const foco = useRef<'frase' | 'prontas' | null>(null)
  const naFrase = () => {
    const campo = frase.current
    campo?.focus()
    campo?.setSelectionRange(campo.value.length, campo.value.length)
  }
  // Trocar entre as prontas e a frase tira da tela o botão que tinha o foco.
  useEffect(() => {
    if (foco.current === 'frase') naFrase()
    if (foco.current === 'prontas')
      (
        prontas.current?.querySelector<HTMLElement>('[aria-pressed=true]') ??
        prontas.current?.querySelector('button')
      )?.focus()
    foco.current = null
  })

  const trocaAlvo = (novo: string | null) => {
    // O que já foi escrito em "Outra" acompanha a troca de jogo.
    if (livre && (vazio || texto.trim() !== de(alvo).texto))
      mudar({ alvo: novo })
    else setEstado(de(novo))
  }
  const gravar = async () => {
    if (vazio && !sem) return naFrase()
    if (await salvar(alvo, sem ? null : texto)) onClose()
  }

  const proprios = jogos.filter((item) => temOfertaPropria(item, casa))
  const nota =
    !jogo && proprios.length
      ? proprios.length === 1
        ? `Menos em ${proprios[0]?.titulo}, que tem a própria.`
        : `Menos nos ${proprios.length} que têm a própria.`
      : 'Quem já marcou fica com a oferta de antes.'
  const dica = sem ? 'Sem oferta' : 'escreva a sua'
  const desenho = vazio ? 'lapis' : desenhoDaOferta(texto)

  return (
    <FolhaNativa
      className="pm-folha pm-of"
      aria-labelledby={`${id}-t`}
      closeOnBackdrop={!salvando}
      onOpen={() => escrever && naFrase()}
      onClose={onClose}
    >
      <form
        method="post"
        className="pm-of-miolo"
        onSubmit={(event) => {
          event.preventDefault()
          void gravar()
        }}
      >
        <header className="pm-folha-topo">
          <h2 id={`${id}-t`}>
            {jogo ? `Só em ${jogo.titulo}` : 'Oferta em todos os jogos'}
          </h2>
          <button type="button" aria-label="Fechar" onClick={onClose}>
            <Fechar />
          </button>
        </header>

        {/* biome-ignore lint/a11y/useSemanticElements: `fieldset` não rola na horizontal no Safari */}
        <div className="pm-tira" role="group" aria-label="Onde vale">
          <button
            type="button"
            className="is-todos"
            aria-pressed={!jogo}
            onClick={() => trocaAlvo(null)}
          >
            Todos os jogos
          </button>
          {jogos.map((item) => {
            const propria = temOfertaPropria(item, casa)
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === alvo}
                aria-label={`Só em ${item.titulo}, ${item.dia}${propria ? ', tem oferta própria' : ''}`}
                onClick={() => trocaAlvo(item.id)}
              >
                <span>
                  <Bolacha
                    bolacha={item.bolacha}
                    campeonato={item.campeonato}
                  />
                  {propria ? <i /> : null}
                </span>
                {item.dia}
              </button>
            )
          })}
        </div>

        <div className={`pm-frase${livre ? ' is-livre' : ''}`}>
          {livre ? (
            <span
              key={desenho}
              className={`pm-frase-of${vazio ? ' is-vazia' : ''}`}
            >
              <DesenhoDaOferta desenho={desenho} />
            </span>
          ) : null}
          <label htmlFor={`${id}-f`}>
            {sem
              ? jogo
                ? 'Neste jogo, o torcedor não vê oferta'
                : 'O torcedor não vê oferta em jogo nenhum'
              : 'Mostrou o código no balcão, ganhou'}
          </label>
          {/* A cópia do texto dá a altura do campo. */}
          <div
            className={texto.length > 46 ? 'is-longa' : undefined}
            data-texto={texto || dica}
          >
            <textarea
              id={`${id}-f`}
              ref={frase}
              rows={1}
              maxLength={HOUSE_OFFER_MAX_LENGTH}
              placeholder={dica}
              value={texto}
              spellCheck
              enterKeyHint="done"
              onChange={(event) =>
                mudar({
                  texto: event.target.value.replace(/\n/g, ' '),
                  sem: false
                })
              }
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                  return
                event.preventDefault()
                void gravar()
              }}
            />
          </div>
        </div>

        {livre ? (
          <div className="pm-comecos">
            {vazio ? (
              COMECOS.map((comeco) => (
                <button
                  key={comeco}
                  type="button"
                  onClick={() => {
                    foco.current = 'frase'
                    mudar({ texto: `${comeco} `, sem: false })
                  }}
                >
                  {comeco}…
                </button>
              ))
            ) : (
              <p>{nota}</p>
            )}
          </div>
        ) : (
          <div ref={prontas}>
            <OpcoesDeOferta
              texto={texto}
              sem={sem}
              onEscolher={(oferta) => mudar({ texto: oferta, sem: false })}
              onOutra={() => {
                foco.current = 'frase'
                mudar({
                  texto: ofertaPronta(texto) ? '' : texto,
                  sem: false,
                  livre: true
                })
              }}
              onSem={() => mudar({ texto: '', sem: true })}
            />
          </div>
        )}

        <footer>
          {livre ? (
            <button
              type="button"
              className="pm-prontas"
              onClick={() => {
                foco.current = 'prontas'
                if (vazio) setEstado({ ...de(alvo), livre: false })
                else mudar({ livre: false })
              }}
            >
              <span>
                {OFERTAS_PRONTAS.map(([nome, chave]) => (
                  <i key={nome}>
                    <DesenhoDaOferta desenho={chave} />
                  </i>
                ))}
              </span>
              Ver as prontas
            </button>
          ) : (
            <p>{nota}</p>
          )}
          <button
            type="submit"
            className="pm-vai"
            disabled={salvando || (vazio && !sem)}
            aria-busy={salvando}
          >
            {salvando ? (
              <Loader size={22} className="animate-spin" aria-hidden="true" />
            ) : null}
            {sem
              ? jogo
                ? 'Sem oferta neste jogo'
                : 'Ficar sem oferta'
              : !jogo
                ? 'Usar em todos os jogos'
                : texto.trim() && normalizeHouseOffer(texto) === casa
                  ? 'Usar a mesma dos outros'
                  : 'Usar só neste jogo'}
          </button>
        </footer>
      </form>
    </FolhaNativa>
  )
}
