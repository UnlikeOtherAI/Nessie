import { describe, expect, it } from 'vitest'
import { updateRegisteredEndpoints } from '../src/facades/web-push/hooks'

describe('updateRegisteredEndpoints', () => {
  const config = {
    enabled: true,
    publicKey: 'key',
    registeredEndpoints: ['first', 'second'],
  }

  it('keeps an absent cache absent', () => {
    expect(updateRegisteredEndpoints(undefined, 'third', true)).toBeUndefined()
  })

  it('adds once without changing the cached value', () => {
    expect(updateRegisteredEndpoints(config, 'first', true)).toEqual(config)
    expect(updateRegisteredEndpoints(config, 'third', true)).toEqual({
      ...config,
      registeredEndpoints: ['first', 'second', 'third'],
    })
    expect(config.registeredEndpoints).toEqual(['first', 'second'])
  })

  it('removes matching endpoints and preserves the rest', () => {
    expect(updateRegisteredEndpoints(config, 'first', false)).toEqual({
      ...config,
      registeredEndpoints: ['second'],
    })
    expect(updateRegisteredEndpoints(config, 'missing', false)).toEqual(config)
  })
})
