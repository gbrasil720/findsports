import type { Bolacha as BolachaDoJogo } from '@findsports_oficial/api/lib/bolacha'
import {
  posterUrl,
  type WeekPosterData
} from '@findsports_oficial/api/lib/share-card/week'
import { barPath } from '@findsports_oficial/db/bar-slug'
import {
  DEFAULT_SHARE_CARD,
  type ShareCardFont,
  type ShareCardOptions,
  type ShareCardPalette,
  shareCardImagePath,
  validShareCalls
} from '@findsports_oficial/db/share-card'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState
} from 'react'
import Loader from 'reicon-react/icons/Loader'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { CartaoDoJogo, CartazDaSemana, type Formato } from './cartaz'
import { type Destino, type Envio, useEnviarCartaz } from './enviar-cartaz'
import { FolhaNativa } from './folha-nativa'
import { fimDaSemana } from './hoje-semana'
import { DesenhoDaOferta, desenhoDaOferta } from './oferta-desenho'
import { Bolacha, Fechar, Icone, Visto } from './pecas'

/*
 * Divulgar (design aprovado em 29/12/2026): o cartaz de um jogo, ou o da
 * semana, com as escolhas ao lado e para onde mandar. O link do jogo é o
 * curto (`/j/<código>`), com as escolhas, e conta quem abriu; o da semana é a
 * página do bar.
 */

export type JogoParaDivulgar = {
  id: string
  titulo: string
  campeonato: string
  bolacha: BolachaDoJogo | undefined
  startsAt: string
  /** "Hoje", "Sáb". */
  dia: string
}

export type BarDoCartaz = {
  id: string
  name: string
  neighborhood: string | null
}

/** O cartaz da semana e o envio dele, também usados fora da folha. */
export function semanaDoBar(
  bar: BarDoCartaz,
  noAr: readonly JogoParaDivulgar[]
) {
  // Jogos traz também o que passa depois da semana.
  const fim = fimDaSemana(Date.now())
  const jogos = noAr.filter((jogo) => Date.parse(jogo.startsAt) < fim)
  const origem =
    typeof window === 'undefined'
      ? 'https://www.onside.sh'
      : window.location.origin
  const dados: WeekPosterData = {
    barName: bar.name,
    url: posterUrl(origem, bar.id),
    games: jogos.map((jogo) => ({
      startsAt: new Date(jogo.startsAt),
      title: jogo.titulo,
      championship: jogo.campeonato,
      bolacha: jogo.bolacha ?? null
    }))
  }
  // O que este cartaz mostra, para saber se o que já saiu é o de agora.
  let versao = 0
  for (const letra of JSON.stringify(dados))
    versao = (versao * 31 + letra.charCodeAt(0)) | 0
  const envio = (formato: Formato): Envio => ({
    imagem: `/api/share/week.png?${new URLSearchParams({
      b: bar.id,
      fmt: formato
    })}`,
    arquivo: 'onside-semana.png',
    // ponytail: página do bar, sem contar quem abriu; vira link curto quando
    // o painel precisar do número.
    link: async () => `${origem}${barPath(bar)}?ref=semana`,
    texto: (url) =>
      jogos.length
        ? `Os jogos da semana no ${bar.name}. Veja o que vai passar e marque que vai: ${url}`
        : `Veja o que vai passar no ${bar.name}: ${url}`
  })
  return { dados, envio, versao: (versao >>> 0).toString(36) }
}

const FUNDOS: { id: ShareCardPalette; nome: string; cor?: string }[] = [
  { id: 'noite', nome: 'Noite', cor: '#12120f' },
  { id: 'dia', nome: 'Dia', cor: '#f1eee6' },
  { id: 'foto', nome: 'Foto da casa' }
]

const LETRAS: { id: ShareCardFont; nome: string; style: CSSProperties }[] = [
  {
    id: 'anton',
    nome: 'Alta',
    style: { font: '400 19px/1 Anton, Impact, sans-serif' }
  },
  { id: 'archivo', nome: 'Redonda', style: { font: '700 18px/1 Archivo' } },
  {
    id: 'mono',
    nome: 'De placar',
    style: { font: '600 16px/1 "Geist Mono", monospace' }
  }
]

const DESTINOS: [Destino, string][] = [
  ['stories', 'Stories'],
  ['feed', 'Feed'],
  ['tiktok', 'TikTok'],
  ['link', 'Link'],
  ['baixar', 'Baixar'],
  ['mais', 'Mais']
]

export function Divulgar({
  bar,
  jogos,
  inicial,
  onClose,
  onMandou
}: {
  bar: BarDoCartaz
  /** Os jogos no ar, na ordem do horário. */
  jogos: readonly JogoParaDivulgar[]
  /** O jogo que abre a folha; `null` abre a semana. */
  inicial: string | null
  onClose: () => void
  /** O cartaz saiu: de um jogo, ou da semana (`null`). */
  onMandou: (id: string | null) => void
}) {
  const trpc = useTRPC()
  const [id, setId] = useState(inicial)
  const [formato, setFormato] = useState<Formato>('story')
  const [escolha, setEscolha] = useState(DEFAULT_SHARE_CARD)
  const { mandar, ocupado } = useEnviarCartaz(() => onMandou(id))
  const criarLink = useMutation({
    ...trpc.share.createLink.mutationOptions(),
    meta: { errorToast: false }
  })
  const jogo = jogos.find((item) => item.id === id) ?? null
  const folha = useQuery({
    ...trpc.share.sheet.queryOptions({ eventId: jogo?.id ?? '' }),
    enabled: Boolean(jogo),
    meta: { errorToast: false }
  })
  const dados = jogo ? folha.data : undefined
  const mudar = (parte: Partial<typeof escolha>) =>
    setEscolha((atual) => ({ ...atual, ...parte }))

  // A folha segue aberta ao trocar de jogo: a oferta e a chamada escolhidas
  // podem não valer no novo.
  const chamadas = dados ? validShareCalls('bar', dados.card) : []
  const opcoes: ShareCardOptions = {
    ...escolha,
    role: 'bar',
    kind:
      escolha.kind === 'oferta' && dados && !dados.hasOffer
        ? 'jogo'
        : escolha.kind,
    call: chamadas.includes(escolha.call)
      ? escolha.call
      : (chamadas[0] ?? escolha.call)
  }
  const foto =
    dados?.photos.find((item) => item.id === escolha.photoId)?.url ??
    dados?.card.photo ??
    null
  const contaPresenca = dados?.card.going != null && opcoes.kind !== 'bar'
  const semana = semanaDoBar(bar, jogos)

  const envio: Envio | null = !jogo
    ? semana.envio(formato)
    : dados
      ? {
          imagem: shareCardImagePath(jogo.id, opcoes, formato),
          arquivo: 'onside-jogo.png',
          link: async () => {
            const { kind, palette, font, call, photoId, showGoing } = opcoes
            const link = await criarLink.mutateAsync({
              eventId: jogo.id,
              kind,
              palette,
              font,
              call,
              photoId,
              showGoing
            })
            return `${window.location.origin}${link.path}`
          },
          texto: (url) =>
            `${dados.title}, ${dados.when.replace(' · ', ' às ').toLowerCase()}, aqui no ${dados.barName}. Marque que vai na Onside: ${url}`
        }
      : null

  // O jogo escolhido aparece inteiro na tira.
  const tira = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a escolha é o gatilho
  useEffect(() => {
    tira.current
      ?.querySelector('[aria-pressed=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [id])

  const redondo = (
    kind: ShareCardOptions['kind'],
    nome: string,
    desenho: ReactNode
  ) => {
    const on = opcoes.kind === kind
    return (
      <button
        key={kind}
        type="button"
        aria-pressed={on}
        onClick={() => mudar({ kind })}
      >
        <i>
          {desenho}
          {on ? (
            <span className="pm-selo is-so">
              <Visto />
            </span>
          ) : null}
        </i>
        {nome}
      </button>
    )
  }

  return (
    <FolhaNativa
      className={`pm-folha pm-dv${jogo ? '' : ' is-semana'}`}
      aria-labelledby="dv-titulo"
      onClose={onClose}
    >
      <div className="pm-dv-grade">
        <header className="pm-folha-topo">
          <div>
            <h2 id="dv-titulo">
              {jogo ? `Divulgar ${jogo.titulo}` : 'Divulgar a semana'}
            </h2>
            <p>
              {jogo
                ? (dados?.when.replace(' · ', ', ') ?? jogo.campeonato)
                : 'Todos os jogos no ar num cartaz só.'}
            </p>
          </div>
          <button type="button" aria-label="Fechar" onClick={onClose}>
            <Fechar />
          </button>
        </header>

        {/* biome-ignore lint/a11y/useSemanticElements: `fieldset` não serve de item de grade com rolagem no Safari */}
        <div
          className="pm-tira"
          role="group"
          aria-label="O que divulgar"
          ref={tira}
        >
          <button
            type="button"
            className="is-todos"
            aria-pressed={!jogo}
            onClick={() => setId(null)}
          >
            A semana
          </button>
          {jogos.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === id}
              aria-label={`${item.titulo}, ${item.dia}`}
              onClick={() => setId(item.id)}
            >
              <span>
                <Bolacha bolacha={item.bolacha} campeonato={item.campeonato} />
              </span>
              {item.dia}
            </button>
          ))}
        </div>

        <div className="pm-dv-previa">
          <EscolheFormato formato={formato} onChange={setFormato} />
          {!jogo ? (
            <CartazDaSemana dados={semana.dados} formato={formato} />
          ) : dados ? (
            <CartaoDoJogo
              dados={{ ...dados.card, photo: foto }}
              opcoes={opcoes}
              formato={formato}
            />
          ) : (
            <div
              className="pm-cartaz is-vazio"
              style={{ aspectRatio: formato === 'story' ? '9 / 16' : '4 / 5' }}
              aria-busy={folha.isPending}
            />
          )}
        </div>

        {!jogo ? (
          <p className="pm-dv-frente pm-dv-texto">
            O QR abre a sua página, sempre com o que está no ar. Bom para o
            começo da semana e para a parede.
          </p>
        ) : folha.isError && !dados ? (
          <div className="pm-dv-frente pm-dv-texto" role="alert">
            <p>
              {getUserFacingMessage(
                folha.error,
                'O cartaz deste jogo não carregou.'
              )}
            </p>
            <button
              type="button"
              className="pm-neutro"
              onClick={() => void folha.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        ) : (
          <>
            <div className="pm-dv-frente">
              <h3>Na frente</h3>
              <div className="pm-redondos">
                {redondo(
                  'jogo',
                  'O jogo',
                  <Bolacha
                    bolacha={jogo.bolacha}
                    campeonato={jogo.campeonato}
                  />
                )}
                {redondo(
                  'bar',
                  'A casa',
                  foto ? (
                    <img src={foto} alt="" />
                  ) : (
                    <Icone nome="camera" size={30} />
                  )
                )}
                {dados?.hasOffer
                  ? redondo(
                      'oferta',
                      'A oferta',
                      <DesenhoDaOferta
                        desenho={desenhoDaOferta(dados.card.houseOffer)}
                      />
                    )
                  : null}
              </div>
            </div>

            <div className="pm-dv-estilo">
              <div>
                <h3>Fundo</h3>
                <div className="pm-miolos">
                  {FUNDOS.filter((f) => f.id !== 'foto' || foto).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-label={f.nome}
                      aria-pressed={opcoes.palette === f.id}
                      onClick={() => mudar({ palette: f.id })}
                    >
                      {f.cor ? (
                        <i style={{ background: f.cor }} />
                      ) : (
                        <i>
                          <img src={foto ?? ''} alt="" />
                        </i>
                      )}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3>Letra</h3>
                <div className="pm-miolos">
                  {LETRAS.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-label={l.nome}
                      aria-pressed={opcoes.font === l.id}
                      onClick={() => mudar({ font: l.id })}
                    >
                      <i style={l.style}>Aa</i>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {opcoes.palette === 'foto' && (dados?.photos.length ?? 0) > 1 ? (
              <div className="pm-dv-fotos">
                <h3>Qual foto</h3>
                <div className="pm-miolos">
                  {dados?.photos.map((item, i) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-label={`Foto ${i + 1}`}
                      aria-pressed={item.url === foto}
                      onClick={() => mudar({ photoId: item.id })}
                    >
                      <i>
                        <img src={item.url} alt="" loading="lazy" />
                      </i>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {opcoes.kind !== 'oferta' || contaPresenca ? (
              <div className="pm-dv-chamada">
                <div className="pm-linha">
                  {opcoes.kind === 'oferta' ? <span /> : <h3>Chamada</h3>}
                  {contaPresenca ? (
                    <button
                      type="button"
                      role="switch"
                      className="pm-chave"
                      aria-checked={opcoes.showGoing}
                      onClick={() => mudar({ showGoing: !opcoes.showGoing })}
                    >
                      Mostrar quantos vão
                      <i />
                    </button>
                  ) : null}
                </div>
                {opcoes.kind === 'oferta' ? null : (
                  <div className="pm-pilulas">
                    {chamadas.map((call) => (
                      <button
                        key={call}
                        type="button"
                        aria-pressed={opcoes.call === call}
                        onClick={() => mudar({ call })}
                      >
                        {dados?.calls[call]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </>
        )}

        <footer className="pm-dv-pe">
          <button
            type="button"
            className="pm-vai"
            disabled={!envio || Boolean(ocupado)}
            aria-busy={ocupado === 'whatsapp'}
            onClick={() => envio && void mandar('whatsapp', envio)}
          >
            {ocupado === 'whatsapp' ? (
              <Loader size={24} className="animate-spin" aria-hidden="true" />
            ) : (
              <Icone nome="whatsapp" size={24} />
            )}
            Mandar no WhatsApp
          </button>
          <div className="pm-destinos">
            {DESTINOS.map(([destino, nome]) => {
              const [d, n]: [Destino, string] =
                !jogo && destino === 'tiktok'
                  ? ['imprimir', 'Imprimir']
                  : [destino, nome]
              return (
                <button
                  key={d}
                  type="button"
                  disabled={!envio || Boolean(ocupado)}
                  aria-busy={ocupado === d}
                  onClick={() => envio && void mandar(d, envio)}
                >
                  <i>
                    {ocupado === d ? (
                      <Loader
                        size={20}
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Icone nome={d} />
                    )}
                  </i>
                  {n}
                </button>
              )
            })}
          </div>
        </footer>
      </div>
    </FolhaNativa>
  )
}

/** Story ou Feed, acima do cartaz. */
export function EscolheFormato({
  formato,
  onChange
}: {
  formato: Formato
  onChange: (formato: Formato) => void
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: como a tira acima
    <div className="pm-formato" role="group" aria-label="Formato do cartaz">
      {(['story', 'feed'] as const).map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={formato === item}
          onClick={() => onChange(item)}
        >
          {item === 'story' ? 'Story' : 'Feed'}
        </button>
      ))}
    </div>
  )
}
