import assert from 'node:assert/strict'
import test from 'node:test'

import { handleAttentionDispatch } from '../src/control/attention-dispatch.js'

const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
} as const

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const USER_ID = '00000000-0000-4000-8000-000000000002'
const ACTOR_ID = '00000000-0000-4000-8000-000000000003'
const PROJECT_ID = '00000000-0000-4000-8000-000000000004'
const STALE_PROJECT_ID = '00000000-0000-4000-8000-000000000044'
const TASK_ID = '00000000-0000-4000-8000-000000000005'
const ALERT_ID = '00000000-0000-4000-8000-000000000006'

test('assigned-work attention stays private when no push provider is configured', async () => {
  let membershipProjectId: string | null = null
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => ({ id: 'member-1' }),
    },
    projectMember: {
      findFirst: async ({ where }: { where: { projectId: string } }) => {
        membershipProjectId = where.projectId
        return where.projectId === PROJECT_ID ? { id: 'project-member-1' } : null
      },
    },
    pushCredential: {
      findMany: async () => [],
    },
    userAlert: {
      count: async () => 1,
      findFirst: async () => ({
        actorUserId: ACTOR_ID,
        createdAt: new Date('2026-08-12T10:00:00.000Z'),
        id: ALERT_ID,
        kind: 'task_assigned',
        knowledgePageId: null,
        organizationId: ORGANIZATION_ID,
        // The durable alert remembers the project at assignment time. A task
        // can later move, so delivery must use task.projectId instead.
        projectId: STALE_PROJECT_ID,
        taskId: TASK_ID,
        user: { preferences: {} },
        userId: USER_ID,
        task: {
          archivedAt: null,
          assigneeUserId: USER_ID,
          id: TASK_ID,
          projectId: PROJECT_ID,
          status: 'assigned',
          title: 'Review the release',
        },
      }),
    },
  }

  const result = await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: prisma as never,
  }, { alertId: ALERT_ID })

  assert.deepEqual(result, { failed: 0, pruned: 0, sent: 0 })
  assert.equal(membershipProjectId, PROJECT_ID)
})

test('assigned-work attention with no current project membership is not delivered', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
    projectMember: { findFirst: async () => null },
    pushCredential: { findMany: async () => [] },
    userAlert: {
      count: async () => 1,
      findFirst: async () => ({
        actorUserId: ACTOR_ID,
        createdAt: new Date('2026-08-12T10:00:00.000Z'),
        id: ALERT_ID,
        kind: 'task_assigned',
        knowledgePageId: null,
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        taskId: TASK_ID,
        user: { preferences: {} },
        userId: USER_ID,
        task: {
          archivedAt: null,
          assigneeUserId: USER_ID,
          id: TASK_ID,
          projectId: PROJECT_ID,
          status: 'assigned',
          title: 'Private task',
        },
      }),
    },
  }

  const result = await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: prisma as never,
  }, { alertId: ALERT_ID })

  assert.deepEqual(result, { failed: 0, pruned: 0, sent: 0 })
})

// Every alert row reaches an open app at once: `alert.created` on the
// recipient's own user scope, carrying ids and nothing the row is about.
const recordingTransport = (fail = false) => {
  const published: Array<{ scopes: unknown; input: Record<string, unknown> }> = []
  return {
    published,
    transport: {
      publishWs: async (scopes: unknown, input: Record<string, unknown>) => {
        if (fail) throw new Error('realtime unavailable')
        published.push({ scopes, input })
        return input as never
      },
    },
  }
}

const sharedDocumentAlert = (kind: string) => ({
  actorUserId: ACTOR_ID,
  createdAt: new Date('2026-11-16T09:30:00.000Z'),
  id: ALERT_ID,
  kind,
  knowledgePageId: '00000000-0000-4000-8000-000000000007',
  organizationId: ORGANIZATION_ID,
  projectId: null,
  taskId: null,
  user: { preferences: {} },
  userId: USER_ID,
})

const frameOnlyPrisma = (kind: string) => ({
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
  pushCredential: { findMany: async () => [] },
  userAlert: { count: async () => 1, findFirst: async () => sharedDocumentAlert(kind) },
})

test('a document share arrives live on the recipient’s own scope, ids only', async () => {
  const { published, transport } = recordingTransport()
  const result = await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: frameOnlyPrisma('knowledge_shared') as never,
    realtimeTransport: transport as never,
  }, { alertId: ALERT_ID })

  assert.deepEqual(result, { failed: 0, pruned: 0, sent: 0 })
  assert.equal(published.length, 1)
  const [frame] = published
  assert.deepEqual(frame!.scopes, [{ kind: 'user', organizationId: ORGANIZATION_ID, userId: USER_ID }])
  assert.equal(frame!.input.event, 'alert.created')
  assert.equal(frame!.input.idempotencyKey, `alert-created:${ALERT_ID}`)
  assert.deepEqual(frame!.input.data, {
    alertId: ALERT_ID, createdAt: '2026-11-16T09:30:00.000Z', kind: 'knowledge_shared', userId: USER_ID,
  })
})

test('a mention publishes no second frame: its own is published beside the message', async () => {
  const { published, transport } = recordingTransport()
  await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: frameOnlyPrisma('mention') as never,
    realtimeTransport: transport as never,
  }, { alertId: ALERT_ID })
  assert.equal(published.length, 0)
})

test('a frame that cannot be published fails the job so it is retried', async () => {
  const { transport } = recordingTransport(true)
  await assert.rejects(handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: frameOnlyPrisma('agent_store') as never,
    realtimeTransport: transport as never,
  }, { alertId: ALERT_ID }), /realtime unavailable/)
})

test('a row already read or gone publishes nothing', async () => {
  const { published, transport } = recordingTransport()
  const prisma = { ...frameOnlyPrisma('budget_alert'), userAlert: { findFirst: async () => null } }
  await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING, prisma: prisma as never, realtimeTransport: transport as never,
  }, { alertId: ALERT_ID })
  assert.equal(published.length, 0)
})
