import { createContext } from 'react'

/** A linha de resultado em cima do botão: a compra e o Restaurar do cabeçalho. */
export const Notice = createContext<{
  notice: string | undefined
  setNotice: (text: string | undefined) => void
}>({ notice: undefined, setNotice: () => {} })
