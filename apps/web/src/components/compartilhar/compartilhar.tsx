import {
  DEFAULT_SHARE_CARD,
  type ShareCardFont,
  type ShareCardFormat,
  type ShareCardKind,
  type ShareCardOptions,
  type ShareCardPalette,
  shareCardImagePath
} from '@findsports_oficial/db/share-card'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { FolhaNativa } from '@/components/painel/folha-nativa'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

import './compartilhar.css'

/*
 * "Compartilhar jogo" (canvas de 01/12/2026, no molde do post do Instagram):
 * o cartão em imagem, gerado no servidor (`/api/share/card.png`), as escolhas
 * (cartão, cor, fonte, chamada, foto, formato) e para onde mandar. O link é o
 * curto (`/j/<código>`), com as escolhas: a prévia do WhatsApp sai igual ao
 * cartão. Bar e torcedor usam a mesma folha; quem é quem decide o servidor.
 */

const KINDS: { id: ShareCardKind; label: string }[] = [
  { id: 'jogo', label: 'Jogo' },
  { id: 'bar', label: 'Bar' },
  { id: 'oferta', label: 'Oferta' }
]
const PALETTES: { id: ShareCardPalette; label: string; swatch: string }[] = [
  { id: 'noite', label: 'Noite', swatch: '#12120f' },
  { id: 'dia', label: 'Dia', swatch: '#f1eee6' },
  { id: 'foto', label: 'Foto', swatch: '' }
]
const FONTS: {
  id: ShareCardFont
  label: string
  style: React.CSSProperties
}[] = [
  {
    id: 'anton',
    label: 'ANTON',
    style: { fontFamily: 'Anton, Impact, sans-serif', fontWeight: 400 }
  },
  { id: 'archivo', label: 'Archivo', style: { fontWeight: 800 } },
  {
    id: 'mono',
    label: 'Mono',
    style: { fontFamily: "'Geist Mono', monospace", fontWeight: 600 }
  }
]

/** A imagem do cartão como arquivo, para a folha de compartilhar do sistema. */
async function cardFile(src: string) {
  const response = await fetch(src)
  if (!response.ok) throw new Error('Imagem indisponível')
  const blob = await response.blob()
  return new File([blob], 'onside-jogo.png', { type: 'image/png' })
}

function download(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function CompartilharJogo({
  eventId,
  onClose
}: {
  eventId: string
  onClose: () => void
}) {
  const trpc = useTRPC()
  const sheet = useQuery(trpc.share.sheet.queryOptions({ eventId }))
  const createLink = useMutation(trpc.share.createLink.mutationOptions())
  const [kind, setKind] = useState<ShareCardKind>(DEFAULT_SHARE_CARD.kind)
  const [palette, setPalette] = useState<ShareCardPalette>('noite')
  const [font, setFont] = useState<ShareCardFont>('anton')
  const [call, setCall] = useState(0)
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [showGoing, setShowGoing] = useState(true)
  const [format, setFormat] = useState<Exclude<ShareCardFormat, 'og'>>('feed')
  const [busy, setBusy] = useState<string | null>(null)

  const data = sheet.data
  const role = data?.role ?? 'fan'
  const options: ShareCardOptions = {
    kind,
    palette,
    font,
    call,
    role,
    photoId,
    showGoing
  }
  const src = shareCardImagePath(eventId, options, format)

  // A imagem anterior fica na tela, apagada, até a nova chegar.
  const [shown, setShown] = useState(src)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!data || src === shown) return
    setLoading(true)
    const next = new Image()
    next.onload = () => {
      setShown(src)
      setLoading(false)
    }
    next.onerror = () => setLoading(false)
    next.src = src
  }, [src, shown, data])

  const origin = typeof window === 'undefined' ? '' : window.location.origin

  /** O link curto com as escolhas; sem conta, o link do jogo na página do bar. */
  async function link() {
    if (!data) throw new Error('Folha sem dados')
    if (!data.signedIn) return `${origin}${data.path}?jogo=${eventId}`
    const created = await createLink.mutateAsync({
      eventId,
      kind,
      palette,
      font,
      call,
      photoId,
      showGoing
    })
    return `${origin}${created.path}`
  }

  const message = (url: string) => {
    const lead =
      role === 'bar'
        ? `${data?.title}, ${data?.when.replace(' · ', ' às ').toLowerCase()}, aqui no ${data?.barName}.`
        : `Vou ver ${data?.title} no ${data?.barName}, ${data?.when.replace(' · ', ' às ').toLowerCase()}. Bora?`
    return `${lead} Marque presença na Onside: ${url}`
  }

  async function act(id: string, run: () => Promise<void>) {
    setBusy(id)
    try {
      await run()
      return true
    } catch (error) {
      if ((error as Error).name !== 'AbortError')
        toast.error(getUserFacingMessage(error, 'Não deu para compartilhar.'))
      return false
    } finally {
      setBusy(null)
    }
  }

  /** Instagram, TikTok e Status: a folha do sistema com a imagem; sem ela, baixa. */
  const shareImage = (id: string, hint: string) =>
    act(id, async () => {
      const [file, url] = await Promise.all([cardFile(src), link()])
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: message(url) })
        return
      }
      download(file)
      await navigator.clipboard?.writeText(url).catch(() => undefined)
      toast.success(`Imagem salva e link copiado. ${hint}`)
    })

  const dests: {
    id: string
    label: string
    icon: ReactNode
    bg?: string
    run: () => void
  }[] = [
    {
      id: 'copiar',
      label: 'Copiar link',
      icon: <IconLink />,
      run: () =>
        act('copiar', async () => {
          await navigator.clipboard.writeText(await link())
          toast.success('Link copiado')
        })
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      bg: '#25d366',
      icon: <IconWhatsApp />,
      run: () => {
        // A janela abre no clique (o navegador bloqueia depois de um await);
        // o endereço chega quando o link existe.
        const tab = window.open('', '_blank')
        void act('whatsapp', async () => {
          const target = `https://wa.me/?text=${encodeURIComponent(message(await link()))}`
          if (tab) tab.location.href = target
          else window.location.href = target
        }).then((ok) => {
          if (!ok) tab?.close()
        })
      }
    },
    {
      id: 'stories',
      label: 'Stories',
      bg: '#e1306c',
      icon: <IconInstagram />,
      run: () =>
        shareImage(
          'stories',
          'No Instagram, crie um story com a imagem e cole o link no adesivo.'
        )
    },
    {
      id: 'feed',
      label: 'Feed',
      bg: '#833ab4',
      icon: <IconGrid />,
      run: () =>
        shareImage('feed', 'No Instagram, poste a imagem e cole o link na bio.')
    },
    {
      id: 'tiktok',
      label: 'TikTok',
      bg: '#000',
      icon: <IconTikTok />,
      run: () => shareImage('tiktok', 'Poste a imagem no TikTok.')
    },
    {
      id: 'baixar',
      label: 'Baixar imagem',
      icon: <IconDownload />,
      run: () =>
        act('baixar', async () => {
          download(await cardFile(src))
        })
    },
    {
      id: 'mais',
      label: 'Mais',
      icon: <IconMore />,
      run: () =>
        act('mais', async () => {
          const url = await link()
          if (typeof navigator.share === 'function') {
            await navigator.share({ text: message(url), url })
            return
          }
          await navigator.clipboard.writeText(url)
          toast.success('Link copiado')
        })
    }
  ]

  return (
    <FolhaNativa className="shr" aria-labelledby="shr-t" onClose={onClose}>
      <div className="shr-in">
        <div className="shr-stage">
          <div
            className="shr-card"
            data-fmt={format}
            data-loading={loading || !data}
          >
            {data ? (
              <img
                src={shown}
                alt={`Cartão de ${data.title} no ${data.barName}`}
              />
            ) : null}
            {loading || !data ? (
              <span className="shr-spin" aria-hidden="true" />
            ) : null}
          </div>
        </div>
        <div className="shr-side">
          <div className="shr-head">
            <div>
              <span className="shr-kicker">
                {data ? `${data.title} · ${data.when}` : 'Carregando…'}
              </span>
              <h2 className="shr-title" id="shr-t">
                {role === 'bar' ? (
                  <>
                    Divulgue o <em>jogo</em>
                  </>
                ) : (
                  <>
                    Chame a <em>galera</em>
                  </>
                )}
              </h2>
            </div>
            <button
              type="button"
              className="shr-x"
              aria-label="Fechar"
              onClick={onClose}
            >
              <IconClose />
            </button>
          </div>

          {sheet.isError ? (
            <p className="shr-note shr-controls">
              {getUserFacingMessage(
                sheet.error,
                'Não deu para abrir o cartão deste jogo.'
              )}
            </p>
          ) : (
            <div className="shr-controls shr-group" style={{ gap: 18 }}>
              <div className="shr-group">
                <span className="shr-label">CARTÃO</span>
                <div className="shr-seg">
                  {KINDS.map((item) => {
                    const offer = item.id === 'oferta'
                    if (offer && !data?.hasOffer && role !== 'bar') return null
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={kind === item.id}
                        disabled={offer && !data?.hasOffer}
                        title={
                          offer && !data?.hasOffer
                            ? 'A oferta da casa é do plano Elite, ligada neste jogo.'
                            : undefined
                        }
                        onClick={() => setKind(item.id)}
                      >
                        {item.label}
                        {offer && role === 'bar' ? (
                          <span className="shr-elite">ELITE</span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="shr-row">
                <div className="shr-group" style={{ flex: '0 0 auto' }}>
                  <span className="shr-label">FUNDO</span>
                  <div className="shr-swatches">
                    {PALETTES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="shr-sw"
                        aria-label={item.label}
                        title={item.label}
                        aria-pressed={palette === item.id}
                        style={
                          item.swatch
                            ? { background: item.swatch }
                            : {
                                backgroundImage: `url(${data?.photos[0]?.url ?? ''})`,
                                backgroundColor: '#34342d'
                              }
                        }
                        onClick={() => setPalette(item.id)}
                      />
                    ))}
                  </div>
                </div>
                <div className="shr-group">
                  <span className="shr-label">FONTE DO TÍTULO</span>
                  <div className="shr-seg">
                    {FONTS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={font === item.id}
                        style={item.style}
                        onClick={() => setFont(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="shr-group">
                <span className="shr-label">CHAMADA DA FAIXA</span>
                <div className="shr-chips">
                  {(data?.calls ?? []).map((label, index) => (
                    <button
                      key={label}
                      type="button"
                      className="shr-chip"
                      aria-pressed={call === index}
                      onClick={() => setCall(index)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {role === 'bar' ? (
                  <p className="shr-note">
                    Frases prontas. Promoção no cartão só pela oferta da casa
                    (Elite).
                  </p>
                ) : null}
              </div>

              {data && data.photos.length > 1 ? (
                <div className="shr-group">
                  <span className="shr-label">FOTO DO BAR</span>
                  <div className="shr-photos">
                    {data.photos.map((photo, index) => (
                      <button
                        key={photo.id}
                        type="button"
                        className="shr-photo"
                        aria-label={`Foto ${index + 1}`}
                        aria-pressed={
                          photoId === photo.id || (!photoId && index === 0)
                        }
                        style={{ backgroundImage: `url(${photo.url})` }}
                        onClick={() => setPhotoId(photo.id)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="shr-row">
                <div className="shr-group">
                  <span className="shr-label">FORMATO</span>
                  <div className="shr-seg">
                    <button
                      type="button"
                      aria-pressed={format === 'feed'}
                      onClick={() => setFormat('feed')}
                    >
                      Feed 4:5
                    </button>
                    <button
                      type="button"
                      aria-pressed={format === 'story'}
                      onClick={() => setFormat('story')}
                    >
                      Story 9:16
                    </button>
                  </div>
                </div>
                <div className="shr-group" style={{ justifyContent: 'end' }}>
                  <button
                    type="button"
                    className="shr-toggle"
                    aria-pressed={showGoing}
                    onClick={() => setShowGoing(!showGoing)}
                  >
                    Mostrar quantos vão
                    <i aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="shr-dests">
            {dests.map((dest) => (
              <button
                key={dest.id}
                type="button"
                className="shr-dest"
                disabled={!data || busy !== null}
                onClick={dest.run}
              >
                <span
                  style={
                    dest.bg ? { background: dest.bg, color: '#fff' } : undefined
                  }
                >
                  {busy === dest.id ? <Spinner /> : dest.icon}
                </span>
                <span>{dest.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </FolhaNativa>
  )
}

/** Abre a folha num botão qualquer: guarda o jogo aberto. */
export function useCompartilhar() {
  const [eventId, setEventId] = useState<string | null>(null)
  const node = eventId ? (
    <CompartilharJogo eventId={eventId} onClose={() => setEventId(null)} />
  ) : null
  return { open: setEventId, node }
}

function Spinner() {
  return (
    <span
      className="shr-spin"
      style={{ position: 'static', display: 'block' }}
      aria-hidden="true"
    />
  )
}

const svg = (children: ReactNode, size = 26) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
)

function IconClose() {
  return svg(
    <path
      d="M6.3 4.6 12 10.3l5.7-5.7 1.7 1.7-5.7 5.7 5.7 5.7-1.7 1.7-5.7-5.7-5.7 5.7-1.7-1.7 5.7-5.7-5.7-5.7z"
      fill="currentColor"
    />,
    18
  )
}
function IconLink() {
  return svg(
    <>
      <path
        d="M14.5 6.5H17a5.5 5.5 0 0 1 0 11h-2.5v-2.6H17a2.9 2.9 0 0 0 0-5.8h-2.5z"
        fill="currentColor"
        opacity="0.35"
      />
      <path
        d="M9.5 6.5H7a5.5 5.5 0 0 0 0 11h2.5v-2.6H7a2.9 2.9 0 0 1 0-5.8h2.5z"
        fill="currentColor"
      />
      <rect x="7.6" y="10.7" width="8.8" height="2.6" rx="1.3" fill="#c9f135" />
    </>
  )
}
function IconWhatsApp() {
  return svg(
    <>
      <path
        d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5z"
        fill="currentColor"
      />
      <path
        d="M8.6 7.6c.3-.6.6-.6.9-.6h.6c.2 0 .4 0 .6.5l.8 1.9c.1.2.1.4 0 .6l-.6.8c-.1.2-.2.3 0 .6.6 1 1.6 2 2.7 2.6.3.2.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.8.9c.3.1.4.3.4.5 0 .5-.3 1.6-1.4 2-1 .4-2.6.3-4.6-1-2.4-1.6-3.7-3.8-3.9-4.8-.2-1 .2-2.2.7-2.9z"
        fill="#25d366"
      />
    </>,
    28
  )
}
function IconInstagram() {
  return svg(
    <>
      <rect
        x="3"
        y="3"
        width="18"
        height="18"
        rx="5.5"
        fill="currentColor"
        opacity=".3"
      />
      <path
        fillRule="evenodd"
        d="M12 7.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6zm0 2.3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"
        fill="currentColor"
      />
      <circle cx="17.2" cy="6.8" r="1.3" fill="currentColor" />
    </>
  )
}
function IconGrid() {
  return svg(
    <>
      <rect
        x="3"
        y="3"
        width="18"
        height="18"
        rx="4"
        fill="currentColor"
        opacity=".3"
      />
      <rect
        x="5.5"
        y="5.5"
        width="5.5"
        height="5.5"
        rx="1.2"
        fill="currentColor"
      />
      <rect
        x="13"
        y="5.5"
        width="5.5"
        height="5.5"
        rx="1.2"
        fill="currentColor"
      />
      <rect
        x="5.5"
        y="13"
        width="5.5"
        height="5.5"
        rx="1.2"
        fill="currentColor"
      />
      <rect
        x="13"
        y="13"
        width="5.5"
        height="5.5"
        rx="1.2"
        fill="currentColor"
      />
    </>
  )
}
function IconTikTok() {
  return svg(
    <path
      d="M13.2 3h3c.3 2.2 1.8 3.8 4 4v3.1a7 7 0 0 1-4-1.3v6.7a5.6 5.6 0 1 1-5.6-5.6c.3 0 .6 0 .9.1v3.2a2.5 2.5 0 1 0 1.7 2.3z"
      fill="currentColor"
    />,
    24
  )
}
function IconDownload() {
  return svg(
    <>
      <path
        d="M4.5 13.5h3v4.5h9v-4.5h3v7.5h-15z"
        fill="currentColor"
        opacity="0.3"
      />
      <path
        d="M10.8 3h2.4v8.6l2.6-2.6 1.7 1.7-5.5 5.5-5.5-5.5 1.7-1.7 2.6 2.6z"
        fill="currentColor"
      />
    </>
  )
}
function IconMore() {
  return svg(
    <>
      <circle cx="5.5" cy="12" r="2.2" fill="currentColor" opacity=".35" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
      <circle cx="18.5" cy="12" r="2.2" fill="#c9f135" />
    </>
  )
}
