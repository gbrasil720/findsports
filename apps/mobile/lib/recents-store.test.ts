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
  test('nasce fechado: nada se lê nem se grava antes de a sessão abrir', () => {
    const { state, open } = fakeFile(JSON.stringify(['da conta A']))
    const store = recentsStore<string>(open)
    expect(store.read()).toEqual([])
    store.write(['outra'])
    expect(state.text).toBe(JSON.stringify(['da conta A']))
    store.setOpen(true)
    expect(store.read()).toEqual(['da conta A'])
  })

  test('apagar devolve se o arquivo saiu', () => {
    const ok = fakeFile(JSON.stringify(['da conta A']))
    expect(recentsStore<string>(ok.open).forget()).toBe(true)
    expect(ok.state.text).toBeNull()
    const stuck = fakeFile(JSON.stringify(['da conta A']), true)
    expect(recentsStore<string>(stuck.open).forget()).toBe(false)
    expect(stuck.state.text).toBe(JSON.stringify(['da conta A']))
  })

  test('sem arquivo, apagar dá certo', () => {
    expect(recentsStore<string>(fakeFile(null, true).open).forget()).toBe(true)
  })
})
