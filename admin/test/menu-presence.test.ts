import assert from 'node:assert/strict'
import test from 'node:test'
import { menuPresence } from '../src/components/shared/interface/menu-artwork'

// A native list shows the dot the page's own row shows: read from the mark, never asked twice.
const row = (mark: Record<string, string> | null): HTMLElement => ({
  querySelector: (selector: string) => selector !== '.sidebar-menu-lead' ? null : {
    querySelector: (inner: string) => {
      if (!mark) return null
      const key = inner === '[data-local-model-state]' ? 'localModelState'
        : inner === '[data-computer-presence]' ? 'computerPresence'
          : inner === '[data-presence]' ? 'presence' : ''
      return key && mark[key] !== undefined ? { dataset: mark } : null
    },
  },
}) as unknown as HTMLElement

test('a local agent\'s row says whether its computer answers', () => {
  assert.equal(menuPresence(row({ localModelState: 'online', computerPresence: 'offline', presence: 'online' })), 'online')
  assert.equal(menuPresence(row({ localModelState: 'offline' })), 'unavailable',
    'a computer that does not answer a local model is unavailable, not a person who went offline')
  assert.equal(menuPresence(row({ localModelState: 'unknown', presence: 'unknown' })), 'unknown')
})

test('a dev computer row carries computer-specific presence and loses only to a local model mark', () => {
  assert.equal(menuPresence(row({ computerPresence: 'online', presence: 'offline' })), 'online')
  assert.equal(menuPresence(row({ computerPresence: 'offline' })), 'computer-offline')
  assert.equal(menuPresence(row({ computerPresence: 'unknown' })), 'computer-unknown')
  assert.equal(menuPresence(row({ computerPresence: 'draining' })), 'computer-unknown')
})

test('a person\'s row carries their presence, and a row with no mark carries none', () => {
  for (const state of ['online', 'away', 'offline'] as const) {
    assert.equal(menuPresence(row({ presence: state })), state)
  }
  assert.equal(menuPresence(row({ presence: 'busy' })), undefined, 'an unknown word is not published')
  assert.equal(menuPresence(row(null)), undefined)
  assert.equal(menuPresence({ querySelector: () => null } as unknown as HTMLElement), undefined)
})
