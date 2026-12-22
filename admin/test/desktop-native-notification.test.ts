import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildMessageNotificationPath,
  DESKTOP_NOTIFICATION_OPEN_EVENT,
  readDesktopNotificationOpenPath,
  setDesktopBadgeCount,
  showDesktopNativeNotification,
} from '../src/facades/notifications/desktop-native-notification.js'
import { attentionBadgeCounts, attentionDisplay } from '../src/bridges/AttentionDisplayManager.js'

const withDesktopWindow = async (run: (notifications: unknown[]) => void | Promise<void>): Promise<void> => {
  const originalWindow = globalThis.window
  const notifications: unknown[] = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI__: {},
      __nessieDesktopNotify: (notification: unknown) => notifications.push(notification),
    },
  })
  try {
    await run(notifications)
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  }
}

test('uses the exact reply path for a native desktop notification', async () => {
  await withDesktopWindow((notifications) => {
    const path = buildMessageNotificationPath({
      channelId: 'channel-1',
      rootMessageId: 'root-1',
      threadId: 'thread-1',
    })
    assert.equal(showDesktopNativeNotification({ body: 'Reply ready', path, title: 'Nessie' }), true)
    assert.deepEqual(notifications, [{ body: 'Reply ready', path, title: 'Nessie' }])
  })
})

test('only accepts safe Nessie paths from native notification actions', () => {
  assert.equal(
    readDesktopNotificationOpenPath(
      new CustomEvent(DESKTOP_NOTIFICATION_OPEN_EVENT, { detail: { path: '/channels/channel-1' } }),
    ),
    '/channels/channel-1',
  )
  assert.equal(
    readDesktopNotificationOpenPath(
      new CustomEvent(DESKTOP_NOTIFICATION_OPEN_EVENT, { detail: { path: '//outside.example' } }),
    ),
    null,
  )
})

test('projects the authoritative total to the desktop badge bridge', async () => {
  const originalWindow = globalThis.window
  const counts: number[] = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI__: {},
      __nessieDesktopSetBadgeCount: (count: number) => counts.push(count),
    },
  })
  try {
    assert.equal(setDesktopBadgeCount(4.8), true)
    assert.deepEqual(counts, [4])
  } finally {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  }
})

test('uses one channel, project, and knowledge total for every native badge', () => {
  assert.deepEqual(attentionBadgeCounts(
    [{ unreadCount: 2 }, { unreadCount: 3 }],
    { assignedWork: { total: 4 }, knowledge: { total: 5 } },
  ), {
    // Keyed by surface-registry section, the vocabulary `nessie:screen` uses.
    badges: { channels: 5, knowledge: 5, projects: 4 },
    total: 14,
  })
})

test('says nothing of the badges until a page that has just started has read its own counts', () => {
  const channels = { data: [{ unreadCount: 2 }], isPending: false }
  const attention = { data: { assignedWork: { total: 4 }, knowledge: { total: 5 } }, isPending: false }
  const reading = { data: undefined, isPending: true }
  assert.equal(attentionDisplay(false, reading, reading, false), null)
  assert.equal(attentionDisplay(false, channels, reading, false), null)
  assert.equal(attentionDisplay(false, reading, attention, false), null)
  assert.equal(attentionDisplay(false, channels, attention, false)?.total, 11)
  // A read that failed holds nothing back.
  assert.equal(attentionDisplay(false, channels, { data: undefined, isPending: false }, false)?.total, 2)
  // Focus mode shows none, whatever they are.
  assert.equal(attentionDisplay(true, reading, reading, false)?.total, 0)
  // Another team is read for after that. The last team's counts do not stay up as its own.
  assert.equal(attentionDisplay(false, reading, reading, true)?.total, 0)
})
