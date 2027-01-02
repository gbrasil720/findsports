import { useState } from 'react'
import { toast } from 'sonner'
import { getUserFacingMessage } from '@/lib/user-facing-error'

/*
 * Para onde o cartaz vai. WhatsApp e link levam o endereço, que o próprio
 * WhatsApp mostra com o cartaz na prévia; Stories, Feed e TikTok precisam do
 * arquivo: a folha do sistema no celular, e no computador a imagem salva com
 * o link copiado.
 */

export type Destino =
  | 'whatsapp'
  | 'stories'
  | 'feed'
  | 'tiktok'
  | 'link'
  | 'baixar'
  | 'imprimir'
  | 'mais'

export type Envio = {
  /** O endereço da imagem, relativo à origem. */
  imagem: string
  arquivo: string
  link: () => Promise<string>
  texto: (url: string) => string
}

const DICA: Partial<Record<Destino, string>> = {
  stories: 'No Instagram, crie um story com ela e cole o link no adesivo.',
  feed: 'No Instagram, poste a imagem e cole o link na bio.',
  tiktok: 'Agora é só postar no TikTok.'
}

async function lerArquivo({ imagem, arquivo }: Envio) {
  // O navegador guarda a imagem por 10 min, e o bar pode ter mudado o jogo.
  const resposta = await fetch(imagem, { cache: 'no-store' })
  if (!resposta.ok) throw new Error('Imagem indisponível')
  return new File([await resposta.blob()], arquivo, { type: 'image/png' })
}

function salvar(arquivo: File) {
  const url = URL.createObjectURL(arquivo)
  const a = document.createElement('a')
  a.href = url
  a.download = arquivo.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Imprime só a imagem, numa página, por um iframe escondido. */
function imprimir(arquivo: File) {
  const src = URL.createObjectURL(arquivo)
  return new Promise<void>((pronto, falhou) => {
    const quadro = document.createElement('iframe')
    quadro.style.cssText =
      'position:fixed;width:0;height:0;border:0;visibility:hidden'
    quadro.setAttribute('aria-hidden', 'true')
    document.body.append(quadro)
    const doc = quadro.contentDocument
    if (!doc) return falhou(new Error('Impressão indisponível'))
    const estilo = doc.createElement('style')
    estilo.textContent =
      '@page{margin:8mm}body{margin:0;display:grid;place-items:center;height:100vh}img{max-width:100%;max-height:100vh}'
    const img = doc.createElement('img')
    img.onload = () => {
      quadro.contentWindow?.addEventListener('afterprint', () =>
        setTimeout(() => {
          quadro.remove()
          URL.revokeObjectURL(src)
        }, 0)
      )
      quadro.contentWindow?.focus()
      quadro.contentWindow?.print()
      pronto()
    }
    img.onerror = () => {
      quadro.remove()
      falhou(new Error('Imagem indisponível'))
    }
    doc.head.append(estilo)
    doc.body.append(img)
    img.src = src
  })
}

const recusou = (erro: unknown, nome: string) =>
  erro instanceof DOMException && erro.name === nome

/** Manda o cartaz; `ocupado` é o destino em curso. */
export function useEnviarCartaz(onMandou?: () => void) {
  const [ocupado, setOcupado] = useState<Destino | null>(null)

  async function executar(destino: Destino, envio: Envio, aba: Window | null) {
    switch (destino) {
      case 'whatsapp': {
        const alvo = `https://wa.me/?text=${encodeURIComponent(envio.texto(await envio.link()))}`
        if (aba) aba.location.href = alvo
        else window.location.href = alvo
        return
      }
      case 'link':
        await navigator.clipboard.writeText(await envio.link())
        toast.success('Link copiado')
        return
      case 'baixar':
        salvar(await lerArquivo(envio))
        toast.success('Imagem salva')
        return
      case 'imprimir':
        return imprimir(await lerArquivo(envio))
      case 'mais': {
        const url = await envio.link()
        if (typeof navigator.share === 'function') {
          // O texto já traz o endereço.
          await navigator.share({ text: envio.texto(url) })
          return
        }
        await navigator.clipboard.writeText(url)
        toast.success('Link copiado')
        return
      }
      default: {
        const [arquivo, url] = await Promise.all([
          lerArquivo(envio),
          envio.link()
        ])
        if (navigator.canShare?.({ files: [arquivo] })) {
          try {
            await navigator.share({ files: [arquivo], text: envio.texto(url) })
            return
          } catch (erro) {
            // A imagem demorou e o toque perdeu a validade: salva o arquivo.
            if (!recusou(erro, 'NotAllowedError')) throw erro
          }
        }
        salvar(arquivo)
        const copiou = await navigator.clipboard?.writeText(url).then(
          () => true,
          () => false
        )
        toast.success(
          `${copiou ? 'Imagem salva e link copiado' : 'Imagem salva'}. ${DICA[destino]}`
        )
      }
    }
  }

  async function mandar(destino: Destino, envio: Envio) {
    if (ocupado) return
    // A aba abre no clique (depois de um `await` o navegador a bloqueia); o
    // endereço chega quando o link existe.
    const aba = destino === 'whatsapp' ? window.open('', '_blank') : null
    setOcupado(destino)
    try {
      await executar(destino, envio, aba)
      onMandou?.()
    } catch (erro) {
      aba?.close()
      // Fechar a folha do sistema não é erro.
      if (!recusou(erro, 'AbortError'))
        toast.error(getUserFacingMessage(erro, 'Não deu para mandar o cartaz.'))
    } finally {
      setOcupado(null)
    }
  }

  return { mandar, ocupado }
}
