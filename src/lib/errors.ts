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
  if (s.includes('not a skin file')) return t('This file is not a Winamp skin')
  if (s.includes('no golden for command')) return t('Not available in the browser demo')
  if (/failed to run yt-dlp/.test(s)) {
    return t('GOAMP cannot start yt-dlp, which gets music from YouTube. An antivirus may have blocked it; reinstalling GOAMP brings it back')
  }
  // yt-dlp's reasons, before the general ones: its text often holds both.
  if (/not a bot|confirm your age|age-restricted|login required|sign in to/.test(s)) {
    return t('YouTube asks to sign in. Add cookies.txt in Settings → YouTube')
  }
  if (/in your country|geo.?restrict/.test(s)) return t('This is not available in your country')
  if (/video unavailable|private video|has been removed|no longer available|members-only/.test(s)) {
    return t('This video is not available: it is private or was removed')
  }
  if (/known to use drm|drm protect/.test(s)) return t('This site protects its music, so GOAMP cannot play it. Playlist links from Spotify, Yandex Music and VK do work')
  if (/the network is off/.test(s)) return t('GOAMP is not connected to the network yet. Try again in a minute')
  if (/p2p network is turned off/.test(s)) return t('Searching the network is off. Turn it on in Settings → Data')
  if (/is being downloaded already/.test(s)) return t('This track is being downloaded already. Try again in a moment')
  if (/this file was not found yet|did not come from the network/.test(s)) return t('This file is not known any more. Search again')
  if (/the settings were not saved/.test(s)) return t('Could not save the settings')
  if (/an artist and a title are needed/.test(s)) return t('Enter the artist and the title')
  if (/nobody in the network gives/.test(s)) return t('Nobody in the network can give this track now. Try again later')
  if (/file from the network is not music/.test(s)) return t('The file from the network was not the promised music. GOAMP deleted it')
  if (/file from the network could not be checked/.test(s)) return t('GOAMP could not check the file from the network and deleted it')
  if (/unsupported radio stream/.test(s)) return t('This station uses a stream GOAMP cannot play')
  if (/the stream ended/.test(s)) return t('The station stopped sending sound')
  if (/unsupported url|is not a valid url/.test(s)) return t('GOAMP cannot open this link')
  if (/playlist was not found|playlist-is-deleted|playlist-not-found|yandex music: (not-found|validate)/.test(s)) {
    return t('The playlist was not found. It may be private or deleted')
  }
  if (/changed its page|page is cut off|no tracks in the answer/.test(s)) {
    return t('The server sent an answer GOAMP does not understand')
  }
  if (/vk window was closed/.test(s)) return t('The VK window was closed before the list was read')
  if (/vk window is already open/.test(s)) return t('Another playlist is still being imported. Open this link when it is done')
  if (/vk playlists open only on a computer/.test(s)) return t('VK playlists can be imported only on a computer')
  if (/no tracks found/.test(s)) return t('No tracks found by this link')
  if (/no space left|disk full|not enough space/.test(s)) return t('Not enough space on the disk')
  if (/permission denied|access is denied|os error (5|13)\b/.test(s)) return t('No access to this file or folder')
  if (/no such file|cannot find the (file|path)|not a directory|os error [23]\b/.test(s)) return t('The file or folder is not there any more')
  if (/timed? ?out|timeout/.test(s)) return t('The server took too long to answer')
  if (/\b429\b|too many requests/.test(s)) return t('Too many requests. Try again in a minute')
  if (/(status|http)[^0-9]{0,12}5\d\d\b|\b5\d\d (internal|bad gateway|service unavailable|gateway)/.test(s)) {
    return t('The server is not working right now')
  }
  if (
    /failed to fetch|networkerror|load failed|error sending request|connection (refused|reset|closed)|connect error|tcp connect|dns|could not resolve|failed to lookup|network is unreachable|failed to resolve|getaddrinfo|name resolution|name or service not known|unable to connect|no route to host/.test(s)
  ) {
    return t('No connection to the server. Check the internet and try again')
  }
  if (/error decoding response body|expected value at|invalid type:|missing field/.test(s)) {
    return t('The server sent an answer GOAMP does not understand')
  }
  // The rest of yt-dlp's output is meant for developers; the log has it.
  if (/yt-dlp|download failed/.test(s)) return t('Could not get this from the site. Try again later')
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
