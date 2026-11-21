import assert from 'node:assert/strict'
import test from 'node:test'

import { getAlertLink } from '../src/facades/alerts/hooks.js'
import {
  parsePushSurfaceReport,
  pushSurfaceHeartbeatKey,
  resolvePushSurface,
  resolveReportedPushSurface,
} from '../src/lib/push-surface.js'

test('maps only exact push-targetable destinations to a structured surface', () => {
  assert.equal(
    resolvePushSurface('/channels/00000000-0000-4000-8000-000000000001'),
    null,
  )
  assert.deepEqual(resolvePushSurface('/admin/usage'), { kind: 'ops_usage' })
  assert.deepEqual(
    resolvePushSurface('/projects/00000000-0000-4000-8000-000000000004/board'),
    { kind: 'project_board', projectId: '00000000-0000-4000-8000-000000000004' },
  )
  assert.deepEqual(
    resolvePushSurface('/knowledge-base/spaces/00000000-0000-4000-8000-000000000005'),
    { kind: 'knowledge_space', spaceId: '00000000-0000-4000-8000-000000000005' },
  )
  // `?spaceId=` is the document deep link's consumed intent, stripped the
  // moment the page opens it; it never says where the person is standing.
  assert.equal(
    resolvePushSurface('/knowledge-base?spaceId=00000000-0000-4000-8000-000000000005'),
    null,
  )
  assert.equal(resolvePushSurface('/knowledge-base/spaces/not-a-space'), null)
  assert.deepEqual(
    resolvePushSurface(
      '/channels/00000000-0000-4000-8000-000000000001/threads/00000000-0000-4000-8000-000000000002/replies/00000000-0000-4000-8000-000000000003',
    ),
    {
      kind: 'channel',
      channelId: '00000000-0000-4000-8000-000000000001',
      rootMessageId: '00000000-0000-4000-8000-000000000003',
      threadId: '00000000-0000-4000-8000-000000000002',
    },
  )
  assert.equal(resolvePushSurface('/channels'), null)
  assert.equal(resolvePushSurface('/projects/00000000-0000-4000-8000-000000000004/docs'), null)
  assert.equal(resolvePushSurface('/settings/notifications'), null)
})

test('Automations is the triggers surface only while it shows Schedules and triggers', () => {
  // The bare address opens that tab, so it is the same list a trigger-health
  // push opens (`/admin/automations?tab=triggers`).
  assert.deepEqual(resolvePushSurface('/admin/automations'), { kind: 'triggers' })
  assert.deepEqual(resolvePushSurface('/admin/automations', 'triggers'), { kind: 'triggers' })
  assert.equal(resolvePushSurface('/admin/automations', 'batch-jobs'), null)
  assert.equal(resolvePushSurface('/admin/automations', 'workflows'), null)
  // One trigger's own page is not the list the push opens.
  assert.equal(resolvePushSurface('/admin/automations/triggers/00000000-0000-4000-8000-000000000006'), null)
  // The heartbeat body is validated against the same contract.
  assert.deepEqual(
    parsePushSurfaceReport({ pathname: '/admin/automations', search: '', surface: { kind: 'triggers' } }),
    { pathname: '/admin/automations', search: '', surface: { kind: 'triggers' } },
  )
})

test('keeps the selected Files, Info, or Runs tab from suppressing its reply URL', () => {
  const route = {
    pathname: '/channels/00000000-0000-4000-8000-000000000001/threads/00000000-0000-4000-8000-000000000002/replies/00000000-0000-4000-8000-000000000003',
    search: '',
  }

  assert.equal(resolveReportedPushSurface({ ...route, surface: null }, route), null)
  assert.equal(resolveReportedPushSurface({ ...route, surface: null }, {
    pathname: '/settings/notifications',
    search: '',
  }), undefined)
})

test('routes each durable attention kind to its owning surface', () => {
  assert.deepEqual(getAlertLink({
    id: '00000000-0000-4000-8000-000000000010',
    kind: 'task_assigned',
    messageId: null,
    threadId: null,
    channelId: null,
    channelLabel: null,
    projectId: '00000000-0000-4000-8000-000000000011',
    taskId: '00000000-0000-4000-8000-000000000012',
    knowledgePageId: null,
    actorUserId: null,
    actorAgentId: null,
    actorDisplayName: 'Ada',
    readAt: null,
    createdAt: '2026-08-12T10:00:00.000Z',
  }), { to: '/projects/00000000-0000-4000-8000-000000000011/board?task=00000000-0000-4000-8000-000000000012' })
  assert.deepEqual(getAlertLink({
    id: '00000000-0000-4000-8000-000000000013',
    kind: 'knowledge_published',
    messageId: null,
    threadId: null,
    channelId: null,
    channelLabel: null,
    projectId: '00000000-0000-4000-8000-000000000011',
    taskId: null,
    knowledgePageId: '00000000-0000-4000-8000-000000000014',
    actorUserId: null,
    actorAgentId: null,
    actorDisplayName: 'Ada',
    readAt: null,
    createdAt: '2026-08-12T10:00:00.000Z',
  }), { to: '/projects/00000000-0000-4000-8000-000000000011/docs?pageId=00000000-0000-4000-8000-000000000014' })
  assert.deepEqual(getAlertLink({
    id: '00000000-0000-4000-8000-000000000015',
    kind: 'workflow_run_failed',
    messageId: null,
    rootMessageId: null,
    threadId: null,
    channelId: null,
    channelLabel: null,
    projectId: null,
    taskId: null,
    knowledgePageId: null,
    triggerId: null,
    boardSourceId: null,
    callId: null,
    workflowRunId: '00000000-0000-4000-8000-000000000016',
    metadata: null,
    actorUserId: null,
    actorAgentId: null,
    actorDisplayName: null,
    readAt: null,
    createdAt: '2026-09-12T10:00:00.000Z',
  }), { to: '/admin/automations?tab=workflows&failedRuns=1&run=00000000-0000-4000-8000-000000000016' })
})

test('a heartbeat is identified by its surface and token, so a repeat is recognisable', () => {
  const board = resolvePushSurface('/projects/00000000-0000-4000-8000-000000000004/board')
  const again = resolvePushSurface('/projects/00000000-0000-4000-8000-000000000004/board')
  assert.notEqual(board, again, 'an equal surface can arrive as a new object')
  assert.equal(pushSurfaceHeartbeatKey(board, 'token-a'), pushSurfaceHeartbeatKey(again, 'token-a'))
  assert.notEqual(pushSurfaceHeartbeatKey(board, 'token-a'), pushSurfaceHeartbeatKey(null, 'token-a'),
    'going to the background is a change')
  assert.notEqual(pushSurfaceHeartbeatKey(board, 'token-a'), pushSurfaceHeartbeatKey(board, 'token-b'),
    'a rotated token is reported once more')
})
