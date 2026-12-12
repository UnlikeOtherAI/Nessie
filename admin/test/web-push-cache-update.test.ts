import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { updateRegisteredEndpoints } from '../src/facades/web-push/cache.js'

describe('updateRegisteredEndpoints', () => {
  const config = {
    enabled: true,
    publicKey: 'key',
    registeredEndpoints: ['first', 'second'],
  }

  it('keeps an absent cache absent', () => {
    assert.equal(updateRegisteredEndpoints(undefined, 'third', true), undefined)
  })

  it('adds once without changing the cached value', () => {
    assert.deepEqual(updateRegisteredEndpoints(config, 'first', true), config)
    assert.deepEqual(updateRegisteredEndpoints(config, 'third', true), {
      ...config,
      registeredEndpoints: ['first', 'second', 'third'],
    })
    assert.deepEqual(config.registeredEndpoints, ['first', 'second'])
  })

  it('removes matching endpoints and preserves the rest', () => {
    assert.deepEqual(updateRegisteredEndpoints(config, 'first', false), {
      ...config,
      registeredEndpoints: ['second'],
    })
    assert.deepEqual(updateRegisteredEndpoints(config, 'missing', false), config)
  })
})
