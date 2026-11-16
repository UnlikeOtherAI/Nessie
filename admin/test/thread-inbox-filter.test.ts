import assert from 'node:assert/strict'
import test from 'node:test'

import {
  holdReadThreadCards,
  readThreadInboxUnreadOnly,
  THREADS_UNREAD_ONLY_STORAGE_KEY,
  writeThreadInboxUnreadOnly,
} from '../src/pages/thread-inbox-filter.js'

const createStorage = () => {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
}

test('persists the Threads unread-only choice in device-local storage', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const storage = createStorage()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: storage },
  })

  try {
    assert.equal(readThreadInboxUnreadOnly(), false)

    writeThreadInboxUnreadOnly(true)
    assert.equal(storage.getItem(THREADS_UNREAD_ONLY_STORAGE_KEY), 'true')
    assert.equal(readThreadInboxUnreadOnly(), true)

    writeThreadInboxUnreadOnly(false)
    assert.equal(readThreadInboxUnreadOnly(), false)
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a card read during an unread-only visit keeps its place until the person moves on', () => {
  const card = (rootMessageId: string, createdAt: string, unread = true) =>
    ({ latestReply: { createdAt }, rootMessageId, unread })
  const newest = card('newest', '2026-11-10T15:22:00.000Z')
  const middle = card('middle', '2026-11-10T12:00:00.000Z')
  const oldest = card('oldest', '2026-11-09T09:00:00.000Z')

  // Nothing held: the server's list as it is.
  assert.deepEqual(holdReadThreadCards([newest, oldest], []), [newest, oldest])
  // The server no longer lists the read card; it stays between its neighbours.
  const read = { ...middle, unread: false }
  assert.deepEqual(holdReadThreadCards([newest, oldest], [read]), [newest, read, oldest])
  // A new reply made it unread again: the server's row wins and is not doubled.
  assert.deepEqual(holdReadThreadCards([newest, middle, oldest], [read]), [newest, middle, oldest])
})
