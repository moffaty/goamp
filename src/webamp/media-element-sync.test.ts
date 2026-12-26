import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { syncExternalPauses, type Status } from './media-element-sync'

class FakeMedia extends EventTarget {
  paused = true
  ended = false
  src = 'a.mp3'
}

function setup(initial: Status) {
  let status: Status = initial
  const dispatch = vi.fn((a: { type: 'PLAY' | 'PAUSE' }) => {
    status = a.type === 'PLAY' ? 'PLAYING' : 'PAUSED'
  })
  const proto = {
    play(this: FakeMedia) {
      this.paused = false
      this.dispatchEvent(new Event('play'))
    },
  }
  const stop = syncExternalPauses({
    getStatus: () => status,
    dispatch,
    proto: proto as unknown as { play: (this: HTMLMediaElement) => void },
    settleMs: 100,
  })
  const el = new FakeMedia()
  const play = () => (proto.play as (this: FakeMedia) => void).call(el)
  const setStatus = (s: Status) => (status = s)
  return { el, play, dispatch, stop, setStatus }
}

function externalPause(el: FakeMedia) {
  el.paused = true
  el.dispatchEvent(new Event('pause'))
}

describe('syncExternalPauses', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('pauses the player when the element is paused from outside (a call)', () => {
    const { el, play, dispatch } = setup('PLAYING')
    play()
    externalPause(el)
    vi.advanceTimersByTime(100)
    expect(dispatch).toHaveBeenCalledWith({ type: 'PAUSE' })
  })

  it('resumes the player when the element is resumed from outside (the call ended)', () => {
    const { el, play, dispatch } = setup('PLAYING')
    play()
    externalPause(el)
    vi.advanceTimersByTime(100)
    el.paused = false
    el.dispatchEvent(new Event('play'))
    vi.advanceTimersByTime(100)
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'PLAY' })
  })

  it("leaves Webamp's own pause alone", () => {
    const { el, play, dispatch, setStatus } = setup('PLAYING')
    play()
    setStatus('PAUSED')
    externalPause(el)
    vi.advanceTimersByTime(100)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('ignores the pause of a track change or the end of a track', () => {
    const { el, play, dispatch } = setup('PLAYING')
    play()
    externalPause(el)
    el.src = 'b.mp3'
    vi.advanceTimersByTime(100)
    el.ended = true
    externalPause(el)
    vi.advanceTimersByTime(100)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('restores play() when stopped', () => {
    const { el, play, dispatch, stop } = setup('PLAYING')
    stop()
    play()
    externalPause(el)
    vi.advanceTimersByTime(100)
    expect(dispatch).not.toHaveBeenCalled()
  })
})
