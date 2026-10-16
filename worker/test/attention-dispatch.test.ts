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
const TEAM_ID = '00000000-0000-4000-8000-000000000007'
const STALE_PROJECT_ID = '00000000-0000-4000-8000-000000000044'
const TASK_ID = '00000000-0000-4000-8000-000000000005'
const ALERT_ID = '00000000-0000-4000-8000-000000000006'

const localTeamAuthority = (rosterRead: () => void) => ({
  organization: {
    findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, ORGANIZATION_ID)
      return { externalOrgId: null }
    },
  },
  organizationMember: {
    findFirst: async ({ where }: { where: { organizationId: string; userId: string;
      deactivatedAt: null } }) => {
      assert.deepEqual(where, { deactivatedAt: null, organizationId: ORGANIZATION_ID, userId: USER_ID })
      return { id: 'active-member' }
    },
  },
  team: {
    findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) => {
      assert.deepEqual(where, { id: TEAM_ID, project: { organizationId: ORGANIZATION_ID } })
      return { externalOrgId: null, externalTeamId: null,
        project: { organization: { externalOrgId: null } } }
    },
  },
  teamMember: {
    findUnique: async ({ where }: { where: { teamId_userId: { teamId: string; userId: string } } }) => {
      assert.deepEqual(where.teamId_userId, { teamId: TEAM_ID, userId: USER_ID })
      return { userId: USER_ID }
    },
    findMany: async ({ where }: { where: { teamId: string } }) => {
      assert.equal(where.teamId, TEAM_ID)
      rosterRead()
      return [{ role: 'member', user: { id: ACTOR_ID, displayName: 'Ada', email: null, avatarUrl: null,
        avatarAttachmentId: null, organizationMembers: [{ role: 'member' }] } }]
    },
  },
})

test('assigned-work attention stays private when no push provider is configured', async () => {
  let membershipProjectId: string | null = null
  let rosterReads = 0
  const prisma = {
    ...localTeamAuthority(() => { rosterReads += 1 }),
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
        actorUser: { id: ACTOR_ID },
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
          project: { teamId: TEAM_ID },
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
  assert.equal(rosterReads, 1)
})

test('assigned-work attention with no current project membership is not delivered', async () => {
  let membershipProjectId: string | null = null
  let rosterReads = 0
  const prisma = {
    ...localTeamAuthority(() => { rosterReads += 1 }),
    projectMember: { findFirst: async ({ where }: { where: { projectId: string } }) => {
      membershipProjectId = where.projectId
      return null
    } },
    pushCredential: { findMany: async () => [] },
    userAlert: {
      count: async () => 1,
      findFirst: async () => ({
        actorUser: { id: ACTOR_ID },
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
          project: { teamId: TEAM_ID },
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
  assert.equal(membershipProjectId, PROJECT_ID)
  assert.equal(rosterReads, 0)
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
