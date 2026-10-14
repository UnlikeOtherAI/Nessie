import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { resolveMessageDestination } from '../src/run/pa-tools/message-destination.js'

const org = '10000000-0000-4000-8000-000000000001'
const team = '10000000-0000-4000-8000-000000000002'
const sender = '10000000-0000-4000-8000-000000000003'
const recipient = '10000000-0000-4000-8000-000000000004'
const channel = '10000000-0000-4000-8000-000000000005'
const thread = '10000000-0000-4000-8000-000000000006'

test('PA DM recipient admission uses the owning-team active roster before creating any room', async () => {
  let recipientActive = false
  let roomWrites = 0
  const prisma = {
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, team, 'the owning team must replace the structural home team')
        return { externalTeamId: null, organizationWide: false,
          project: { organization: { externalOrgId: null } } }
      },
      findUnique: async () => ({ projectId: org, project: { organizationId: org } }),
    },
    teamMember: { findMany: async ({ where }: { where: { teamId: string; user: unknown } }) => {
      assert.equal(where.teamId, team)
      assert.deepEqual(where.user, { organizationMembers: { some: { organizationId: org, deactivatedAt: null } } })
      return [sender, ...(recipientActive ? [recipient] : [])].map((id) => ({ role: 'member',
        user: { id, displayName: id === recipient ? 'Recipient' : 'Sender' } }))
    } },
    organizationMember: { findUnique: async () => assert.fail('org mirror is not a DM recipient roster') },
    channel: { findUnique: async () => ({ organizationId: org, agentBindings: [] }), upsert: async () => {
      roomWrites += 1
      return { id: channel, label: 'Recipient', team: { name: 'Team', project: { name: 'Project' } } }
    } },
    thread: { findFirst: async () => ({ id: thread }), findUnique: async () => ({ id: thread, title: 'General' }) },
  } as unknown as PrismaClient
  const context = { prisma, run: { threadId: thread }, channel: { organizationId: org, owningTeamId: team },
    actorContext: { actor: { actorId: sender, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org, teamId: 'hidden-home-team' }, actionContext: { requestId: 'dm-test' } },
  } as Parameters<typeof resolveMessageDestination>[0]
  await assert.rejects(resolveMessageDestination(context, { targetUserId: recipient, content: 'Ahoj' }),
    /currently belong to the selected team/)
  assert.equal(roomWrites, 0)
  recipientActive = true
  const destination = await resolveMessageDestination(context, { targetUserId: recipient, content: 'Ahoj' })
  assert.equal(destination.channelId, channel)
  assert.equal(roomWrites, 1)
})
