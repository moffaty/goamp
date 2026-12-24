import { describe, it, expect, beforeEach, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))

import { allNumbered, chapterTags, initChapters, shouldSplit, MIN_SPLIT_SECONDS, setChaptersEnabled, wholeVideoOfEntry } from './chapters'

describe('chapterTags', () => {
  it('splits "Artist - Song" and drops track numbers', () => {
    expect(chapterTags('01 Daft Punk - Robot Rock', 'Channel')).toEqual({ artist: 'Daft Punk', title: 'Robot Rock' })
    expect(chapterTags('3. Massive Attack – Angel', 'Channel')).toEqual({ artist: 'Massive Attack', title: 'Angel' })
  })

  it('keeps the video artist when the chapter is just a song', () => {
    expect(chapterTags('01 Robot Rock / Oh Yeah', 'Daft Punk')).toEqual({ artist: 'Daft Punk', title: 'Robot Rock / Oh Yeah' })
  })

  it('does not eat a title that is only a number', () => {
    expect(chapterTags('1979', 'Smashing Pumpkins').title).toBe('1979')
  })

  it('keeps a number that is part of the title when the chapters are not numbered', () => {
    const chapters = [{ start: 0, end: 1, title: '12 Days' }, { start: 1, end: 2, title: 'Snow' }]
    expect(allNumbered(chapters)).toBe(false)
    expect(chapterTags('12 Days', 'X', allNumbered(chapters)).title).toBe('12 Days')
  })
})

describe('shouldSplit', () => {
  const two = [{ start: 0, end: 300, title: 'a' }, { start: 300, end: 600, title: 'b' }]
  it('splits only long videos with two or more chapters', () => {
    expect(shouldSplit(MIN_SPLIT_SECONDS, two)).toBe(true)
    expect(shouldSplit(MIN_SPLIT_SECONDS - 1, two)).toBe(false)
    expect(shouldSplit(3600, two.slice(0, 1))).toBe(false)
  })
})

describe('initChapters', () => {
  beforeEach(() => {
    invoke.mockReset()
    localStorage.clear()
  })

  function fakeWebamp() {
    const state: any = {
      playlist: { currentTrack: null, trackOrder: [1] },
      tracks: { 1: { id: 1, url: 'goampaudio://localhost/84JTYVNoBKw', duration: 5040, artist: 'Daft Punk', title: 'Alive 2007' } },
      media: { status: 'PLAYING', timeElapsed: 0, repeat: false },
    }
    const subs: (() => void)[] = []
    const store = {
      getState: () => state,
      subscribe: (cb: () => void) => (subs.push(cb), () => {}),
      dispatch: vi.fn((a: any) => {
        if (a.type === 'ADD_TRACK_FROM_URL') {
          state.tracks[a.id] = { id: a.id, url: a.url, duration: a.duration }
          state.playlist.trackOrder.splice(a.atIndex, 0, a.id)
        }
        if (a.type === 'SET_MEDIA_DURATION') state.tracks[a.id].duration = a.duration
        if (a.type === 'SET_MEDIA_TAGS') Object.assign(state.tracks[a.id], { artist: a.artist, title: a.title })
      }),
    }
    // The file as the <audio> element sees it.
    const file = { at: 0, seekToTime: vi.fn((s: number) => { file.at = s }) }
    const media = { timeElapsed: () => file.at, duration: () => 5040, seekToTime: file.seekToTime }
    const webamp = { store, media, nextTrack: vi.fn() }
    const tick = () => subs.forEach((s) => s())
    return { state, store, webamp, media, file, tick }
  }

  const CHAPTERS = [
    { start: 0, end: 387, title: '01 Robot Rock / Oh Yeah' },
    { start: 387, end: 717, title: '02 Touch It / Technologic' },
  ]

  it('splits a long video into one entry per chapter and moves on at a chapter end', async () => {
    invoke.mockResolvedValue(CHAPTERS)
    const w = fakeWebamp()
    initChapters(w.webamp as any)
    w.state.playlist.currentTrack = 1
    w.tick()
    await Promise.resolve()
    await Promise.resolve()

    expect(invoke).toHaveBeenCalledWith('get_chapters', { videoId: '84JTYVNoBKw' })
    expect(w.state.playlist.trackOrder).toHaveLength(2)
    const second = w.state.playlist.trackOrder[1]
    expect(w.state.tracks[1].title).toBe('Robot Rock / Oh Yeah')
    expect(w.state.tracks[second]).toMatchObject({ title: 'Touch It / Technologic', artist: 'Daft Punk', duration: 330 })
    expect(w.state.tracks[1].duration).toBe(387)
    expect(wholeVideoOfEntry(1)).toMatchObject({ title: 'Alive 2007', duration: 5040 })

    w.file.at = 10
    w.tick()
    w.file.at = 386.9
    w.tick()
    expect(w.webamp.nextTrack).toHaveBeenCalledTimes(1)

    // The second entry starts from the top of the file and jumps to 387,
    // ignoring the previous entry's position until the file starts over.
    w.state.playlist.currentTrack = second
    w.tick()
    w.tick()
    expect(w.file.seekToTime).not.toHaveBeenCalled()
    expect(w.media.timeElapsed()).toBe(0)
    w.file.at = 0
    w.tick()
    expect(w.file.seekToTime).toHaveBeenCalledWith(387)

    // From here on it looks like a file of its own.
    w.file.at = 400
    w.tick()
    expect(w.media.timeElapsed()).toBe(13)
    expect(w.media.duration()).toBe(330)
    w.media.seekToTime(100)
    expect(w.file.at).toBe(487)
    w.media.seekToTime(9999)
    expect(w.file.at).toBe(717)
  })

  it('plays the song again, not the start of the video, after Stop', async () => {
    invoke.mockResolvedValue(CHAPTERS)
    vi.useFakeTimers()
    try {
      const w = fakeWebamp()
      initChapters(w.webamp as any)
      w.state.playlist.currentTrack = 1
      w.tick()
      await Promise.resolve()
      await Promise.resolve()
      w.state.playlist.currentTrack = w.state.playlist.trackOrder[1]
      w.tick()
      w.tick()
      expect(w.file.at).toBe(387)
      vi.advanceTimersByTime(5000)
      w.file.at = 0 // Stop, then Play
      w.tick()
      expect(w.file.at).toBe(387)
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the video whole when splitting is off', async () => {
    setChaptersEnabled(false)
    const w = fakeWebamp()
    initChapters(w.webamp as any)
    w.state.playlist.currentTrack = 1
    w.tick()
    await Promise.resolve()
    expect(invoke).not.toHaveBeenCalled()
  })
})
