export type Fetch = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>

/**
 * Um `fetch` que desiste em `ms` com a frase que `isTransientError` lê como
 * falta de rede: servidor que aceita a conexão e não responde prendia a tela
 * pelos ~60 s do iOS. O corpo também conta no teto, porque o portal de Wi-Fi
 * pode mandar o cabeçalho e parar. `isApi` diz se o corpo de um 2xx veio da
 * API; o que não veio também vira falta de rede.
 */
export function fetchWithin(
  fetchImpl: Fetch,
  ms: number,
  isApi: (text: string) => boolean = () => true
): Fetch {
  return async (input, init) => {
    const controller = new AbortController()
    const outer = init?.signal
    const abort = () => controller.abort()
    if (outer?.aborted) abort()
    outer?.addEventListener('abort', abort)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      abort()
    }, ms)
    try {
      const response = await fetchImpl(input, {
        ...init,
        signal: controller.signal
      })
      if (!response.ok) return response
      const text = await response.text()
      if (!isApi(text))
        throw new TypeError('Network request failed: resposta fora da API')
      return new Response(text, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      })
    } catch (error) {
      if (timedOut) throw new TypeError('Network request timed out')
      throw error
    } finally {
      clearTimeout(timer)
      outer?.removeEventListener('abort', abort)
    }
  }
}
