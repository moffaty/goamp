/**
 * Keyboard for a list of rows: one Tab stop, arrows move, Enter or Space
 * presses the row. Call it again after the rows are drawn anew.
 */
const wired = new WeakSet<HTMLElement>()

export function listKeys(list: HTMLElement, selector: string): void {
  const rows = () => [...list.querySelectorAll<HTMLElement>(selector)].filter((r) => r.style.display !== 'none')
  const stop = (row: HTMLElement | undefined) => {
    for (const r of list.querySelectorAll<HTMLElement>(selector)) r.tabIndex = r === row ? 0 : -1
  }
  const all = rows()
  stop(all.find((r) => r.classList.contains('is-active')) ?? all[0])
  if (wired.has(list)) return
  wired.add(list)
  list.addEventListener('focusin', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(selector)
    if (row) stop(row)
  })
  list.addEventListener('keydown', (e) => {
    const row = e.target as HTMLElement
    // Buttons inside a row answer for themselves.
    if (row !== list && !row.matches(selector)) return
    const now = rows()
    const at = now.indexOf(row)
    let to: HTMLElement | undefined
    if (e.key === 'ArrowDown') to = now[at + 1]
    else if (e.key === 'ArrowUp') to = at < 0 ? now[now.length - 1] : now[at - 1]
    else if (e.key === 'Home') to = now[0]
    else if (e.key === 'End') to = now[now.length - 1]
    else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) row.click()
    else return
    e.preventDefault()
    // The arrows also change the player's volume.
    e.stopPropagation()
    to?.focus()
  })
}
