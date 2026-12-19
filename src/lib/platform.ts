/**
 * Mobile mode: the phone layout, touch input and the desktop-only features
 * hidden (openspec android-app). On by default inside the Android app, and in
 * a browser with a touch screen narrower than the player stack, so the e2e
 * build can exercise it in a phone viewport. `goamp_mobile` = "1" or "0" in
 * localStorage forces it either way, for debugging.
 */

/** Below this width (CSS px) a touch screen gets the phone layout. */
const PHONE_MAX_WIDTH = 600

interface Env {
  userAgent: string
  width: number
  coarsePointer: boolean
  override: string | null
}

export function detectMobile(env: Env): boolean {
  if (env.override === '1') return true
  if (env.override === '0') return false
  if (/\bAndroid\b/i.test(env.userAgent)) return true
  return env.coarsePointer && env.width < PHONE_MAX_WIDTH
}

function currentEnv(): Env {
  let override: string | null = null
  try {
    override = localStorage.getItem('goamp_mobile')
  } catch {
    /* storage blocked: no override */
  }
  return {
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    coarsePointer:
      typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)')?.matches,
    override,
  }
}

let cached: boolean | null = null

/** Whether GOAMP runs in mobile mode. Decided once per page load. */
export function isMobile(): boolean {
  if (cached === null) cached = detectMobile(currentEnv())
  return cached
}

/** Tests only: force mobile mode on or off, or `null` to detect again. */
export function setMobileForTests(value: boolean | null): void {
  cached = value
}
