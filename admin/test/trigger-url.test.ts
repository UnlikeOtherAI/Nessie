import assert from 'node:assert/strict'
import test from 'node:test'

import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import { isTriggerDetailAddress, triggerUrl } from '../src/facades/alerts/trigger-url.js'

const triggerId = '55555555-5555-4555-8555-555555555555'

test('trigger links address the trigger screen itself', () => {
  assert.equal(triggerUrl(triggerId), `/admin/automations/triggers/${triggerId}`)
  assert.equal(triggerUrl('a/b'), '/admin/automations/triggers/a%2Fb')
})

test('only a single trigger page can open outside the Admin section', () => {
  const detail = triggerUrl(triggerId)
  assert.equal(isTriggerDetailAddress(detail, triggerId), true)
  for (const route of ['/admin/automations', '/admin/people', detail + '/edit', triggerUrl('new')]) {
    assert.equal(isTriggerDetailAddress(route, route.split('/').at(-1)), false, route)
  }
})

test('a trigger-health bell alert opens the exact trigger recovery controls', () => {
  const alert = {
    actorAgentId: null,
    actorDisplayName: null,
    actorUserId: null,
    boardSourceId: null,
    callId: null,
    channelId: null,
    channelLabel: null,
    createdAt: '2026-09-12T10:00:00.000Z',
    id: '44444444-4444-4444-8444-444444444444',
    kind: 'trigger_health',
    knowledgePageId: null,
    messageId: null,
    metadata: null,
    projectId: null,
    readAt: null,
    rootMessageId: null,
    taskId: null,
    threadId: null,
    triggerId,
  } satisfies UserAlertRecord

  assert.deepEqual(getAlertLink(alert), { to: triggerUrl(triggerId) })
})
