import { describe, expect, it } from 'vitest'
import { parseAddress } from './remote'

describe('parseAddress', () => {
  it('takes an address with or without a port', () => {
    expect(parseAddress(' 192.168.1.5 ')).toEqual({ host: '192.168.1.5', port: 47474 })
    expect(parseAddress('10.0.0.2:5000')).toEqual({ host: '10.0.0.2', port: 5000 })
  })
  it('refuses anything else', () => {
    for (const bad of ['', '192.168.1', '192.168.1.999', 'http://192.168.1.5', '192.168.1.5:99999', 'pc.local']) {
      expect(parseAddress(bad), bad).toBeNull()
    }
  })
})
