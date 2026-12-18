/** O pedaço do `File` do `expo-file-system` que as conversas guardadas usam. */
export type RecentsFile = {
  exists: boolean
  textSync(): string
  create(): void
  write(text: string): void
  delete(): void
}

/**
 * As conversas guardadas da busca com IA, num arquivo do aparelho. Se apagar
 * falha quando a conta sai, o arquivo ainda é da conta anterior: até sair,
 * nada se lê nem se grava nele, e `forget` devolve `false` para o dono gravado
 * continuar o anterior (`ownersStep`, que tenta apagar de novo a cada passo da
 * sessão, também depois de o app reabrir).
 */
export function recentsStore<T>(open: () => RecentsFile) {
  let stuck = false
  return {
    has() {
      try {
        return open().exists
      } catch {
        return false
      }
    },
    read(): T[] {
      if (stuck) return []
      try {
        const file = open()
        return file.exists ? (JSON.parse(file.textSync()) as T[]) : []
      } catch {
        return []
      }
    },
    write(list: T[]) {
      if (stuck) return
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
        stuck = false
      } catch {
        stuck = true
      }
      return !stuck
    }
  }
}
