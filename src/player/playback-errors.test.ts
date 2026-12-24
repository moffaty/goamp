import { describe, it, expect } from 'vitest'
import { playbackError } from './playback-errors'
import { isLiveStream } from './live'

describe('playbackError', () => {
  it('names the track and the likely reason', () => {
    expect(playbackError(4, 'http://asset.localhost/C%3A%5Ca.mp3', 'A - B')).toMatch(/A - B: the file is missing/)
    expect(playbackError(2, 'http://goampaudio.localhost/abc', 'A - B')).toMatch(/Check the internet/)
    expect(playbackError(3, 'asset://localhost/a.mp3', 'A - B')).toMatch(/damaged$/)
  })

  it('says nothing for an aborted load or the hint', () => {
    expect(playbackError(1, 'http://x/', 'A')).toBeNull()
    expect(playbackError(4, 'data:audio/wav;base64,x', 'A')).toBeNull()
    expect(playbackError(undefined, 'http://x/', 'A')).toBeNull()
  })
})

describe('isLiveStream', () => {
  it('tells radio from files, also files opened from memory', () => {
    expect(isLiveStream('blob:http://tauri.localhost/1', 0)).toBe(true)
    expect(isLiveStream('http://127.0.0.1:5000/stream', undefined)).toBe(true)
    expect(isLiveStream('blob:http://tauri.localhost/1', 200)).toBe(false)
    expect(isLiveStream('http://asset.localhost/a.mp3', 0)).toBe(false)
  })
})
