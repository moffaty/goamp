/**
 * Turning failures into something a listener can act on.
 *
 * The backend reports errors as the text of the Rust error ("error sending
 * request for url …", "operation timed out", "HTTP 503"). A listener needs to
 * know what happened in plain words and whether trying again may help; the
 * original text goes to the log, where it helps whoever fixes the bug.
 */
import { t } from '../i18n'
import { trackError } from './analytics'

/** The error's own text, without a leading "Error:". */
export function rawMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : e == null ? '' : String(e)
  return msg.replace(/^(Error:\s*)+/i, '').trim()
}

/** What went wrong, in the interface language. Unknown errors keep their own text. */
export function errorReason(e: unknown): string {
  const raw = rawMessage(e)
  const s = raw.toLowerCase()
  if (!s) return t('Something went wrong')
  if (s.includes('no golden for command')) return t('Not available in the browser demo')
  if (/timed? ?out|timeout/.test(s)) return t('The server took too long to answer')
  if (/\b429\b|too many requests/.test(s)) return t('Too many requests. Try again in a minute')
  if (/(status|http)[^0-9]{0,12}5\d\d\b|\b5\d\d (internal|bad gateway|service unavailable|gateway)/.test(s)) {
    return t('The server is not working right now')
  }
  if (
    /failed to fetch|networkerror|load failed|error sending request|connection (refused|reset|closed)|connect error|tcp connect|dns|could not resolve|failed to lookup|network is unreachable|no route to host/.test(s)
  ) {
    return t('No connection to the server. Check the internet and try again')
  }
  if (/error decoding response body|expected value at|invalid type:|missing field/.test(s)) {
    return t('The server sent an answer GOAMP does not understand')
  }
  return raw
}

/** Writes a failure to the event log (local file, and the server if set); the listener sees none of it. */
export function logError(e: unknown, context: string): void {
  console.warn(`[goamp] ${context}:`, e)
  try {
    trackError(e, { action: context })
  } catch {
    /* reporting must never break the caller */
  }
}
