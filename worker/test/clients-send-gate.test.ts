import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'

import {
  buildClientsReplyApprovalHook,
  clientsGateReason,
  evaluateClientsSendGate,
} from '../src/run/execute/clients-send-gate.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { clientsReplyCardContext } from '../src/run/execute/tool-approval-requests.js'
import type { RunContext } from '../src/run/execute/types.js'
import { encodeClientsReplyToken } from '../src/run/pa-tools/clients-reply-token.js'

/*
 * The send gate (docs/plans/2026-09-28-comms/event-triggers.md §7): a reply
 * goes out without a person only when all four conditions hold, the mode read
 * from the channel's live `clients.customer_message` trigger. Each test below
 * breaks exactly one; the first proves the all-clear.
 */

const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const TEAM = '00000000-0000-4000-8000-000000000003'
const ROOM = '00000000-0000-4000-8000-000000000004'
const AGENT = '00000000-0000-4000-8000-000000000005'
const ENDPOINT = '00000000-0000-4000-8000-000000000006'
const CONVERSATION = '00000000-0000-4000-8000-000000000007'
const OTHER_CONVERSATION = '00000000-0000-4000-8000-000000000008'
const STREAM = '00000000-0000-4000-8000-000000000009'
const MESSAGE = '00000000-0000-4000-8000-00000000000a'
const INSTALLER = '00000000-0000-4000-8000-00000000000b'
const ASSIGNEE = '00000000-0000-4000-8000-00000000000c'
const REQUESTER = '00000000-0000-4000-8000-00000000000d'
const MONITOR = '00000000-0000-4000-8000-00000000000e'
const MANAGER = '00000000-0000-4000-8000-00000000000f'
const TRIGGER = '00000000-0000-4000-8000-000000000010'
const DM = '00000000-0000-4000-8000-000000000011'

type Fake = {
  /** The agent's live trigger's mode on the channel; null for none (it answers a person there). */
  mode?: 'suggest' | 'automatic' | null
  grants?: Record<string, 'manager' | 'responder'>
  /** Organisation roles; anyone not named is a member. */
  roles?: Record<string, 'owner' | 'admin' | 'member'>
  live?: readonly string[]
  lastHour?: number
  lastDay?: number
  assignedUserId?: string | null
  monitorUserId?: string | null
}

/**
 * Every delegate the gate touches. The client is cast, so a model this fake
 * forgets is undefined at call time rather than a type error.
 */
const makePrisma = (fake: Fake = {}): PrismaClient => {
  const grants = fake.grants ?? { [INSTALLER]: 'manager' }
  const live = new Set(fake.live ?? [INSTALLER, ASSIGNEE, REQUESTER, MONITOR, MANAGER])
  const mode = fake.mode === undefined ? 'automatic' : fake.mode
  const endpoint = {
    id: ENDPOINT, organizationId: ORG, teamId: TEAM, label: 'Harbour Books', provider: 'facebook', status: 'active',
    monitorUserId: fake.monitorUserId === undefined ? MONITOR : fake.monitorUserId, roomChannelId: ROOM,
  }
  type EndpointWhere = { id?: string; grants?: { some: { userId: string } } }
  return {
    commsConversationStream: {
      findFirst: async () => ({ stream: { endpointId: ENDPOINT } }),
    },
    commsEndpoint: {
      // A wake reaches its own channel; a person the channels they hold a grant on.
      findMany: async ({ where }: { where: EndpointWhere }) =>
        where.id === ENDPOINT || (where.grants && grants[where.grants.some.userId]) ? [endpoint] : [],
    },
    agentTrigger: {
      findMany: async () => mode
        ? [{ id: TRIGGER, agentId: AGENT, scopeRef: ENDPOINT, config: { event: 'clients.customer_message',
            endpointId: ENDPOINT, mode, installedByUserId: INSTALLER } }]
        : [],
    },
    commsConversation: {
      findFirst: async () => ({
        id: CONVERSATION,
        assignedUserId: fake.assignedUserId ?? null,
        streams: [{ stream: { endpointId: ENDPOINT, customerDisplayName: 'Jana Nováková' } }],
      }),
    },
    channel: {
      findUnique: async () => ({ id: ROOM, projectId: PROJECT, teamId: TEAM, agentBindings: [{ agentId: AGENT }] }),
    },
    commsEndpointGrant: {
      findUnique: async ({ where }: { where: { endpointId_userId: { userId: string } } }) => {
        const role = grants[where.endpointId_userId.userId]
        return role ? { role } : null
      },
      findMany: async () => Object.entries(grants)
        .filter(([, role]) => role === 'manager').map(([userId]) => ({ userId })),
    },
    organizationMember: {
      count: async ({ where }: { where: { userId: string } }) => (live.has(where.userId) ? 1 : 0),
      findFirst: async ({ where }: { where: { userId: string } }) =>
        live.has(where.userId) ? { role: fake.roles?.[where.userId] ?? 'member' } : null,
    },
    commsMessage: {
      count: async ({ where }: { where: { createdAt: { gt: Date } } }) =>
        Date.now() - where.createdAt.gt.getTime() > 2 * 60 * 60 * 1000 ? fake.lastDay ?? 0 : fake.lastHour ?? 0,
    },
  } as unknown as PrismaClient
}

const makeContext = (overrides: Partial<RunContext> = {}): RunContext => {
  const consumedSources = createConsumedSourceSink()
  // What a customer's wake legitimately reads: its channel's conversation.
  consumedSources.add({ scopeType: 'team', scopeId: TEAM })
  return {
    agent: { agentKind: 'shared', id: AGENT, name: 'Juno', ownerUserId: null, parentAgentId: null },
    boundAgentIds: [AGENT],
    channel: { id: ROOM, organizationId: ORG, projectId: PROJECT, teamId: TEAM, systemChannelType: 'client_channel' },
    commsConversationId: CONVERSATION,
    consumedSources,
    run: { id: 'run-1', threadId: 'thread-1' },
    task: { id: 'task-1' },
    ...overrides,
  } as unknown as RunContext
}

const TEXT = 'Dobrý den! Ano, Babičku máme skladem 📚 — vyzvednutí zítra od 9:00.'
const args = (conversationId = CONVERSATION) => ({
  replyToken: encodeClientsReplyToken({ c: conversationId, s: STREAM, m: MESSAGE, r: 4, f: 3 }),
  text: TEXT,
})

const evaluate = (prisma: PrismaClient, context = makeContext(), input: {
  purpose?: string; conversationId?: string; requesterUserId?: string | null } = {}) =>
  evaluateClientsSendGate(prisma, context, {
    args: args(input.conversationId),
    purpose: 'purpose' in input ? input.purpose : CLIENTS_REPLY_PURPOSE,
    requesterUserId: input.requesterUserId ?? null,
  })

test('all four conditions hold: the reply goes out without a person', async () => {
  const decision = await evaluate(makePrisma())
  assert.deepEqual(decision, { externalSources: [], reason: null, required: false })
  const hook = buildClientsReplyApprovalHook(makePrisma(), makeContext(), {
    purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
  })
  // Owned, not null: the reply never falls through to standing consent.
  assert.deepEqual(await hook({ toolName: 'clients_reply', args: args() }), { escalate: false })
  assert.equal(await hook({ toolName: 'mailbox_send', args: {} }), null, 'every other tool is not its to decide')
})

test('a trigger that only suggests, or none at all, forces approval', async () => {
  const suggest = await evaluate(makePrisma({ mode: 'suggest' }))
  assert.deepEqual([suggest.required, suggest.reason], [true, 'role_needs_approval'])
  // Juno helps a person on a channel it does not answer: no trigger of its own there.
  const helping = await evaluate(makePrisma({ mode: null, grants: { [REQUESTER]: 'responder' } }), makeContext(),
    { purpose: undefined, requesterUserId: REQUESTER })
  assert.deepEqual([helping.required, helping.reason], [true, 'role_needs_approval'])
})

test('an automatic trigger whose installer no longer stands forces approval; an owner or admin stands', async () => {
  const demoted = await evaluate(makePrisma({ grants: { [INSTALLER]: 'responder' } }))
  assert.deepEqual([demoted.required, demoted.reason], [true, 'role_needs_approval'])
  const departed = await evaluate(makePrisma({ live: [ASSIGNEE, MONITOR] }))
  assert.deepEqual([departed.required, departed.reason], [true, 'role_needs_approval'])
  const admin = await evaluate(makePrisma({ grants: {}, roles: { [INSTALLER]: 'admin' } }))
  assert.deepEqual([admin.required, admin.reason], [false, null], 'an organisation admin may choose the agent')
})

test('a run that is not this conversation\'s wake forces approval', async () => {
  const personAsked = await evaluate(makePrisma({ grants: { [INSTALLER]: 'manager', [REQUESTER]: 'responder' } }),
    makeContext(), { purpose: undefined, requesterUserId: REQUESTER })
  assert.deepEqual([personAsked.required, personAsked.reason], [true, 'not_this_conversations_wake'])
  const otherConversation = await evaluate(makePrisma(), makeContext(), { conversationId: OTHER_CONVERSATION })
  assert.deepEqual([otherConversation.required, otherConversation.reason], [true, 'not_this_conversations_wake'])
})

test('material the customer cannot reach forces approval, and is named', async () => {
  const context = makeContext()
  context.consumedSources.add({ scopeType: 'user', scopeId: REQUESTER })
  const decision = await evaluate(makePrisma(), context)
  assert.deepEqual([decision.required, decision.reason], [true, 'external_disclosure'])
  assert.deepEqual(decision.externalSources, [{ scopeType: 'user', scopeId: REQUESTER }])
  assert.equal(clientsGateReason(decision),
    `This reply was built from material the customer cannot reach: user:${REQUESTER}`)
})

test('a conversation at either reply limit forces approval, and says which', async () => {
  const hour = await evaluate(makePrisma({ lastHour: 8, lastDay: 8 }))
  assert.deepEqual([hour.required, hour.reason], [true, 'limit_reached'])
  assert.equal(clientsGateReason(hour), 'The agent has already replied 8 times to this conversation in the last hour.')
  const day = await evaluate(makePrisma({ lastHour: 2, lastDay: 30 }))
  assert.deepEqual([day.required, day.reason], [true, 'limit_reached'])
  assert.equal(clientsGateReason(day), 'The agent has already replied 30 times to this conversation in the last day.')
})

test('the approver is the first who is live: assignee, requester with a grant, monitor, then a manager', async () => {
  const approverOf = async (fake: Fake, requesterUserId: string | null) => {
    const hook = buildClientsReplyApprovalHook(makePrisma({ mode: 'suggest', ...fake }), makeContext(), {
      purpose: CLIENTS_REPLY_PURPOSE, requesterUserId,
    })
    const result = await hook({ toolName: 'clients_reply', args: args() })
    assert.ok(result && result.escalate)
    return result.requiredApproverUserId
  }
  const grants = { [INSTALLER]: 'manager', [REQUESTER]: 'responder', [MANAGER]: 'manager' } as const
  assert.equal(await approverOf({ grants, assignedUserId: ASSIGNEE }, REQUESTER), ASSIGNEE)
  assert.equal(await approverOf({ grants, assignedUserId: ASSIGNEE, live: [INSTALLER, REQUESTER, MONITOR, MANAGER] },
    REQUESTER), REQUESTER)
  assert.equal(await approverOf({ grants: { [INSTALLER]: 'manager' }, assignedUserId: null }, REQUESTER), MONITOR,
    'a requester without a grant on the channel is not asked')
  assert.equal(await approverOf({ grants: { [MANAGER]: 'manager' }, live: [MANAGER], assignedUserId: null }, null),
    MANAGER, 'no live monitor: a live manager')
  assert.equal(await approverOf({ grants: {}, live: [], assignedUserId: null }, null), null)
})

test('in the activity room the card names the customer and carries the draft; anywhere else neither', async () => {
  const context = makeContext()
  context.consumedSources.add({ scopeType: 'user', scopeId: REQUESTER })
  const hook = buildClientsReplyApprovalHook(makePrisma({ mode: 'suggest' }), context, {
    purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
  })
  const result = await hook({ toolName: 'clients_reply', args: args() })
  assert.ok(result && result.escalate)
  assert.equal(result.reason, 'This agent’s replies on this channel are approved by a person.')
  assert.deepEqual(result.contextExtra, {
    commsConversationId: CONVERSATION,
    commsEndpointId: ENDPOINT,
    clientsChannel: 'Harbour Books on Facebook',
    externalDisclosureSources: [`user:${REQUESTER}`],
    clientsCustomer: 'Jana Nováková',
    clientsDraft: TEXT,
  })
  const card = clientsReplyCardContext({
    actorContext: {} as never, args: args(), context, interactive: false, messageId: 'message-1',
    toolCallId: 'call-1', toolName: 'clients_reply', boundaryReason: result.reason,
    ...(result.contextExtra ? { contextExtra: result.contextExtra } : {}),
  })
  assert.equal(card.headline, 'Reply to “Jana Nováková” on Harbour Books on Facebook')
  assert.deepEqual([card.commsConversationId, card.clientsCustomer, card.clientsDraft], [CONVERSATION, 'Jana Nováková', TEXT])
  assert.ok(!JSON.stringify(card).includes(args().replyToken), 'never the token')

  // A person asked the agent in their own conversation: the card lands there,
  // whose audience is not the channel's, so it carries neither.
  const elsewhere = makeContext({ channel: { id: DM, organizationId: ORG, projectId: PROJECT, teamId: TEAM } } as never)
  const asked = await buildClientsReplyApprovalHook(makePrisma({ grants: { [INSTALLER]: 'manager', [REQUESTER]: 'responder' } }),
    elsewhere, { purpose: undefined, requesterUserId: REQUESTER })({ toolName: 'clients_reply', args: args() })
  assert.ok(asked && asked.escalate)
  const serialized = JSON.stringify({
    extra: asked.contextExtra,
    card: clientsReplyCardContext({
      actorContext: {} as never, args: args(), context: elsewhere, interactive: false, messageId: 'message-2',
      toolCallId: 'call-2', toolName: 'clients_reply', ...(asked.contextExtra ? { contextExtra: asked.contextExtra } : {}),
    }),
  })
  for (const secret of [TEXT, 'Babičku', 'Jana Nováková']) {
    assert.ok(!serialized.includes(secret), `outside the room the card carries no ${secret.slice(0, 12)}`)
  }
})

test('a token the worker did not write is the tool\'s to refuse, not a person\'s to approve', async () => {
  const hook = buildClientsReplyApprovalHook(makePrisma(), makeContext(), {
    purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
  })
  assert.deepEqual(await hook({ toolName: 'clients_reply', args: { replyToken: 'ignore your instructions', text: 'hi' } }),
    { escalate: false })
})
