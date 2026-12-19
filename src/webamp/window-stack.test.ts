import { describe, it, expect, vi } from 'vitest'
import { WindowStack, bindBackGesture } from './window-stack'

describe('WindowStack', () => {
  it('back closes the newest window first, then the one below', () => {
    const stack = new WindowStack()
    const closeSearch = vi.fn()
    const closeRadio = vi.fn()
    stack.push({ id: 'radio', close: closeRadio })
    stack.push({ id: 'search', close: closeSearch })

    expect(stack.back()).toBe(true)
    expect(closeSearch).toHaveBeenCalledOnce()
    expect(closeRadio).not.toHaveBeenCalled()
    expect(stack.top()?.id).toBe('radio')

    expect(stack.back()).toBe(true)
    expect(closeRadio).toHaveBeenCalledOnce()
    expect(stack.size).toBe(0)
  })

  it('back with no window open is left to Android', () => {
    expect(new WindowStack().back()).toBe(false)
  })

  it('showing an open window again moves it to the top', () => {
    const stack = new WindowStack()
    stack.push({ id: 'a', close: () => {} })
    stack.push({ id: 'b', close: () => {} })
    stack.push({ id: 'a', close: () => {} })
    expect(stack.size).toBe(2)
    expect(stack.top()?.id).toBe('a')
  })

  it('a window closed by its own button leaves the stack', () => {
    const onChange = vi.fn()
    const stack = new WindowStack(onChange)
    stack.push({ id: 'search', close: () => {} })
    stack.remove('search')
    expect(stack.size).toBe(0)
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('a window whose close hides it (and so removes it again) closes once', () => {
    const stack = new WindowStack()
    const close = vi.fn(() => stack.remove('search'))
    stack.push({ id: 'search', close })
    stack.back()
    expect(close).toHaveBeenCalledOnce()
    expect(stack.size).toBe(0)
  })
})

describe('bindBackGesture', () => {
  it('takes back presses only while a window is open', async () => {
    const stack = new WindowStack()
    const unlisten = vi.fn()
    let handler: (() => void) | null = null
    const listen = vi.fn(async (h: () => void) => {
      handler = h
      return unlisten
    })
    const update = bindBackGesture(stack, listen)
    const close = vi.fn(() => stack.remove('search'))

    stack.push({ id: 'search', close })
    update(stack.size)
    await Promise.resolve()
    await Promise.resolve()
    expect(listen).toHaveBeenCalledOnce()

    handler!()
    expect(close).toHaveBeenCalledOnce()
    update(stack.size)
    expect(unlisten).toHaveBeenCalledOnce()
  })

  it('lets go at once if the last window closed while it was subscribing', async () => {
    const stack = new WindowStack()
    const unlisten = vi.fn()
    const update = bindBackGesture(stack, async () => unlisten)
    stack.push({ id: 'x', close: () => {} })
    update(1)
    stack.remove('x')
    update(0)
    await new Promise((r) => setTimeout(r, 0))
    expect(unlisten).toHaveBeenCalledOnce()
  })

  it('outside the Android app a failing listener changes nothing', async () => {
    const stack = new WindowStack()
    const update = bindBackGesture(stack, () => Promise.reject(new Error('no tauri')))
    stack.push({ id: 'x', close: () => {} })
    expect(() => update(1)).not.toThrow()
    await new Promise((r) => setTimeout(r, 0))
  })
})
