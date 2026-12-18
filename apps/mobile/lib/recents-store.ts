/** O pedaço do `File` do `expo-file-system` que as conversas guardadas usam. */
export type RecentsFile = {
  exists: boolean
  textSync(): string
  create(): void
  write(text: string): void
  delete(): void
}

/**
 * As conversas guardadas da busca com IA, num arquivo do aparelho, com o id da
 * conta dona dentro (`{ owner, recents }`), gravados juntos. Só a conta da
 * sessão lida (`setAccount`, de `sessionAccount`) lê e grava: arquivo de outra
 * conta, ou do formato antigo (sem dono), lê vazio, e a gravação seguinte o
 * troca. Apagar na troca de conta (`forget`) é só limpeza.
 */
export function recentsStore<T>(open: () => RecentsFile) {
  let account: string | null = null
  return {
    setAccount(next: string | null) {
      account = next
    },
    read(): T[] {
      if (!account) return []
      try {
        const file = open()
        if (!file.exists) return []
        const saved = JSON.parse(file.textSync()) as {
          owner?: unknown
          recents?: unknown
        } | null
        return saved?.owner === account && Array.isArray(saved.recents)
          ? (saved.recents as T[])
          : []
      } catch {
        return []
      }
    },
    write(list: T[]) {
      if (!account) return
      try {
        const file = open()
        if (!file.exists) file.create()
        file.write(JSON.stringify({ owner: account, recents: list }))
      } catch {}
    },
    forget() {
      try {
        const file = open()
        if (file.exists) file.delete()
      } catch {}
    }
  }
}
