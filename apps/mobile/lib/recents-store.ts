/** O pedaço do `File` do `expo-file-system` que as conversas guardadas usam. */
export type RecentsFile = {
  exists: boolean
  textSync(): string
  create(): void
  write(text: string): void
  delete(): void
}

/**
 * As conversas guardadas da busca com IA, um arquivo do aparelho por conta, com
 * o id da dona dentro (`{ owner, recents }`), gravados juntos. Só a conta da
 * sessão lida (`setAccount`, de `sessionAccount`) lê e grava, e só o arquivo
 * dela. Sair da conta não apaga: quem volta encontra as suas (dono,
 * 27/12/2026). `forget` é da exclusão da conta.
 */
export function recentsStore<T>(open: (account: string) => RecentsFile) {
  let account: string | null = null
  return {
    setAccount(next: string | null) {
      account = next
    },
    read(): T[] {
      if (!account) return []
      try {
        const file = open(account)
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
        const file = open(account)
        if (!file.exists) file.create()
        file.write(JSON.stringify({ owner: account, recents: list }))
      } catch {}
    },
    forget(gone: string) {
      try {
        const file = open(gone)
        if (file.exists) file.delete()
      } catch {}
    }
  }
}
