import { describe, it, expect, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string, protocol = 'asset') => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
}))

import { isAndroid, localAudioSrc } from './audio-src'

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36'
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64)'

describe('localAudioSrc', () => {
  it('uses the asset protocol on a desktop', () => {
    expect(localAudioSrc('/home/u/a.mp3', LINUX)).toBe('http://asset.localhost/%2Fhome%2Fu%2Fa.mp3')
  })

  it('uses the goampaudio scheme inside the Android app', () => {
    expect(localAudioSrc('/data/user/0/com.goamp.app/cache/audio_cache/x.webm', ANDROID)).toBe(
      'http://goampaudio.localhost/%2Fdata%2Fuser%2F0%2Fcom.goamp.app%2Fcache%2Faudio_cache%2Fx.webm',
    )
  })

  it('tells the Android WebView from a desktop browser', () => {
    expect(isAndroid(ANDROID)).toBe(true)
    expect(isAndroid(LINUX)).toBe(false)
  })
})
