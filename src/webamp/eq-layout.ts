// The equalizer starts rolled up to its title bar, so a first launch shows the
// player and the playlist. Opening it once is remembered.

const STORAGE_KEY = 'goamp-eq-open'
const MAIN_HEIGHT = 116
const EQ_HEIGHT = 116
/** Height of a window in shade mode, as Webamp draws it. */
const SHADE_HEIGHT = 14

interface WebampStore {
  getState(): any
  dispatch(action: { type: string; [key: string]: unknown }): void
  subscribe(listener: () => void): () => void
}

export function eqStartsOpen(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  try {
    return storage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** Window positions for Webamp's `__initialWindowLayout`. */
export function initialWindowLayout(eqOpen: boolean) {
  const eqHeight = eqOpen ? EQ_HEIGHT : SHADE_HEIGHT
  return {
    main: { position: { x: 0, y: 0 } },
    equalizer: { position: { x: 0, y: MAIN_HEIGHT } },
    playlist: { position: { x: 0, y: MAIN_HEIGHT + eqHeight }, size: [0, 4] },
  }
}

/**
 * Rolls the equalizer up when it should start closed, then remembers each
 * time the user opens or rolls it up. Webamp's own shade button moves the
 * playlist below it, because the playlist starts docked right under it.
 */
export function applyEqLayout(
  webamp: unknown,
  eqOpen: boolean,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  const store = (webamp as { store?: WebampStore } | null)?.store
  if (!store) return
  if (!eqOpen) store.dispatch({ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId: 'equalizer' })

  // The EQ button hides a whole window; on the rolled-up strip people mean "open it".
  document.addEventListener('click', (e) => {
    if (!(e.target as Element | null)?.closest?.('#main-window #equalizer-button')) return
    const eq = store.getState()?.windows?.genWindows?.equalizer
    if (!eq?.open || !eq.shade) return
    e.preventDefault()
    e.stopImmediatePropagation()
    store.dispatch({ type: 'TOGGLE_WINDOW_SHADE_MODE', windowId: 'equalizer' })
  }, true)

  let shaded = isShaded(store)
  store.subscribe(() => {
    const now = isShaded(store)
    if (now === shaded) return
    shaded = now
    try {
      storage.setItem(STORAGE_KEY, now ? '0' : '1')
    } catch {
      /* storage blocked: the choice just is not remembered */
    }
  })
}

function isShaded(store: WebampStore): boolean {
  return Boolean(store.getState()?.windows?.genWindows?.equalizer?.shade)
}
