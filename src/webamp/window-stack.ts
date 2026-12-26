// GOAMP windows in mobile mode open full width over the player, one at a
// time: the newest covers the others, and the Android back gesture closes it
// and uncovers the one below. Back presses are taken from Android only while
// a window is open; with none open, back does what Android does by default
// and sends the app to the background.

export interface StackEntry {
  id: string
  close: () => void
}

export class WindowStack {
  private entries: StackEntry[] = []

  constructor(private readonly onChange: (stack: readonly StackEntry[]) => void = () => {}) {}

  /** A window was shown: it goes on top (moved there if already open). */
  push(entry: StackEntry): void {
    this.entries = this.entries.filter((e) => e.id !== entry.id)
    this.entries.push(entry)
    this.onChange(this.entries)
  }

  /** A window was closed, by back or by its own close button. */
  remove(id: string): void {
    const before = this.entries.length
    this.entries = this.entries.filter((e) => e.id !== id)
    if (this.entries.length !== before) this.onChange(this.entries)
  }

  top(): StackEntry | undefined {
    return this.entries[this.entries.length - 1]
  }

  /** What is open, the first opened first. */
  ids(): string[] {
    return this.entries.map((e) => e.id)
  }

  get size(): number {
    return this.entries.length
  }

  /**
   * The back gesture: closes the top window. Returns false when no window
   * was open, so the caller lets Android handle back itself.
   */
  back(): boolean {
    const top = this.top()
    if (!top) return false
    this.remove(top.id)
    top.close()
    return true
  }
}

type Unlisten = () => void

/**
 * Takes Android back presses while `stack` has a window open and gives them
 * back to Android when it empties. `listen` is Tauri's onBackButtonPress
 * (injected for tests); it may be missing or fail outside the Android app.
 */
export function bindBackGesture(
  stack: { size: number; back(): boolean },
  listen: (handler: () => void) => Promise<Unlisten>,
): (open: number) => void {
  let unlisten: Unlisten | null = null
  let pending: Promise<void> | null = null
  return (open: number) => {
    if (open > 0 && !unlisten && !pending) {
      pending = listen(() => stack.back())
        .then((u) => {
          unlisten = u
          // The last window closed while the listener was being added.
          if (stack.size === 0) {
            unlisten()
            unlisten = null
          }
        })
        .catch(() => {})
        .finally(() => {
          pending = null
        })
    } else if (open === 0 && unlisten) {
      unlisten()
      unlisten = null
    }
  }
}
