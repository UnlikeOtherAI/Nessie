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
        actorUser: { displayName: 'Ada' },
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
    organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
    projectMember: { findFirst: async () => null },
    pushCredential: { findMany: async () => [] },
    userAlert: {
      count: async () => 1,
      findFirst: async () => ({
        actorUser: { displayName: 'Ada' },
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

test('published knowledge outside a team stops before any viewer or roster read', async () => {
  let spaceRead = false
  let viewerRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1' }) },
    knowledgeSpace: { findFirst: async () => { spaceRead = true; return null } },
    projectMember: { findFirst: async () => { viewerRead = true; return { id: 'project-member' } } },
    userAlert: { findFirst: async () => ({
      actorUser: { id: ACTOR_ID },
      id: ALERT_ID,
      kind: 'knowledge_published',
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      user: { preferences: {} },
      userId: USER_ID,
      knowledgePage: {
        deletedAt: null,
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        spaceId: 'missing-space',
        status: 'published',
      },
    }) },
  }

  const result = await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    prisma: prisma as never,
  }, { alertId: ALERT_ID })

  assert.deepEqual(result, { failed: 0, pruned: 0, sent: 0 })
  assert.equal(spaceRead, true)
  assert.equal(viewerRead, false)
})
