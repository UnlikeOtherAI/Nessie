import assert from 'node:assert/strict'
import test from 'node:test'

import {
  forgetEndedSignedOutSlots,
  isSignedOutSlot,
  mintAccountSlot,
  rememberSignedOutSlot,
} from '../src/lib/account-slots.js'
import {
  clearStoredToken,
  loadStoredAccountSlot,
  storeAccountSlot,
  storeToken,
} from '../src/lib/storage.js'

// Which refresh-cookie slot this tab's sign-in lives in, and which sign-ins
// somebody signed out of on this device (lib/account-slots.ts).

const withMemoryStorage = (run: (values: Map<string, string>) => void): void => {
  const values = new Map<string, string>()
  const storage = {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size },
    removeItem: (key: string) => { values.delete(key) },
    setItem: (key: string, value: string) => { values.set(key, value) },
  } satisfies Storage
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    run(values)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

test('a minted slot is 16 lowercase hex characters, and never the same twice', () => {
  const slots = new Set(Array.from({ length: 50 }, () => mintAccountSlot()))
  assert.equal(slots.size, 50)
  for (const slot of slots) assert.match(slot, /^[0-9a-f]{16}$/)
})

test('the stored slot belongs to the token it was stored with, and survives a sign-out', () => {
  withMemoryStorage(() => {
    // Nothing stored, or a token from before slots: the original cookie.
    assert.equal(loadStoredAccountSlot(), null)
    storeToken('token-a')
    assert.equal(loadStoredAccountSlot(), null)

    storeToken('token-b')
    storeAccountSlot('token-b', '0123456789abcdef')
    assert.equal(loadStoredAccountSlot(), '0123456789abcdef')

    // Another tab stored a newer token without its slot: never read this
    // tab's slot against it.
    storeToken('token-c')
    assert.equal(loadStoredAccountSlot(), null)

    // A signed-out tab keeps its ended sign-in's slot, so a reload retries
    // that sign-in instead of waking the original cookie.
    storeAccountSlot('token-c', 'fedcba9876543210')
    clearStoredToken()
    storeAccountSlot(null, 'fedcba9876543210')
    assert.equal(loadStoredAccountSlot(), 'fedcba9876543210')
  })
})

test('a tampered slot marker reads as the original cookie', () => {
  withMemoryStorage((values) => {
    storeToken('token-a')
    for (const slot of ['../nessie_refresh', 'ABCDEF0123456789', 42, '']) {
      values.set('nessie.admin.account-slot', JSON.stringify({ slot, token: 'token-a' }))
      assert.equal(loadStoredAccountSlot(), null, JSON.stringify(slot))
    }
  })
})

test('a signed-out sign-in stays hidden until the server stops listing it', () => {
  withMemoryStorage(() => {
    rememberSignedOutSlot('0123456789abcdef')
    rememberSignedOutSlot(null)
    assert.equal(isSignedOutSlot('0123456789abcdef'), true)
    assert.equal(isSignedOutSlot(null), true)
    assert.equal(isSignedOutSlot('fedcba9876543210'), false)

    // The server still lists the original cookie but no longer the named slot.
    forgetEndedSignedOutSlots([null, 'fedcba9876543210'])
    assert.equal(isSignedOutSlot('0123456789abcdef'), false)
    assert.equal(isSignedOutSlot(null), true)
  })
})

test('the signed-out markers are bounded', () => {
  withMemoryStorage((values) => {
    for (let index = 0; index < 40; index += 1) {
      rememberSignedOutSlot(index.toString(16).padStart(16, '0'))
    }
    const stored = JSON.parse(values.get('nessie.admin.signed-out-slots') ?? '[]') as string[]
    assert.equal(stored.length, 16)
    assert.equal(isSignedOutSlot((39).toString(16).padStart(16, '0')), true)
    assert.equal(isSignedOutSlot((0).toString(16).padStart(16, '0')), false)
  })
})
