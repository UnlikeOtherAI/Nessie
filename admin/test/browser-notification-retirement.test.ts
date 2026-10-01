import assert from 'node:assert/strict'
import test from 'node:test'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { showBrowserNotification } from '../src/facades/notifications/browser-notification'

test('browser notifications hide message content and refuse a retired Team click after returning', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const notifications: NotificationFake[] = []
  class NotificationFake extends EventTarget {
    static permission = 'granted'
    closed = false
    constructor(readonly title: string, readonly options: NotificationOptions) {
      super()
      notifications.push(this)
    }
    close() { this.closed = true }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { Notification: NotificationFake } })
  const identity = { apiOrigin: 'https://api.test', userId: 'human', organizationId: 'org', teamId: 'A',
      sessionId: '22222222-2222-4222-8222-000000000009', scopeGeneration: '0' }
  try {
    activateTeamContent(identity)
    let opens = 0
    const input = { title: 'Private A channel', body: 'Private A text', channelId: 'channel-A',
      openChannel: () => { opens += 1 } }
    showBrowserNotification(input)
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0]!.title, 'Nessie')
    assert.ok(notifications[0]!.options.body)
    assert.ok(!JSON.stringify(notifications[0]!.options).includes('Private A'))
    activateTeamContent({ ...identity, teamId: 'B' })
    assert.equal(notifications[0]!.closed, true)
    activateTeamContent(identity)
    notifications[0]!.dispatchEvent(new Event('click'))
    assert.equal(opens, 0)
    showBrowserNotification(input)
    notifications[1]!.dispatchEvent(new Event('click'))
    assert.equal(opens, 1)
    assert.equal(notifications[1]!.closed, true)
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
