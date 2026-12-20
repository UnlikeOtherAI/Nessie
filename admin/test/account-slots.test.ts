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
  readStoredAccountSlot,
  storeAccountSlot,
  storeToken,
} from '../src/lib/storage.js'
import { endOtherSignInsOf } from '../src/providers/useAccountSessions.js'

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

test('storeToken and clearStoredToken persist account-slot before touching the token key', () => {
  const values = new Map<string, string>()
  const events: { op: 'set' | 'remove'; key: string; slotAtSignal?: string | null; matchedAtSignal?: boolean }[] = []
  const storage = {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size },
    removeItem: (key: string) => {
      values.delete(key)
      if (key === 'nessie.admin.token') {
        const current = readStoredAccountSlot()
        events.push({ op: 'remove', key, slotAtSignal: current.slot, matchedAtSignal: current.matched })
      } else {
        events.push({ op: 'remove', key })
      }
    },
    setItem: (key: string, value: string) => {
      values.set(key, value)
      if (key === 'nessie.admin.token') {
        const current = readStoredAccountSlot()
        events.push({ op: 'set', key, slotAtSignal: current.slot, matchedAtSignal: current.matched })
      } else {
        events.push({ op: 'set', key })
      }
    },
  } satisfies Storage
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    storeToken('token-1', 'renewable', '0123456789abcdef')
    const setTokenIdx = events.findIndex((e) => e.op === 'set' && e.key === 'nessie.admin.token')
    const setSlotIdx = events.findIndex((e) => e.op === 'set' && e.key === 'nessie.admin.account-slot')
    assert.ok(setSlotIdx >= 0 && setTokenIdx > setSlotIdx, 'account-slot must be written before token')
    assert.equal(events[setTokenIdx]?.slotAtSignal, '0123456789abcdef')
    assert.equal(events[setTokenIdx]?.matchedAtSignal, true)

    events.length = 0
    clearStoredToken('0123456789abcdef')
    const removeTokenIdx = events.findIndex((e) => e.op === 'remove' && e.key === 'nessie.admin.token')
    const clearSlotIdx = events.findIndex((e) => e.op === 'set' && e.key === 'nessie.admin.account-slot')
    assert.ok(clearSlotIdx >= 0 && removeTokenIdx > clearSlotIdx, 'account-slot must be bound to null before removing token')
    assert.equal(events[removeTokenIdx]?.slotAtSignal, '0123456789abcdef')
    assert.equal(events[removeTokenIdx]?.matchedAtSignal, true)

    // Explicit null slot bound to current token reports matched: true, while
    // a mismatched token reports matched: false.
    storeToken('token-2', 'renewable', null)
    assert.deepEqual(readStoredAccountSlot(), { matched: true, slot: null })
    values.set('nessie.admin.token', 'token-3')
    assert.deepEqual(readStoredAccountSlot(), { matched: false, slot: null })
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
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

test('signing out ends the same person\'s other sign-ins on the device, and nobody else\'s', async () => {
  const values = new Map<string, string>()
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    const revoked: unknown[] = []
    const authApi = { logout: async (token: string | null, choice: unknown) => {
      revoked.push([token, choice])
      if ((choice as { accountSlot: string }).accountSlot === 'cccccccccccccccc') throw new Error('offline')
    } }
    const signIn = (slot: string | null, id: string) => ({ slot, user: { id } }) as never
    await endOtherSignInsOf(authApi, { slot: 'aaaaaaaaaaaaaaaa', userId: 'ada' }, [
      signIn('aaaaaaaaaaaaaaaa', 'ada'),
      signIn('bbbbbbbbbbbbbbbb', 'ada'),
      signIn('cccccccccccccccc', 'ada'),
      signIn(null, 'ada'),
      signIn('dddddddddddddddd', 'grace'),
    ])
    // Only named slots are sent to be revoked, by their own cookie; a lost one does not stop the rest.
    assert.deepEqual(revoked, [
      [null, { accountSlot: 'bbbbbbbbbbbbbbbb' }],
      [null, { accountSlot: 'cccccccccccccccc' }],
    ])
    // Each is hidden here first, so a revocation that never landed is asked for again.
    assert.equal(isSignedOutSlot('bbbbbbbbbbbbbbbb'), true)
    assert.equal(isSignedOutSlot('cccccccccccccccc'), true)
    assert.equal(isSignedOutSlot(null), true)
    assert.equal(isSignedOutSlot('aaaaaaaaaaaaaaaa'), false, 'the sign-in being ended is the caller\'s to mark')
    assert.equal(isSignedOutSlot('dddddddddddddddd'), false)

    revoked.length = 0
    await endOtherSignInsOf(authApi, { slot: 'aaaaaaaaaaaaaaaa', userId: null }, [signIn('bbbbbbbbbbbbbbbb', 'ada')])
    assert.deepEqual(revoked, [], 'an unknown person ends nobody')
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
