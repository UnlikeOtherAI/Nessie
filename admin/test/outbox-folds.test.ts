import assert from 'node:assert/strict'
import test from 'node:test'

import { closedOutboxFolds, OUTBOX_FOLDS_KEY } from '../src/components/features/comms/outbox/outbox-folds'
import { getStoredJson, setStoredJson } from '../src/lib/storage'

/** A store whose every call throws, as a private window or a blocked site does. */
const withStorage = (storage: Storage | null, run: () => void) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      if (!storage) throw new Error('SecurityError: storage is blocked')
      return storage
    },
  })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

const memoryStorage = (): Storage => {
  const values = new Map<string, string>()
  return {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size },
    removeItem: (key: string) => { values.delete(key) },
    setItem: (key: string, value: string) => { values.set(key, value) },
  } satisfies Storage
}

test('nothing stored means every part of the reasoning is open', () => {
  assert.deepEqual([...closedOutboxFolds(null)], [])
})

test('only the known parts a device folded read as folded', () => {
  assert.deepEqual([...closedOutboxFolds(['findings', 'evidence'])].sort(), ['evidence', 'findings'])
  assert.deepEqual([...closedOutboxFolds(['findings', 'everything', 3])], ['findings'])
})

test('a damaged value never hides the reasoning', () => {
  for (const stored of [false, 'findings', { findings: false }, 0]) {
    assert.deepEqual([...closedOutboxFolds(stored)], [], JSON.stringify(stored))
  }
})

test('a fold written on one message is read back for the next one', () => {
  withStorage(memoryStorage(), () => {
    setStoredJson(OUTBOX_FOLDS_KEY, ['findings'])
    assert.deepEqual([...closedOutboxFolds(getStoredJson(OUTBOX_FOLDS_KEY))], ['findings'])
  })
})

test('blocked storage opens every part and a fold press does not throw', () => {
  withStorage(null, () => {
    assert.doesNotThrow(() => setStoredJson(OUTBOX_FOLDS_KEY, ['reason']))
    assert.deepEqual([...closedOutboxFolds(getStoredJson(OUTBOX_FOLDS_KEY))], [])
  })
})
