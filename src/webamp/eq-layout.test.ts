import { describe, it, expect } from 'vitest'
import { applyEqLayout, eqStartsOpen, initialWindowLayout } from './eq-layout'

function fakeStore(shade = false) {
  let state = { windows: { genWindows: { equalizer: { shade } } } }
  const listeners: Array<() => void> = []
  const actions: Array<{ type: string; [key: string]: unknown }> = []
  return {
    actions,
    getState: () => state,
    dispatch(action: { type: string; [key: string]: unknown }) {
      actions.push(action)
      if (action.type === 'TOGGLE_WINDOW_SHADE_MODE' && action.windowId === 'equalizer') {
        state = { windows: { genWindows: { equalizer: { shade: !state.windows.genWindows.equalizer.shade } } } }
        listeners.forEach((l) => l())
      }
    },
    subscribe(listener: () => void) {
      listeners.push(listener)
      return () => {}
    },
  }
}

function memoryStorage() {
  const data: Record<string, string> = {}
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) }
}

describe('equalizer layout', () => {
  it('starts rolled up until the user opens it once', () => {
    const storage = memoryStorage()
    expect(eqStartsOpen(storage)).toBe(false)
    storage.setItem('goamp-eq-open', '1')
    expect(eqStartsOpen(storage)).toBe(true)
  })

  it('docks the playlist right under the rolled-up equalizer', () => {
    expect(initialWindowLayout(false).playlist.position.y).toBe(130)
    expect(initialWindowLayout(true).playlist.position.y).toBe(232)
  })

  it('rolls the equalizer up on start when it should be closed', () => {
    const store = fakeStore()
    applyEqLayout({ store }, false, memoryStorage())
    expect(store.actions).toEqual([{ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId: 'equalizer' }])
  })

  it('leaves an open equalizer alone', () => {
    const store = fakeStore()
    applyEqLayout({ store }, true, memoryStorage())
    expect(store.actions).toEqual([])
  })

  it('remembers when the user opens or rolls it up', () => {
    const store = fakeStore()
    const storage = memoryStorage()
    applyEqLayout({ store }, false, storage)
    expect(storage.data['goamp-eq-open']).toBeUndefined()

    store.dispatch({ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId: 'equalizer' })
    expect(storage.data['goamp-eq-open']).toBe('1')

    store.dispatch({ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId: 'equalizer' })
    expect(storage.data['goamp-eq-open']).toBe('0')
  })

  it('does nothing without a Webamp store', () => {
    expect(() => applyEqLayout(null, false, memoryStorage())).not.toThrow()
  })
})
