import { useCallback, useEffect, useRef, useState } from 'react'

import { env } from '@/lib/env'

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      appearance: 'interaction-only'
      callback: (token: string) => void
      'expired-callback': () => void
      'error-callback': () => void
      'timeout-callback': () => void
    }
  ) => string
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let script: Promise<TurnstileApi> | undefined

/** Sem `onload` nesse prazo, o script conta como falho (rede que não responde). */
const LOAD_TIMEOUT_MS = 20_000

function loadTurnstile(): Promise<TurnstileApi> {
  script ??= new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src =
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    el.async = true
    // Falhou, esquece o cache: o próximo `reset` tenta carregar de novo.
    const fail = () => {
      clearTimeout(timer)
      script = undefined
      el.remove()
      reject(new Error('Turnstile indisponível'))
    }
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS)
    el.onload = () => {
      clearTimeout(timer)
      if (window.turnstile) resolve(window.turnstile)
      else fail()
    }
    el.onerror = fail
    document.head.appendChild(el)
  })
  return script
}

type WidgetProps = {
  onToken: (token?: string) => void
  onFail: () => void
  failed: boolean
  onRetry: () => void
}

function TurnstileWidget({ onToken, onFail, failed, onRetry }: WidgetProps) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const siteKey = env.VITE_TURNSTILE_SITE_KEY
    if (!siteKey) return
    let widgetId: string | undefined
    let unmounted = false
    const fail = () => {
      if (!unmounted) onFail()
    }
    loadTurnstile()
      .then((turnstile) => {
        if (unmounted || !container.current) return
        widgetId = turnstile.render(container.current, {
          sitekey: siteKey,
          // Invisível para quem passa direto; aparece só se houver desafio.
          appearance: 'interaction-only',
          callback: onToken,
          'expired-callback': () => onToken(undefined),
          'error-callback': fail,
          'timeout-callback': fail
        })
      })
      .catch(fail)
    return () => {
      unmounted = true
      if (widgetId) window.turnstile?.remove(widgetId)
    }
  }, [onToken, onFail])

  if (!env.VITE_TURNSTILE_SITE_KEY) return null
  return (
    <>
      <div ref={container} />
      {failed ? (
        <div role="alert" style={FALHA}>
          <span>
            <b>A verificação de segurança não carregou.</b> Confira a conexão ou
            o bloqueador de anúncios e tente de novo.
          </span>
          <button type="button" onClick={onRetry} style={TENTAR}>
            Tentar de novo
          </button>
        </div>
      ) : null}
    </>
  )
}

// Estilo neutro: o aviso aparece em formulários de desenhos diferentes
// (casca do torcedor, página do bar, telas de conta) e herda a cor de cada um.
const FALHA = {
  display: 'grid',
  gap: 6,
  fontSize: 14,
  lineHeight: 1.4
} as const
const TENTAR = {
  justifySelf: 'start',
  padding: 0,
  border: 0,
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  fontWeight: 600,
  textDecoration: 'underline',
  cursor: 'pointer'
} as const

/**
 * Guarda o token e deixa o envio esperar por ele (WEB-254). Sem prazo: o envio
 * espera até o token chegar ou o widget falhar (`fail`), e aí resolve vazio
 * para o formulário mostrar o erro. Nunca resolve vazio por cansaço, senão o
 * envio sairia sem token e o servidor recusaria.
 */
export function createTokenGate() {
  let token: string | undefined
  let failed = false
  const waiting: ((token?: string) => void)[] = []
  return {
    set(next?: string) {
      token = next
      if (!next) return
      failed = false
      for (const resolve of waiting.splice(0)) resolve(next)
    },
    fail() {
      token = undefined
      failed = true
      for (const resolve of waiting.splice(0)) resolve(undefined)
    },
    reset() {
      token = undefined
      failed = false
    },
    get failed() {
      return failed
    },
    wait() {
      if (token || failed) return Promise.resolve<string | undefined>(token)
      return new Promise<string | undefined>((resolve) => {
        waiting.push(resolve)
      })
    }
  }
}

/**
 * Cloudflare Turnstile para formulário público. `widget` vai no fim do
 * formulário: mesmo invisível ele é um item do flex, e no meio somaria um
 * `gap` a mais. Antes do envio, `await ready()`: espera o token e, se o
 * Turnstile não carregou, devolve `false` e o widget mostra o erro com
 * "Tentar de novo" — o formulário só sai do estado de envio. `fetchOptions`
 * leva o token ao plugin `captcha` do better-auth (header
 * `x-captcha-response`), nunca vazio. O token vale uma vez só: chame `reset`
 * depois de cada envio, deu certo ou não.
 *
 * WEB-254: o token chega alguns instantes depois da página. Quem enviava antes
 * disso (senha preenchida pelo navegador + Enter) mandava o header vazio e
 * levava 400 na primeira tentativa. Por isso o envio espera o token.
 *
 * Sem `VITE_TURNSTILE_SITE_KEY` não renderiza nada e não manda header — o
 * servidor só o exige quando tem `TURNSTILE_SECRET_KEY`.
 */
export function useTurnstile() {
  const [generation, setGeneration] = useState(0)
  const [failed, setFailed] = useState(false)
  const [gate] = useState(createTokenGate)
  const enabled = Boolean(env.VITE_TURNSTILE_SITE_KEY)
  const onFail = useCallback(() => {
    gate.fail()
    setFailed(true)
  }, [gate])

  const reset = () => {
    gate.reset()
    setFailed(false)
    setGeneration((g) => g + 1)
  }

  return {
    /** `true` com o token na mão (ou sem Turnstile); `false` se ele falhou. */
    async ready() {
      if (!enabled) return true
      // Enviar de novo depois da falha também recarrega o widget.
      if (gate.failed) reset()
      return (await gate.wait()) !== undefined
    },
    fetchOptions: {
      onRequest: async ({ headers }: { headers: Headers }) => {
        if (!enabled) return
        const token = await gate.wait()
        if (token) headers.set('x-captcha-response', token)
      }
    },
    widget: (
      <TurnstileWidget
        key={generation}
        onToken={gate.set}
        onFail={onFail}
        failed={failed}
        onRetry={reset}
      />
    ),
    reset
  }
}
