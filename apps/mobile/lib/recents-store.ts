/** O pedaço do `File` do `expo-file-system` que as conversas guardadas usam. */
export type RecentsFile = {
  exists: boolean
  textSync(): string
  create(): void
  write(text: string): void
  delete(): void
}

/**
 * As conversas guardadas da busca com IA, num arquivo do aparelho. Nasce
 * fechado: só lê e grava depois de `setOpen(true)`, que a sessão dá quando a
 * conta lida é a dona gravada do arquivo (`recentsOpen`). `forget` devolve
 * `false` se o arquivo continua no aparelho, e aí o dono gravado não muda
 * (`ownersStep`).
 */
export function recentsStore<T>(open: () => RecentsFile) {
  let allowed = false
  return {
    setOpen(next: boolean) {
      allowed = next
    },
    has() {
      try {
        return open().exists
      } catch {
        return false
      }
    },
    read(): T[] {
      if (!allowed) return []
      try {
        const file = open()
        return file.exists ? (JSON.parse(file.textSync()) as T[]) : []
      } catch {
        return []
      }
    },
    write(list: T[]) {
      if (!allowed) return
      try {
        const file = open()
        if (!file.exists) file.create()
        file.write(JSON.stringify(list))
      } catch {}
    },
    /** Apaga o arquivo; `false` se ele continua no aparelho. */
    forget() {
      try {
        const file = open()
        if (file.exists) file.delete()
        return true
      } catch {
        return false
      }
    }
  }
}
