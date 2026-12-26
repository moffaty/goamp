/** A menu from the bottom of the screen: finger-sized rows, closed by back. */
import { dressPopup, mobileStack } from '../webamp/retro-ui'
import { retroIcon } from '../webamp/retro'

export interface SheetItem {
  label: string
  run?: () => void
  icon?: string
  /** A small heading instead of a row. */
  heading?: boolean
  checked?: boolean
}

const ID = 'goamp-sheet'

export function closeSheet(): void {
  document.getElementById(ID)?.remove()
  mobileStack.remove(ID)
}

export function openSheet(title: string, items: SheetItem[]): void {
  closeSheet()
  const shade = document.createElement('div')
  shade.id = ID
  shade.className = 'phone-ui'
  const box = document.createElement('div')
  dressPopup(box)
  box.classList.add('phone-sheet')
  box.setAttribute('role', 'menu')
  box.setAttribute('aria-label', title)
  if (title) box.append(heading(title))
  for (const item of items) {
    if (item.heading) {
      box.append(heading(item.label))
      continue
    }
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'phone-row'
    row.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox')
    if (item.checked !== undefined) row.setAttribute('aria-checked', String(item.checked))
    const icon = document.createElement('span')
    icon.className = 'phone-icon'
    const name = item.checked ? 'check' : item.icon
    if (name) icon.innerHTML = retroIcon(name)
    const label = document.createElement('span')
    label.className = 'phone-row-text'
    label.textContent = item.label
    row.append(icon, label)
    row.addEventListener('click', () => {
      closeSheet()
      item.run?.()
    })
    box.append(row)
  }
  shade.append(box)
  shade.addEventListener('click', (e) => { if (e.target === shade) closeSheet() })
  document.body.append(shade)
  mobileStack.push({ id: ID, close: closeSheet })
}

function heading(text: string): HTMLElement {
  const h = document.createElement('div')
  h.className = 'phone-heading'
  h.textContent = text
  return h
}
