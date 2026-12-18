import { describe, expect, test } from 'bun:test'
import { type RecentsFile, recentsStore } from './recents-store'

function fakeFile(text: string | null) {
  const state = { text }
  const file: RecentsFile = {
    get exists() {
      return state.text !== null
    },
    textSync: () => state.text ?? '',
    create: () => {
      state.text = ''
    },
    write: (next) => {
      state.text = next
    },
    delete: () => {
      throw new Error('EPERM')
    }
  }
  return { state, open: () => file }
}

describe('conversas guardadas da busca com IA', () => {
  test('o dono vai dentro do arquivo, na mesma escrita', () => {
    const { state, open } = fakeFile(null)
    const store = recentsStore<string>(open)
    store.setAccount('A')
    store.write(['oi'])
    expect(JSON.parse(state.text ?? '')).toEqual({
      owner: 'A',
      recents: ['oi']
    })
  })

  test('sem conta lida, nada se lê nem se grava', () => {
    const saved = JSON.stringify({ owner: 'A', recents: ['oi'] })
    const { state, open } = fakeFile(saved)
    const store = recentsStore<string>(open)
    expect(store.read()).toEqual([])
    store.write(['outra'])
    expect(state.text).toBe(saved)
  })

  test('outra conta lê vazio, e apagar que falha não muda isso', () => {
    const { open } = fakeFile(JSON.stringify({ owner: 'A', recents: ['oi'] }))
    const store = recentsStore<string>(open)
    store.forget()
    store.setAccount('B')
    expect(store.read()).toEqual([])
    store.setAccount('A')
    expect(store.read()).toEqual(['oi'])
  })
})
