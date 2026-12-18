import { describe, expect, test } from 'bun:test'
import { type RecentsFile, recentsStore } from './recents-store'

function fakeFile(text: string | null, deleteFails = false) {
  const state = { text, deleteFails }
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
      if (state.deleteFails) throw new Error('EPERM')
      state.text = null
    }
  }
  return { state, open: () => file }
}

describe('conversas guardadas da busca com IA', () => {
  test('apagar com sucesso libera o arquivo para a conta nova', () => {
    const { state, open } = fakeFile(JSON.stringify(['da conta A']))
    const store = recentsStore<string>(open)
    expect(store.read()).toEqual(['da conta A'])
    expect(store.forget()).toBe(true)
    expect(state.text).toBeNull()
    store.write(['da conta B'])
    expect(store.read()).toEqual(['da conta B'])
  })

  test('apagar que falha fecha o arquivo: a conta nova não lê nem grava nele', () => {
    const { state, open } = fakeFile(JSON.stringify(['da conta A']), true)
    const store = recentsStore<string>(open)
    expect(store.forget()).toBe(false)
    expect(store.read()).toEqual([])
    store.write(['da conta B'])
    expect(state.text).toBe(JSON.stringify(['da conta A']))
  })

  test('a nova tentativa que apaga abre o arquivo de novo', () => {
    const { state, open } = fakeFile(JSON.stringify(['da conta A']), true)
    const store = recentsStore<string>(open)
    expect(store.forget()).toBe(false)
    state.deleteFails = false
    expect(store.forget()).toBe(true)
    expect(store.read()).toEqual([])
    store.write(['da conta B'])
    expect(store.read()).toEqual(['da conta B'])
  })

  test('sem arquivo, esquecer dá certo', () => {
    const store = recentsStore<string>(fakeFile(null, true).open)
    expect(store.forget()).toBe(true)
    expect(store.read()).toEqual([])
  })
})
