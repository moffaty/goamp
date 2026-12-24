import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { idleLevels, initVisualizerIdle, watchVisualizer } from './visualizer-idle'

describe('the visualizer without music', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'requestAnimationFrame', 'performance', 'Date'] }) })
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })

  it('draws while nothing plays, stops for the music and goes on after it', () => {
    let status = 'STOPPED'
    let changed = () => {}
    initVisualizerIdle({
      getStatus: () => status, isMilkdropOpen: () => true, subscribe: (cb: () => void) => { changed = cb; return () => {} },
    } as any)
    const render = vi.fn()
    const canvas = document.body.appendChild(document.createElement('canvas'))
    watchVisualizer({ createVisualizer: () => ({ render }) }).createVisualizer(null, canvas, {})

    vi.advanceTimersByTime(500)
    expect(render.mock.calls.length).toBeGreaterThan(5)

    status = 'PLAYING'
    vi.advanceTimersByTime(50)
    render.mockClear()
    vi.advanceTimersByTime(500)
    expect(render).not.toHaveBeenCalled()

    status = 'PAUSED'
    changed()
    vi.advanceTimersByTime(500)
    expect(render).toHaveBeenCalled()

    canvas.remove()
    vi.advanceTimersByTime(50)
    render.mockClear()
    vi.advanceTimersByTime(500)
    expect(render).not.toHaveBeenCalled()
  })

  it('makes a wave that is not silence and stays in range', () => {
    const { timeByteArray } = idleLevels(250)
    expect(timeByteArray).toHaveLength(1024)
    expect(Math.max(...timeByteArray)).toBeGreaterThan(150)
    expect(Math.min(...timeByteArray)).toBeLessThan(106)
  })
})
