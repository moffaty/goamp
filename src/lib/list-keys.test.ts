import { describe, it, expect, vi } from 'vitest'
import { listKeys } from './list-keys'

describe('listKeys', () => {
  it('has one Tab stop, moves with the arrows past hidden rows and presses with Enter', () => {
    const list = document.createElement('div')
    list.innerHTML = '<div class="r">1</div><div class="r" style="display:none">2</div><div class="r">3<button>x</button></div>'
    document.body.append(list)
    const rows = [...list.querySelectorAll<HTMLElement>('.r')]
    const click = vi.fn()
    rows[2]!.addEventListener('click', click)
    const volume = vi.fn()
    document.addEventListener('keydown', volume)
    listKeys(list, '.r')
    listKeys(list, '.r')
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1])
    const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    rows[0]!.focus()
    press(rows[0]!, 'ArrowDown')
    expect(document.activeElement).toBe(rows[2])
    press(rows[2]!, 'Enter')
    expect(click).toHaveBeenCalledTimes(1)
    expect(volume).not.toHaveBeenCalled()
    press(rows[2]!.querySelector('button')!, 'Enter')
    expect(click).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', volume)
    list.remove()
  })
})
