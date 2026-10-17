import assert from 'node:assert/strict'
import test from 'node:test'

import type { WorkflowRunFailureDispatchJobPayload } from '@nessie/schemas'
import {
  handleWorkflowRunFailureDispatch,
  resolveWorkflowFailureRecipientIds,
  type WorkflowFailureDispatchPrisma,
} from '../src/control/workflow-failure-dispatch.js'

// W23 — recipients are resolved from current entitlement at delivery time and
// intersected with the installation's exact owning team.

const PAYLOAD: WorkflowRunFailureDispatchJobPayload = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  workflowInstallationId: '00000000-0000-4000-8000-000000000002',
  workflowRunId: '00000000-0000-4000-8000-000000000003',
}

type State = {
  channelMembers: Array<{ channelId: string; role: string; userId: string }>
  teamPeople: string[]
  installation: {
    channelId: string | null
    createdByActorId: string
    createdByActorType: string
  } | null
  orgMembers: Array<{ deactivatedAt: Date | null; userId: string }>
  projectFree?: boolean
}

const makeFakePrisma = (state: State): WorkflowFailureDispatchPrisma =>
  ({
    workflowInstallation: {
      findFirst: async () => state.installation,
    },
    organizationMember: {
      findFirst: async ({ where }: { where: { userId: string; deactivatedAt: null } }) =>
        state.orgMembers.find(
          (member) => member.userId === where.userId && member.deactivatedAt === null,
        ) ?? null,
      findMany: async ({ where }: {
        where: { organizationId: string; userId: { in: string[] }; deactivatedAt: null }
      }) =>
        state.orgMembers.filter((member) => state.teamPeople.includes(member.userId)
          && member.deactivatedAt === null && where.userId.in.includes(member.userId))
          .map(({ userId }) => ({ userId, user: { displayName: userId } })),
    },
    organization: { findUnique: async () => ({ externalOrgId: null, name: 'Local' }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null }) },
    teamMember: { findMany: async ({ where: _where }: { where: { teamId: string } }) =>
      state.teamPeople.filter((userId) => state.orgMembers.some((member) => (
        member.userId === userId && member.deactivatedAt === null
      ))).map((userId) => ({ role: 'member', userId, user: {
        email: `${userId}@example.test`, organizationMembers: [{ role: 'member' }],
      } })) },
    organizationPrincipal: { findMany: async () => [] },
    channel: { findFirst: async () => ({
      teamId: 'team-a', project: state.projectFree ? null : { teamId: 'team-a' },
    }) },
    channelMember: {
      findMany: async ({ where }: { where: { channelId: string; role: string } }) =>
        state.channelMembers.filter(
          (member) => member.channelId === where.channelId && member.role === where.role,
        ),
    },
  }) as unknown as WorkflowFailureDispatchPrisma

const localRecipientDeps = { uoaConfigured: false }

test('W23: creator + channel owners are the recipients', async () => {
  const prisma = makeFakePrisma({
    channelMembers: [
      { channelId: 'chan', role: 'owner', userId: 'manager-1' },
      { channelId: 'chan', role: 'member', userId: 'member-1' },
    ],
    teamPeople: ['creator', 'manager-1'],
    installation: {
      channelId: 'chan',
      createdByActorId: 'creator',
      createdByActorType: 'user',
    },
    orgMembers: [
      { deactivatedAt: null, userId: 'creator' },
      { deactivatedAt: null, userId: 'manager-1' },
    ],
  })

  const recipients = await resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, localRecipientDeps)
  assert.deepEqual([...recipients].sort(), ['creator', 'manager-1'])
})


test('project-free channel installations use the channel room team', async () => {
  const prisma = makeFakePrisma({
    channelMembers: [{ channelId: 'chan', role: 'owner', userId: 'manager-1' }],
    teamPeople: ['creator', 'manager-1'],
    installation: { channelId: 'chan', createdByActorId: 'creator', createdByActorType: 'user' },
    orgMembers: [
      { deactivatedAt: null, userId: 'creator' },
      { deactivatedAt: null, userId: 'manager-1' },
    ],
    projectFree: true,
  })
  assert.deepEqual(
    await resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, localRecipientDeps),
    ['creator', 'manager-1'],
  )
})

test('W23: a deactivated creator and non-owner channel members drop out', async () => {
  const prisma = makeFakePrisma({
    channelMembers: [{ channelId: 'chan', role: 'member', userId: 'member-1' }],
    teamPeople: [],
    installation: {
      channelId: 'chan',
      createdByActorId: 'creator',
      createdByActorType: 'user',
    },
    orgMembers: [{ deactivatedAt: new Date(), userId: 'creator' }],
  })

  const recipients = await resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, localRecipientDeps)
  assert.deepEqual(recipients, [])
})

test('W23: a missing installation notifies nobody', async () => {
  const prisma = makeFakePrisma({
    channelMembers: [],
    teamPeople: [],
    installation: null,
    orgMembers: [],
  })

  const recipients = await resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, localRecipientDeps)
  assert.deepEqual(recipients, [])
})

test('a bound channel failure is limited to the current exact-team roster', async () => {
  const base = makeFakePrisma({
    channelMembers: [
      { channelId: 'chan', role: 'owner', userId: 'team-a-owner' },
      { channelId: 'chan', role: 'owner', userId: 'team-b-owner' },
    ],
    teamPeople: [],
    installation: {
      channelId: 'chan', createdByActorId: 'team-a-creator', createdByActorType: 'user',
    },
    orgMembers: [],
  })
  const prisma = {
    ...base,
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org', name: null }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team-a' }) },
    organizationPrincipal: { findMany: async () => [
      { userId: 'team-a-creator', uoaSub: 'sub-creator' },
      { userId: 'team-a-owner', uoaSub: 'sub-owner' },
      { userId: 'team-b-owner', uoaSub: 'sub-other' },
    ] },
  } as unknown as WorkflowFailureDispatchPrisma

  const recipients = await resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, {
    readTeam: async () => ({ items: [
      { uoaSub: 'sub-creator', status: 'ACTIVE' },
      { uoaSub: 'sub-owner', status: 'ACTIVE' },
    ], meta: { hasMore: false } }),
  })
  assert.deepEqual([...recipients].sort(), ['team-a-creator', 'team-a-owner'])
})

test('a failed bound roster read rejects instead of becoming an empty-success delivery', async () => {
  const base = makeFakePrisma({
    channelMembers: [], teamPeople: [],
    installation: { channelId: 'chan', createdByActorId: 'creator', createdByActorType: 'user' },
    orgMembers: [],
  })
  const prisma = {
    ...base,
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org', name: null }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team-a' }) },
  } as unknown as WorkflowFailureDispatchPrisma
  await assert.rejects(resolveWorkflowFailureRecipientIds(prisma, PAYLOAD, {
    readTeam: async () => { throw new Error('provider unavailable') },
  }), /provider unavailable/)
})

test('finding 13: failure writes one durable alert per entitled recipient without devices', async () => {
  const eventKeys = new Set<string>()
  const written: Array<{ eventKey: string; userId: string; workflowRunId: string }> = []
  const prisma = {
    ...makeFakePrisma({
      channelMembers: [],
      teamPeople: ['creator'],
      installation: { channelId: null, createdByActorId: 'creator', createdByActorType: 'user' },
      orgMembers: [{ deactivatedAt: null, userId: 'creator' }],
    }),
    workflowRun: {
      findFirst: async () => ({
        id: PAYLOAD.workflowRunId,
        installation: { channelId: null, workflowTemplate: { name: 'Daily briefing' } },
      }),
    },
    user: {
      findMany: async () => [{ id: 'creator', preferences: {} }],
    },
    userAlert: {
      createMany: async ({ data }: { data: Array<{ eventKey: string; userId: string; workflowRunId: string }> }) => {
        for (const row of data) {
          if (!eventKeys.has(`${row.userId}:${row.eventKey}`)) {
            eventKeys.add(`${row.userId}:${row.eventKey}`)
            written.push(row)
          }
        }
        return { count: written.length }
      },
    },
    pushCredential: { findMany: async () => [] },
  } as unknown as WorkflowFailureDispatchPrisma

  await handleWorkflowRunFailureDispatch({ authSecret: 'test', prisma, recipientDeps: localRecipientDeps }, PAYLOAD)
  await handleWorkflowRunFailureDispatch({ authSecret: 'test', prisma, recipientDeps: localRecipientDeps }, PAYLOAD)

  assert.deepEqual(written, [{
    channelId: null,
    eventKey: `workflow-run-failure:${PAYLOAD.workflowRunId}`,
    kind: 'workflow_run_failed',
    organizationId: PAYLOAD.organizationId,
    userId: 'creator',
    workflowRunId: PAYLOAD.workflowRunId,
  }])
})

test('finding 13: revocation before delivery writes no workflow-failure alert', async () => {
  let wrote = false
  const prisma = {
    ...makeFakePrisma({
      channelMembers: [],
      teamPeople: [],
      installation: { channelId: null, createdByActorId: 'creator', createdByActorType: 'user' },
      orgMembers: [{ deactivatedAt: new Date(), userId: 'creator' }],
    }),
    workflowRun: {
      findFirst: async () => ({
        id: PAYLOAD.workflowRunId,
        installation: { channelId: null, workflowTemplate: { name: 'Daily briefing' } },
      }),
    },
    userAlert: { createMany: async () => { wrote = true; return { count: 1 } } },
    user: { findMany: async () => [] },
  } as unknown as WorkflowFailureDispatchPrisma

  await handleWorkflowRunFailureDispatch({ authSecret: 'test', prisma, recipientDeps: localRecipientDeps }, PAYLOAD)

  assert.equal(wrote, false)
})
