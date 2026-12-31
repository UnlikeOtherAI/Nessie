import assert from 'node:assert/strict'
import test from 'node:test'
import { getAlertLink, navigateToAlert, type UserAlertRecord } from '../src/facades/alerts/hooks.js'

const alert = {
  kind: 'mention', channelId: 'room', threadId: 'conversation', messageId: 'reply', rootMessageId: 'root',
} as UserAlertRecord

test('mention links retain the exact reply as well as its conversation root', () => {
  assert.deepEqual(getAlertLink(alert), {
    to: '/channels/room/threads/conversation/replies/root?messageId=reply',
  })
})

test('top-level and announcement alerts highlight their own message on cold arrival', () => {
  for (const isAnnouncement of [false, true]) {
    assert.deepEqual(getAlertLink({ ...alert, isAnnouncement, messageId: 'root' }), {
      to: '/channels/room/threads/conversation/replies/root?messageId=root',
    })
  }
})

test('an alert identifies the shared item in the recipient list and keeps the alert visit for Back', () => {
  const grant: UserAlertRecord = { ...alert, kind: 'knowledge_shared', knowledgePageId: 'p1' }
  const to = '/knowledge-base/shared-with-me?pageId=p1'
  assert.deepEqual(getAlertLink(grant), { to })
  assert.deepEqual(getAlertLink({ ...grant, knowledgePageId: null }), { to: '/knowledge-base/shared-with-me' })
  const visits: unknown[] = []
  navigateToAlert((path, options) => { visits.push([path, options?.state]) }, grant, 'alerts')
  assert.deepEqual(visits, [[to, { interfaceChatOriginKey: 'alerts' }]])
})
