import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import type { LiveTeamPerson } from '@nessie/team-admin'

import { addMemberToChannel } from '../src/services/channel-members.js'

const ORG_ID = '00000000-0000-4000-8000-a11000000001'
const TEAM_ID = '00000000-0000-4000-8000-a11000000002'
const ROOT_PROJECT_ID = '00000000-0000-4000-8000-a11000000003'
const SHARED_PROJECT_ID = '00000000-0000-4000-8000-a11000000004'
const STANDALONE_CHANNEL_ID = '00000000-0000-4000-8000-a11000000010'
const PROJECT_CHANNEL_ID = '00000000-0000-4000-8000-a11000000011'
const ADMIN_USER_ID = '00000000-0000-4000-8000-a11000000020'
const GUEST_USER_ID = '00000000-0000-4000-8000-a11000000021'
const MEMBER_USER_ID = '00000000-0000-4000-8000-a11000000022'

const adminActor: AuthorizedActionContext = {
  actionContext: { requestId: 'req-guest-isolation', teamId: parseTeamId(TEAM_ID) },
  actor: { actorId: ADMIN_USER_ID, actorType: 'user', roles: ['admin'] },
  tenant: {
    organizationId: parseOrganizationId(ORG_ID),
    projectId: parseProjectId(ROOT_PROJECT_ID),
    teamId: parseTeamId(TEAM_ID),
  },
}

const makeChannelFakePrisma = (options: {
  channelId: string
  projectId: string
  channelRoot: boolean
  projectMemberUserIds: readonly string[]
}) => {
  let txCalled = false
  let lastCountWhere: unknown = null
  const auditActions: string[] = []

  const prisma = {
    channel: {
      findFirst: async () => ({
        dashboardId: null,
        dmKey: null,
        members: [{ id: 'cm-admin' }],
        systemChannelType: null,
        type: 'standard',
        visibility: 'protected',
      }),
      findUnique: async () => ({
        dashboardId: null,
        deletedAt: null,
        dmKey: null,
        id: options.channelId,
        organizationId: ORG_ID,
        projectId: options.projectId,
        systemChannelType: null,
        teamId: TEAM_ID,
        type: 'standard',
        visibility: 'protected',
      }),
      count: async (args: { where?: Record<string, unknown> }) => {
        lastCountWhere = args.where
        const projectFilter = (args.where?.project as { is?: Record<string, unknown> } | undefined)?.is
        if (projectFilter && 'channelRoot' in projectFilter) {
          if (projectFilter.channelRoot === false && options.channelRoot) return 0
          const memberFilter = (projectFilter.members as { some?: { userId?: string } } | undefined)?.some?.userId
          if (memberFilter && !options.projectMemberUserIds.includes(memberFilter)) return 0
          return 1
        }
        // Non-guest path (`channelInTeamWhere`) without any `GuestSetup` row yet.
        return 1
      },
    },
    channelMember: {
      findUnique: async () => ({ role: 'owner' }),
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      txCalled = true
      const tx = {
        $queryRaw: async () => [{ id: options.channelId }],
        // The audit chain takes its lock and reads its tip inside the same transaction.
        $executeRaw: async () => 0,
        channelMember: { createMany: async () => ({ count: 1 }) },
        message: { findFirst: async () => null },
        auditLog: {
          create: async (args: { data: { action: string } }) => {
            auditActions.push(args.data.action)
            return { id: 'audit-1' }
          },
          findFirst: async () => null,
        },
      }
      return fn(tx)
    },
  } as unknown as PrismaClient

  return {
    auditActions,
    getLastCountWhere: () => lastCountWhere,
    prisma,
    wasTransactionCalled: () => txCalled,
  }
}

test('unsigned-in UOA guest is refused from a standalone channel even without GuestSetup', async () => {
  const { prisma, wasTransactionCalled, getLastCountWhere } = makeChannelFakePrisma({
    channelId: STANDALONE_CHANNEL_ID,
    channelRoot: true,
    projectId: ROOT_PROJECT_ID,
    projectMemberUserIds: [],
  })
  const roster: LiveTeamPerson[] = [
    { userId: ADMIN_USER_ID },
    { isGuest: true, userId: GUEST_USER_ID },
  ]

  const result = await addMemberToChannel(
    prisma,
    adminActor,
    { channelId: STANDALONE_CHANNEL_ID, userId: GUEST_USER_ID },
    { readPeople: async () => roster },
  )

  assert.deepEqual(result, { kind: 'guest_outside_project' })
  assert.equal(wasTransactionCalled(), false, 'must never admit a guest into a standalone channel')
  assert.equal(
    ((getLastCountWhere() as { project?: { is?: { channelRoot?: boolean } } })?.project?.is?.channelRoot),
    false,
  )
})

test('unsigned-in UOA guest is refused from a project channel outside their granted projects', async () => {
  const { prisma, wasTransactionCalled } = makeChannelFakePrisma({
    channelId: PROJECT_CHANNEL_ID,
    channelRoot: false,
    projectId: SHARED_PROJECT_ID,
    projectMemberUserIds: [ADMIN_USER_ID],
  })
  const roster: LiveTeamPerson[] = [
    { userId: ADMIN_USER_ID },
    { isGuest: true, userId: GUEST_USER_ID },
  ]

  const result = await addMemberToChannel(
    prisma,
    adminActor,
    { channelId: PROJECT_CHANNEL_ID, userId: GUEST_USER_ID },
    { readPeople: async () => roster },
  )

  assert.deepEqual(result, { kind: 'guest_outside_project' })
  assert.equal(wasTransactionCalled(), false)
})

test('UOA guest who is an explicit member of a non-root project may join that project channel', async () => {
  const { auditActions, prisma, wasTransactionCalled } = makeChannelFakePrisma({
    channelId: PROJECT_CHANNEL_ID,
    channelRoot: false,
    projectId: SHARED_PROJECT_ID,
    projectMemberUserIds: [ADMIN_USER_ID, GUEST_USER_ID],
  })
  const roster: LiveTeamPerson[] = [
    { userId: ADMIN_USER_ID },
    { isGuest: true, userId: GUEST_USER_ID },
  ]

  const result = await addMemberToChannel(
    prisma,
    adminActor,
    { channelId: PROJECT_CHANNEL_ID, userId: GUEST_USER_ID },
    { readPeople: async () => roster },
  )

  assert.deepEqual(result, { kind: 'changed' })
  // Admitting someone and the record of it are written in the one transaction.
  assert.deepEqual(auditActions, ['channel.member_added'])
  assert.equal(wasTransactionCalled(), true)
})

test('ordinary non-guest team member may still be added to a standalone channel', async () => {
  const { auditActions, prisma, wasTransactionCalled } = makeChannelFakePrisma({
    channelId: STANDALONE_CHANNEL_ID,
    channelRoot: true,
    projectId: ROOT_PROJECT_ID,
    projectMemberUserIds: [],
  })
  const roster: LiveTeamPerson[] = [
    { userId: ADMIN_USER_ID },
    { userId: MEMBER_USER_ID },
  ]

  const result = await addMemberToChannel(
    prisma,
    adminActor,
    { channelId: STANDALONE_CHANNEL_ID, userId: MEMBER_USER_ID },
    { readPeople: async () => roster },
  )

  assert.deepEqual(result, { kind: 'changed' })
  // Admitting someone and the record of it are written in the one transaction.
  assert.deepEqual(auditActions, ['channel.member_added'])
  assert.equal(wasTransactionCalled(), true)
})
