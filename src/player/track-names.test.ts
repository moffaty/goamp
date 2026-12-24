import { describe, it, expect } from 'vitest'
import { trackNames } from './track-names'

describe('trackNames', () => {
  it('names the artist once', () => {
    expect(trackNames('twenty one pilots', 'twenty one pilots - Ride')).toEqual({ artist: 'twenty one pilots', title: 'Ride' })
    expect(trackNames('Fueled By Ramen and twenty one pilots', 'twenty one pilots - Heathens')).toEqual({ artist: 'twenty one pilots', title: 'Heathens' })
    expect(trackNames('LuisFonsiVEVO', 'Luis Fonsi - Despacito')).toEqual({ artist: 'Luis Fonsi', title: 'Despacito' })
    expect(trackNames('Кино', 'КИНО – Группа крови')).toEqual({ artist: 'КИНО', title: 'Группа крови' })
  })

  it('does not guess when the channel is somebody else', () => {
    expect(trackNames('ChilledCheese', 'potsu - letting go')).toEqual({ artist: 'ChilledCheese', title: 'potsu - letting go' })
    expect(trackNames('Zayn', 'Dusk Till Dawn')).toEqual({ artist: 'Zayn', title: 'Dusk Till Dawn' })
    expect(trackNames('Band', '*** - live')).toEqual({ artist: 'Band', title: '*** - live' })
  })
})
