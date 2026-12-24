/**
 * Visible error overlay for production builds without devtools.
 * Renders a draggable, copyable error panel directly in the DOM when something
 * during startup throws or rejects. Critical on Windows production builds
 * where the user has no console access.
 */
import { logEvent } from './event-log'
import { showStatus } from '../features/autoplay/autoplay-status'
import { t } from '../i18n'

export function showErrorOverlay(title: string, err: unknown): void {
  const message = err instanceof Error
    ? `${err.name}: ${err.message}\n\n${err.stack ?? '(no stack)'}`
    : String(err)

  const existing = document.getElementById('goamp-error-overlay')
  if (existing) existing.remove()

  const overlay = document.createElement('div')
  overlay.id = 'goamp-error-overlay'
  // Use individual style properties so jsdom (and inspectors) can see them.
  Object.assign(overlay.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    right: '0',
    bottom: '0',
    background: 'rgba(20, 0, 0, 0.95)',
    color: '#ff8080',
    fontFamily: 'monospace',
    fontSize: '11px',
    padding: '16px',
    overflow: 'auto',
    zIndex: '999999',
    whiteSpace: 'pre-wrap',
    userSelect: 'text',
  })

  const titleEl = document.createElement('div')
  titleEl.textContent = title
  titleEl.style.cssText = 'color: #ff4040; font-weight: bold; margin-bottom: 8px; font-size: 13px'

  const body = document.createElement('div')
  body.textContent = message

  const dismiss = document.createElement('button')
  dismiss.textContent = 'dismiss'
  dismiss.style.cssText = 'margin-top: 12px; padding: 4px 12px; background: #400; color: #fff; border: 1px solid #800; cursor: pointer'
  dismiss.onclick = () => overlay.remove()

  overlay.appendChild(titleEl)
  overlay.appendChild(body)
  overlay.appendChild(dismiss)
  document.body.appendChild(overlay)
}

let started = false

/** From now on an error is no reason to cover a player that works. */
export function appStarted(): void {
  started = true
}

/**
 * The browser's note that a window changed its size while being measured. It
 * measures again in the next frame, nothing is broken.
 */
export function isHarmless(message: string): boolean {
  return /^ResizeObserver loop/i.test(message)
}

function report(title: string, error: unknown): void {
  if (started) showStatus(t('Something went wrong. The details are in the error log: Settings → Interface'))
  else showErrorOverlay(title, error)
}

/**
 * Global handlers for errors nothing caught. Before the player is on screen
 * they are shown in full, as there is nothing else to see; later they go to
 * the log, with a line on the screen.
 */
export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => {
    if (isHarmless(e.message)) return
    logEvent('error', 'uncaught', { error: e.error ?? e.message })
    report('Uncaught error', e.error ?? e.message)
  })
  window.addEventListener('unhandledrejection', (e) => {
    // The visualizer says so itself.
    if (/fullscreen error|Permissions check failed/i.test(String(e.reason?.message ?? ''))) return
    logEvent('error', 'unhandled_rejection', { error: e.reason })
    report('Unhandled promise rejection', e.reason)
  })
  // GoampCore dispatches this when a source/feature init throws but core
  // continues running (isolation): the rest of the player works.
  window.addEventListener('goamp:module-error', (e) => {
    const detail = (e as CustomEvent<{ module: string; error: unknown }>).detail
    logEvent('error', 'module_init', { error: detail.error, context: { module: detail.module } })
    showStatus(t('Something went wrong. The details are in the error log: Settings → Interface'))
  })
}
