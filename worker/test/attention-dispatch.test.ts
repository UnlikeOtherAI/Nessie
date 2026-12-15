import assert from 'node:assert/strict'
import test from 'node:test'

import { apnsCred, apnsSecret, makeFakePrisma, member, recordingSenders } from './push-dispatch-test-support.js'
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

test('assignment push names the current project and exact ticket after delivery admission', async () => {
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

  const device = makeFakePrisma({ channel: null, creds: [apnsCred()], secrets: [apnsSecret()],
    deleted: [], members: [member(USER_ID)], tokens: [{ id: 'phone', userId: USER_ID, token: 'fixture', platform: 'ios' }] })
  const { senders, apnsPayloads } = recordingSenders()
  const delivered = await handleAttentionDispatch({
    encryptionKeyRing: ENCRYPTION_KEY_RING, senders, prisma: {
      ...device, ...prisma, pushCredential: device.pushCredential, organizationMember: device.organizationMember,
      userAlert: { ...prisma.userAlert, findFirst: async () => ({ ...(await prisma.userAlert.findFirst()), organizationId: 'org-1' }) },
      project: { ...device.project, findFirst: async () => ({ visibility: 'protected', members: [{ userId: USER_ID }] }) },
    } as never,
  }, { alertId: ALERT_ID })
  assert.equal(delivered.sent, 1)
  assert.equal(apnsPayloads[0]?.data?.url, `/projects/${PROJECT_ID}/board?task=${TASK_ID}`)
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
