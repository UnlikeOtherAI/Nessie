import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildMessageNotificationPath,
  DESKTOP_NOTIFICATION_OPEN_EVENT,
  readDesktopNotificationOpenPath,
  setDesktopBadgeCount,
  showDesktopNativeNotification,
} from '../src/facades/notifications/desktop-native-notification.js'
import { navigationItemWaiting, sectionAttentionCounts } from '../src/facades/alerts/section-attention.js'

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

test('uses one channel, project, and knowledge total for every badge', () => {
  const counts = sectionAttentionCounts(
    [{ unreadCount: 2 }, { projectId: 'delivery', unreadCount: 3 }, { projectId: 'website' }],
    {
      assignedWork: { projects: { delivery: 3, website: 1 }, total: 4 },
      knowledge: { projects: { delivery: 5 }, total: 5 },
    },
  )
  assert.deepEqual(counts, {
    // Keyed by surface-registry section, the vocabulary `nessie:screen` uses.
    badges: { channels: 5, comms: 0, dev: 0, knowledge: 5, projects: 4 },
    // A project shortcut says everything waiting in that project.
    projects: { delivery: 11, website: 1 },
    total: 14,
  })
  assert.equal(navigationItemWaiting(counts, { id: 'channels' }), 5)
  assert.equal(navigationItemWaiting(counts, { id: 'project:delivery' }), 11)
  assert.equal(navigationItemWaiting(counts, { id: 'project:unknown' }), 0)
  assert.equal(navigationItemWaiting(counts, { id: 'admin' }), 0)
})
