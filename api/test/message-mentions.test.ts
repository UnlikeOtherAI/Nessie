import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { createThreadMessage } from '../src/services/message-create.js'
import { resolveAgentMentionsForSend } from '../src/services/message-agent-mentions.js'
import {
  MESSAGE_CHANNEL_AUTHORITY, MESSAGE_CHANNEL_ID, MESSAGE_THREAD_ID, MESSAGE_SENDER_CONTEXT, MESSAGE_TEAM_MEMBER,
} from './message-send-authority-fixture.js'

const ordinaryChannelPolicy = { ...MESSAGE_CHANNEL_AUTHORITY, adminOnlyPosting: false, mandatoryAnnouncements: false }

test('a card can address the PA bound to its home DM without a shared-room presence', async () => {
  const { prisma, calls } = makePrisma()
  const agent = { id: 'agent-pa', agentKind: 'personal_assistant', name: 'PA', role: 'assistant', systemPrompt: null }
  const channel = { adminOnlyPosting: false, organizationId: 'org-1', systemChannelType: 'personal_assistant',
    agentBindings: [{ agent, principalUserId: null }] }
  const mention = { type: 'agent' as const, agentId: agent.id }
  const input = { channel, userId: 'user-1', teamId: 'team-1', content: 'What did the survey measure?',
    agentMentions: [mention] }
  const resolved = await resolveAgentMentionsForSend(prisma, input)
  assert.equal(resolved.kind, 'valid')
  if (resolved.kind !== 'valid') return
  assert.deepEqual(resolved.mentionedAgentIds, [agent.id])
  assert.ok(resolved.boundOrdinaryIds.has(agent.id))
  assert.equal(calls.agentFindManyWhere.length, 0)
  for (const agentMentions of [[{ ...mention, agentId: 'other' }], [{ ...mention, principalUserId: 'other' }]]) {
    assert.equal((await resolveAgentMentionsForSend(prisma, { ...input, agentMentions })).kind, 'invalid')
  }
  const sharedRoom = { ...channel, systemChannelType: null, agentBindings: [{ agent, principalUserId: input.userId }] }
  assert.equal((await resolveAgentMentionsForSend(prisma, { ...input, channel: sharedRoom })).kind, 'invalid')
})

// A channel with one bound agent ("Bound"); the org also has a shared agent
// "Scout" that is NOT a member of this channel.
const makePrisma = () => {
  // `messageCreates` is where the mentions must land: the agent-mention merge
  // used to be a second `message.update` after the create transaction had
  // already committed, so a crash between them left a message whose stored
  // mentions omitted every agent mention the client had already been shown.
  const calls = { agentFindManyWhere: [] as unknown[], messageCreates: [] as unknown[] }
  const candidates = [
    { id: 'agent-scout', name: 'Scout', organizationId: 'org-1', ownerUserId: null, teamId: 'team-1',
      systemManaged: false, visibility: 'team', agentKind: 'shared', executionMode: 'inference' },
    { id: '00000000-0000-4000-8000-000000000010', name: 'Project Manager', organizationId: 'org-1', ownerUserId: null, teamId: null,
      systemManaged: true, visibility: 'team', agentKind: 'shared', executionMode: 'inference' },
    { id: 'agent-secret', name: 'Secret', organizationId: 'org-1', ownerUserId: 'user-2', teamId: 'team-1',
      systemManaged: false, visibility: 'private', agentKind: 'shared', executionMode: 'inference' },
    { id: 'agent-external', name: 'External', organizationId: 'org-1', ownerUserId: null, teamId: null,
      systemManaged: true, visibility: 'team', agentKind: 'shared', executionMode: 'external_mcp' },
    { id: 'agent-pa', name: 'Personal Assistant', organizationId: 'org-1', ownerUserId: null, teamId: null,
      systemManaged: true, visibility: 'team', agentKind: 'personal_assistant', executionMode: 'inference' },
  ]
  const prisma = {
    teamMember: MESSAGE_TEAM_MEMBER,
    channel: { findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, MESSAGE_CHANNEL_ID)
      return { systemChannelType: null }
    } },
    thread: {
      findUnique: async () => ({
        channel: {
          id: MESSAGE_CHANNEL_ID,
          ...ordinaryChannelPolicy,
          agentBindings: [
            {
              agent: {
                id: 'agent-bound',
                name: 'Bound',
                role: 'assistant',
                systemPrompt: null,
              },
            },
          ],
          members: [
            { user: { id: 'user-1', displayName: 'User One' } },
          ],
          organizationId: 'org-1',
          systemChannelType: null,
        },
      }),
    },
    message: {
      create: async (input: unknown) => {
        calls.messageCreates.push(input)
        return {
          id: 'message-1',
          role: 'user',
          content: '@Scout and @Bound please help',
          metadata: {},
          reactions: [],
          user: { id: 'user-1', displayName: 'User One' },
          agent: null,
        }
      },
      update: async () => {
        throw new Error('message metadata must be written by the create, not a later update')
      },
    },
    agent: {
      findMany: async (args: {
        where: {
          AND?: Array<{ OR?: Array<{ ownerUserId?: string; visibility?: string;
            systemManaged?: boolean; teamId?: string }> }>
          agentKind?: string
          deletedAt?: null
          executionMode?: { not: string }
          organizationId?: string
          visibility?: string
          id?: { in?: string[]; notIn?: string[] }
        }
      }) => {
        calls.agentFindManyWhere.push(args.where)
        // Model both arms of the team-working predicate, then the visibility
        // and eligibility filters. The system-managed candidate represents a
        // global agent with no teamId.
        const teamArms = args.where.AND?.[0]?.OR ?? []
        const privateArm = args.where.AND?.[1]?.OR?.find(
          (arm) => arm.visibility === 'private',
        )
        return candidates
          .filter((candidate) =>
            args.where.organizationId === 'org-1'
            && candidate.organizationId === args.where.organizationId
            && candidate.agentKind === args.where.agentKind
            && candidate.executionMode !== args.where.executionMode?.not
            && candidate.visibility === args.where.visibility
            && args.where.deletedAt === null
            && (!args.where.id?.in || args.where.id.in.includes(candidate.id))
            && !args.where.id?.notIn?.includes(candidate.id)
            && (teamArms.some((arm) => arm.systemManaged === true) && candidate.systemManaged
              || teamArms.some((arm) => arm.teamId === 'team-1') && candidate.teamId === 'team-1')
            && (candidate.visibility === 'team'
              || candidate.ownerUserId === privateArm?.ownerUserId))
          .map(({ id, name }) => ({ id, name }))
      },
    },
    userAlert: {
      createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }),
    },
    messageThreadFollow: {
      createMany: async () => ({ count: 0 }),
    },
    $queryRaw: async () => [{ admin_only_posting: false, mandatory_announcements: false }],
    $executeRaw: async () => 1,
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  } as unknown as PrismaClient
  return { prisma, calls }
}

test('createThreadMessage dispatches only bound agents and lists non-members as pending invites', async () => {
  const { prisma } = makePrisma()

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    content: '@Scout and @Bound please help',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') {
    return
  }

  // Only the channel-bound agent is dispatched.
  assert.deepEqual(
    result.channelAgents.map((a) => a.id),
    ['agent-bound'],
  )

  // The @mentioned non-member agent is surfaced for invitation, not dispatched.
  assert.deepEqual(result.pendingAgentInvites, [{ id: 'agent-scout', name: 'Scout' }])
  assert.ok(!result.channelAgents.some((a) => a.id === 'agent-scout'))
})

test('an organization global agent can be mentioned for an explicit channel invitation', async () => {
  const { prisma, calls } = makePrisma()
  const agentId = '00000000-0000-4000-8000-000000000010'
  const mention = { agentId, type: 'agent' as const }

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    agentMentions: [mention],
    content: '@Project Manager, review this plan',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return

  // A human post lands, but the global agent is neither dispatched nor bound.
  assert.deepEqual(result.channelAgents.map((agent) => agent.id), ['agent-bound'])
  assert.deepEqual(result.pendingAgentInvites, [{ id: agentId, name: 'Project Manager' }])
  assert.ok(!result.channelAgents.some((agent) => agent.id === agentId))
  const created = calls.messageCreates[0] as {
    data: { metadata: { mentions: unknown } }
  }
  assert.deepEqual(created.data.metadata.mentions, {
    agentIds: [agentId],
    agentMentions: [mention],
    broadcast: null,
    userIds: [],
  })
  assert.ok(calls.agentFindManyWhere.every((where) => {
    const query = where as {
      AND?: Array<{ OR?: Array<{ systemManaged?: boolean; teamId?: string }> }>
      agentKind?: string
      deletedAt?: null
      executionMode?: { not: string }
      organizationId?: string
      visibility?: string
    }
    return query.organizationId === 'org-1'
      && query.AND?.[0]?.OR?.some((arm) => arm.systemManaged === true)
      && query.agentKind === 'shared'
      && query.executionMode?.not === 'external_mcp'
      && query.deletedAt === null
      && query.visibility === 'team'
  }))
})

test('generic binding mentions still reject Personal Assistant and external agents', async () => {
  const { prisma, calls } = makePrisma()
  for (const agentId of ['agent-pa', 'agent-external']) {
    const result = await createThreadMessage(prisma, {
      actorContext: MESSAGE_SENDER_CONTEXT,
      agentMentions: [{ agentId, type: 'agent' }],
      content: '@unavailable agent',
      threadId: MESSAGE_THREAD_ID,
      userId: 'user-1',
    })
    assert.deepEqual(result, { kind: 'invalid_agent_mention' }, agentId)
  }
  assert.deepEqual(calls.messageCreates, [], 'ineligible agents must be refused before message side effects')
})

test('createThreadMessage returns no pending invites when no unbound agent is mentioned', async () => {
  const { prisma } = makePrisma()

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    content: 'just talking to @Bound here',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') {
    return
  }
  assert.deepEqual(result.pendingAgentInvites, [])
})

test('a structured mention selects one bound agent when an unbound agent has the same name', async () => {
  const { prisma, calls } = makePrisma()
  const selectedId = '00000000-0000-4000-8000-000000000010'
  const fake = prisma as unknown as {
    agent: { findMany: () => Promise<unknown> }
    thread: { findUnique: () => Promise<unknown> }
  }
  fake.thread.findUnique = async () => ({
    channel: {
      id: MESSAGE_CHANNEL_ID,
      ...ordinaryChannelPolicy,
      agentBindings: [{
        agent: {
          agentKind: 'shared',
          id: selectedId,
          name: 'Web summary',
          role: 'assistant',
          systemPrompt: null,
        },
        principalUserId: null,
      }],
      members: [{ user: { id: 'user-1', displayName: 'User One' } }],
      organizationId: 'org-1',
      systemChannelType: null,
    },
  })
  fake.agent.findMany = async () => {
    throw new Error('an exact bound mention must not scan same-named agents')
  }
  const mention = { agentId: selectedId, type: 'agent' as const }

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    agentMentions: [mention],
    content: '@Web summary are you there?',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return
  assert.deepEqual(result.pendingAgentInvites, [])
  assert.deepEqual(result.channelAgents.map((candidate) => candidate.id), [selectedId])
  const created = calls.messageCreates[0] as {
    data: { metadata: { mentions: unknown } }
  }
  assert.deepEqual(created.data.metadata.mentions, {
    agentIds: [selectedId],
    agentMentions: [mention],
    broadcast: null,
    userIds: [],
  })
})

test('createThreadMessage does not expose a non-owner private agent as a pending invite', async () => {
  const { prisma } = makePrisma()

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    content: '@Secret please help',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return
  assert.deepEqual(result.pendingAgentInvites, [])
})

test('a PA mention is validated by its binding ids and stored as structured metadata', async () => {
  const { prisma, calls } = makePrisma()
  const agentId = '00000000-0000-4000-8000-000000000001'
  const principalUserId = '00000000-0000-4000-8000-000000000002'
  const fake = prisma as unknown as {
    thread: { findUnique: () => Promise<unknown> }
  }
  fake.thread.findUnique = async () => ({
    channel: {
      id: MESSAGE_CHANNEL_ID,
      ...ordinaryChannelPolicy,
      agentBindings: [{
        agent: {
          agentKind: 'personal_assistant',
          id: agentId,
          name: 'Personal Assistant',
          role: 'assistant',
          systemPrompt: null,
        },
        principalUserId,
      }],
      members: [{ user: { id: 'user-1', displayName: 'User One' } }],
      organizationId: 'org-1',
      systemChannelType: null,
    },
  })

  const mention = { agentId, principalUserId, type: 'agent' as const }
  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    agentMentions: [mention],
    content: '@Owner – PA please help',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.equal(result.kind, 'created')
  if (result.kind !== 'created') return
  assert.deepEqual(result.agentMentions, [mention])
  assert.deepEqual(result.channelAgents, [{
    id: agentId,
    name: 'Personal Assistant',
    principalUserId,
    role: 'assistant',
    systemPrompt: null,
  }])
  const created = calls.messageCreates[0] as {
    data: { metadata: { mentions: unknown } }
  }
  assert.deepEqual(created.data.metadata.mentions, {
    agentIds: [],
    agentMentions: [mention],
    broadcast: null,
    userIds: [],
  })
})

test('a stale PA mention is rejected before a message is written', async () => {
  const { prisma } = makePrisma()

  const result = await createThreadMessage(prisma, {
    actorContext: MESSAGE_SENDER_CONTEXT,
    agentMentions: [{
      agentId: '00000000-0000-4000-8000-000000000003',
      principalUserId: '00000000-0000-4000-8000-000000000004',
      type: 'agent',
    }],
    content: '@PA please help',
    threadId: MESSAGE_THREAD_ID,
    userId: 'user-1',
  })

  assert.deepEqual(result, { kind: 'invalid_agent_mention' })
})
