/** Hides the player until it is laid out for the phone, so it does not jump. */
import { ensurePhoneStyles } from './styles'

export function startPhone(): void {
  ensurePhoneStyles()
  document.documentElement.classList.add('goamp-mobile', 'phone-starting')
  if (!('currentCSSZoom' in Element.prototype)) document.documentElement.classList.add('phone-old-zoom')
  // Whatever goes wrong at the start has to be visible.
  setTimeout(phoneReady, 6000)
}

export const phoneReady = (): void => document.documentElement.classList.remove('phone-starting')
