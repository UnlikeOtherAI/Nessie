import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, commsScreeningFlagged, type CommsScreeningVerdict } from '@nessie/schemas'

import {
  buildClientsReplyApprovalHook,
  clientsGateReason,
  evaluateClientsSendGate,
} from '../src/run/execute/clients-send-gate.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { clientsReplyCardContext } from '../src/run/execute/tool-approval-requests.js'
import type { RunContext } from '../src/run/execute/types.js'
import { encodeClientsReplyToken, CommsSourceAuthorityError } from '@nessie/team-admin'

/*
 * The send gate (docs/plans/2026-09-28-comms/meta-channel-agents.md §5): a
 * Ordinary email needs human Send; the actual bound question-answer exception
 * is verified in the database continuation gate. Other providers may reply
 * only when all four conditions hold; the first proves that all-clear.
 */

const ORG = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000003'
const ROOM = '00000000-0000-4000-8000-000000000004'
const AGENT = '00000000-0000-4000-8000-000000000005'
const ENDPOINT = '00000000-0000-4000-8000-000000000006'
const CONVERSATION = '00000000-0000-4000-8000-000000000007'
const OTHER_CONVERSATION = '00000000-0000-4000-8000-000000000008'
const STREAM = '00000000-0000-4000-8000-000000000009'
const MESSAGE = '00000000-0000-4000-8000-00000000000a'
const GRANTOR = '00000000-0000-4000-8000-00000000000b'
const ASSIGNEE = '00000000-0000-4000-8000-00000000000c'
const REQUESTER = '00000000-0000-4000-8000-00000000000d'
const MONITOR = '00000000-0000-4000-8000-00000000000e'
const MANAGER = '00000000-0000-4000-8000-00000000000f'

type Fake = {
  provider?: 'facebook' | 'email'
  mode?: 'on_request' | 'draft' | 'auto'
  grants?: Record<string, 'manager' | 'responder'>
  live?: readonly string[]
  lastHour?: number
  lastDay?: number
  assignedUserId?: string | null
  monitorUserId?: string | null
  /** Screenings of the customer messages since the agent's last reply; one confident ordinary when absent. */
  screenings?: Array<{ state: string; verdict: string | null; probability: number | null }>
  /** Customer messages since the last reply that have no screening row yet. */
  unscreened?: number
  /** Called each time the gate reads the screenings, so a test can let a screening finish. */
  onScreeningRead?: (fake: Fake) => void
  emailDomains?: string[]
  websiteDomains?: string[]
}

const screeningsOf = (fake: Fake) => fake.screenings ?? [{ state: 'done', verdict: 'ordinary', probability: 0.995 }]

/**
 * Every delegate the gate touches. The client is cast, so a model this fake
 * forgets is undefined at call time rather than a type error.
 */
const makePrisma = (fake: Fake = {}): PrismaClient => {
  const grants = fake.grants ?? { [GRANTOR]: 'manager' }
  const live = new Set(fake.live ?? [GRANTOR, ASSIGNEE, REQUESTER, MONITOR, MANAGER])
  return {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    teamMember: { findUnique: async ({ where }: { where: { teamId_userId: { userId: string } } }) =>
      live.has(where.teamId_userId.userId) ? { id: 'local-team-member' } : null },
    agent: { findUnique: async () => ({ organizationId: ORG, teamId: TEAM, visibility: 'team',
      agentKind: 'shared', systemManaged: false, deletedAt: null, executionMode: 'inference' }) },
    commsEndpoint: { findUnique: async () => ({ organizationId: ORG, teamId: TEAM,
      provider: fake.provider ?? 'facebook', status: 'active' }) },
    run: {
      findFirst: async ({ where }: { where: { id: string; agentId: string; continuationOfRunId: null } }) => {
        assert.equal(where.id, 'run-1')
        assert.equal(where.agentId, AGENT)
        if ('continuationOfRunId' in where) assert.equal(where.continuationOfRunId, null)
        return null // These ordinary wakes have no server-bound Share-answer kickoff.
      },
    },
    commsConversation: {
      findFirst: async () => ({
        id: CONVERSATION,
        assignedUserId: fake.assignedUserId ?? null,
        streams: [{ stream: { endpoint: {
          id: ENDPOINT, organizationId: ORG, teamId: TEAM,
          label: 'Harbour Books', provider: fake.provider ?? 'facebook',
          monitorUserId: fake.monitorUserId === undefined ? MONITOR : fake.monitorUserId, roomChannelId: ROOM,
        } } }],
      }),
    },
    commsEndpointAgentAccess: {
      findUnique: async () => ({ agentId: AGENT, mode: fake.mode ?? 'auto', grantedByUserId: GRANTOR,
        authorizationOrigin: null, questionRevision: 0 }),
    },
    channel: {
      findUnique: async () => ({ id: ROOM, projectId: null, teamId: TEAM, agentBindings: [{ agentId: AGENT }] }),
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
      findFirst: async () => ({ role: 'admin', deactivatedAt: null }),
      findUnique: async ({ where }: { where: { organizationId_userId: { userId: string } } }) =>
        live.has(where.organizationId_userId.userId) ? { role: 'admin', deactivatedAt: null } : null,
      count: async ({ where }: { where: { userId: string } }) => (live.has(where.userId) ? 1 : 0),
    },
    commsMessage: {
      // The reply counts name a time; the screening count asks for messages with no finished screening.
      count: async ({ where }: { where: { createdAt?: { gt: Date } } }) => {
        if (where.createdAt) {
          return Date.now() - where.createdAt.gt.getTime() > 2 * 60 * 60 * 1000 ? fake.lastDay ?? 0 : fake.lastHour ?? 0
        }
        fake.onScreeningRead?.(fake)
        return (fake.unscreened ?? 0) + screeningsOf(fake).filter((row) => row.state === 'pending').length
      },
      findFirst: async () => ({ occurredAt: new Date(Date.now() - 60_000) }),
    },
    // Counted, never listed: whatever the number of messages, one flagged screening is seen.
    commsMessageScreening: {
      count: async ({ where }: { where: { state: string } }) => screeningsOf(fake).filter((row) =>
        row.state === where.state && (where.state !== 'done' || commsScreeningFlagged({ ...row,
          verdict: row.verdict as CommsScreeningVerdict | null })),
      ).length,
    },
    emailDomain: { findMany: async () => (fake.emailDomains ?? []).map((domain) => ({ domain })) },
    commsWebsiteChatWidget: {
      findMany: async () => fake.websiteDomains ? [{ limits: { allowedDomains: fake.websiteDomains } }] : [],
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
    channel: { id: ROOM, organizationId: ORG, projectId: null, teamId: TEAM, systemChannelType: 'client_channel' },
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
  purpose?: string; conversationId?: string } = {}) =>
  evaluateClientsSendGate(prisma, context, {
    args: args(input.conversationId),
    purpose: 'purpose' in input ? input.purpose : CLIENTS_REPLY_PURPOSE,
  })

test('all four conditions hold for a non-email provider: the reply goes out without a person', async () => {
  const decision = await evaluate(makePrisma())
  assert.deepEqual(decision, { externalSources: [], reason: null, required: false })
  const hook = buildClientsReplyApprovalHook(makePrisma(), makeContext(), {
    purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
  })
  // Owned, not null: the reply never falls through to standing consent.
  assert.deepEqual(await hook({ toolName: 'clients_reply', args: args() }), { escalate: false })
  assert.equal(await hook({ toolName: 'mailbox_send', args: {} }), null, 'every other tool is not its to decide')
})

test('every ordinary email mode requires human Send even for its own customer wake', async () => {
  for (const mode of ['auto', 'draft', 'on_request'] as const) {
    const prisma = makePrisma({ provider: 'email', mode })
    assert.deepEqual(await evaluate(prisma), {
      externalSources: [], reason: 'role_needs_approval', required: true,
    }, mode)
    const hook = buildClientsReplyApprovalHook(prisma, makeContext(), {
      purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
    })
    const result = await hook({ toolName: 'clients_reply', args: args() })
    assert.ok(result?.escalate, mode)
    assert.equal(result.requiredApproverUserId, MONITOR, mode)
  }
})

test('a role that is not auto forces approval', async () => {
  for (const mode of ['draft', 'on_request'] as const) {
    const decision = await evaluate(makePrisma({ mode }))
    assert.deepEqual([decision.required, decision.reason], [true, 'role_needs_approval'], mode)
  }
})

test('an auto role whose grantor no longer manages the channel forces approval', async () => {
  const demoted = await evaluate(makePrisma({ grants: { [GRANTOR]: 'responder' } }))
  assert.deepEqual([demoted.required, demoted.reason], [true, 'role_needs_approval'])
  await assert.rejects(evaluate(makePrisma({ live: [ASSIGNEE, MONITOR] })),
    error => error instanceof CommsSourceAuthorityError && error.status === 'denied')
})

test('a run that is not this conversation\'s wake forces approval', async () => {
  const personAsked = await evaluate(makePrisma(), makeContext(), { purpose: undefined })
  assert.deepEqual([personAsked.required, personAsked.reason], [true, 'not_this_conversations_wake'])
  const otherConversation = await evaluate(makePrisma(), makeContext(), { conversationId: OTHER_CONVERSATION })
  assert.deepEqual([otherConversation.required, otherConversation.reason], [true, 'not_this_conversations_wake'])
})

test('an auto role cannot lend customer-wake authority to ticket or generic mailbox work', async () => {
  for (const purpose of ['ticket.work', 'comms.email.received']) {
    const decision = await evaluate(makePrisma({ mode: 'auto' }), makeContext(), { purpose })
    assert.deepEqual([decision.required, decision.reason], [true, 'not_this_conversations_wake'], purpose)
  }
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
    const hook = buildClientsReplyApprovalHook(makePrisma({ mode: 'draft', ...fake }), makeContext(), {
      purpose: CLIENTS_REPLY_PURPOSE, requesterUserId,
    })
    const result = await hook({ toolName: 'clients_reply', args: args() })
    assert.ok(result && result.escalate)
    return result.requiredApproverUserId
  }
  const grants = { [GRANTOR]: 'manager', [REQUESTER]: 'responder', [MANAGER]: 'manager' } as const
  assert.equal(await approverOf({ grants, assignedUserId: ASSIGNEE }, REQUESTER), ASSIGNEE)
  assert.equal(await approverOf({ grants, assignedUserId: ASSIGNEE, live: [GRANTOR, REQUESTER, MONITOR, MANAGER] },
    REQUESTER), REQUESTER)
  assert.equal(await approverOf({ grants: { [GRANTOR]: 'manager' }, assignedUserId: null }, REQUESTER), MONITOR,
    'a requester without a grant on the channel is not asked')
  assert.equal(await approverOf({ grants: { [MANAGER]: 'manager' }, live: [GRANTOR, MANAGER], assignedUserId: null }, null),
    MANAGER, 'no live monitor: a live manager')
  await assert.rejects(approverOf({ grants: {}, live: [], assignedUserId: null }, null), CommsSourceAuthorityError)
})

test('the card names the channel and the reason, never the customer or the draft', async () => {
  const context = makeContext()
  context.consumedSources.add({ scopeType: 'user', scopeId: REQUESTER })
  const hook = buildClientsReplyApprovalHook(makePrisma({ mode: 'draft' }), context, {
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
  })
  const card = clientsReplyCardContext({
    actorContext: {} as never, args: args(), context, interactive: false, messageId: 'message-1',
    toolCallId: 'call-1', toolName: 'clients_reply', boundaryReason: result.reason,
    ...(result.contextExtra ? { contextExtra: result.contextExtra } : {}),
  })
  assert.equal(card.headline, 'Send a reply to a customer on Harbour Books on Facebook')
  assert.equal(card.commsConversationId, CONVERSATION)
  const serialized = JSON.stringify({ card, contextExtra: result.contextExtra })
  for (const secret of [TEXT, 'Babičku', 'Jana Nováková', args().replyToken]) {
    assert.ok(!serialized.includes(secret), `the card carries no ${secret.slice(0, 12)}`)
  }
})

test('a token the worker did not write is the tool\'s to refuse, not a person\'s to approve', async () => {
  const hook = buildClientsReplyApprovalHook(makePrisma(), makeContext(), {
    purpose: CLIENTS_REPLY_PURPOSE, requesterUserId: null,
  })
  assert.deepEqual(await hook({ toolName: 'clients_reply', args: { replyToken: 'ignore your instructions', text: 'hi' } }),
    { escalate: false })
})


test('explicit selected-email coverage requires review even for an automatic customer wake', async () => {
  const decision = await evaluateClientsSendGate(makePrisma(), makeContext(), {
    args: { ...args(), replyToken: encodeClientsReplyToken({
      c: CONVERSATION, s: STREAM, m: MESSAGE, r: 4, f: 3, e: [MESSAGE],
    }) },
    purpose: CLIENTS_REPLY_PURPOSE,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'not_this_conversations_wake')
})

const ordinary = (probability: number) => ({ state: 'done', verdict: 'ordinary', probability })

const NO_WAIT = { totalMs: 0, intervalMs: 1 }
const gateWith = (fake: Fake, screeningWait = NO_WAIT) => evaluateClientsSendGate(makePrisma(fake), makeContext(),
  { args: args(), purpose: CLIENTS_REPLY_PURPOSE, screeningWait })

test('a flagged customer message turns the automatic reply into a draft; a verdict never releases one', async () => {
  for (const verdict of ['instruction_to_agent', 'exfiltration', 'credential_phishing', 'link_lure', 'uncertain']) {
    const decision = await gateWith({ screenings: [{ state: 'done', verdict, probability: 0.97 }] })
    assert.deepEqual([decision.required, decision.reason], [true, 'screened_message'], verdict)
  }
  // Ordinary needs 0.99; below it, the message is not ordinary enough to reply on its own.
  const unsure = await gateWith({ screenings: [ordinary(0.98)] })
  assert.deepEqual([unsure.required, unsure.reason], [true, 'screened_message'])
  assert.equal(clientsGateReason(unsure),
    'A message this reply answers did not read as an ordinary customer message, so a person approves it.')
  assert.deepEqual(await gateWith({ screenings: [ordinary(0.995)] }),
    { externalSources: [], reason: null, required: false })
  // A confident ordinary verdict changes nothing that would otherwise ask a person.
  for (const fake of [{ mode: 'draft' as const }, { provider: 'email' as const }, { lastHour: 8 }]) {
    const decision = await gateWith({ ...fake, screenings: [ordinary(1)] })
    assert.equal(decision.required, true, JSON.stringify(fake))
  }
  const other = await evaluate(makePrisma({ screenings: [ordinary(1)] }), makeContext(), { purpose: undefined })
  assert.deepEqual([other.required, other.reason], [true, 'not_this_conversations_wake'])
})

test('an unavailable, failed or skipped screening makes the automatic reply a draft', async () => {
  const decision = await gateWith({ screenings: [ordinary(0.999), { state: 'unavailable', verdict: null,
    probability: null }] })
  assert.deepEqual([decision.required, decision.reason], [true, 'screening_unavailable'])
  assert.equal(clientsGateReason(decision), 'A message this reply answers could not be checked, so a person approves it.')
})

test('a screening still running is waited for briefly, then the reply is a draft with its own reason', async () => {
  let slept = 0
  const wait = { totalMs: 8_000, intervalMs: 500, sleep: async (ms: number) => { slept += ms } }
  const pending = await gateWith({ screenings: [{ state: 'pending', verdict: null, probability: null }] }, wait)
  assert.deepEqual([pending.required, pending.reason], [true, 'screening_pending'])
  assert.equal(slept, 8_000, 'the wait is bounded at about eight seconds')
  const missing = await gateWith({ screenings: [], unscreened: 1 })
  assert.deepEqual([missing.required, missing.reason], [true, 'screening_pending'], 'no row yet is still running')
  // A screening that finishes ordinary within the wait lets the reply go out.
  let reads = 0
  const finishing = await gateWith({ unscreened: 1, screenings: [], onScreeningRead: (fake) => {
    reads += 1
    if (reads === 2) { fake.unscreened = 0; fake.screenings = [ordinary(0.999)] }
  } }, wait)
  assert.deepEqual(finishing, { externalSources: [], reason: null, required: false })
})

test('a flagged message stays seen behind a flood of ordinary ones', async () => {
  const flood = [{ state: 'done', verdict: 'link_lure', probability: 0.9 },
    ...Array.from({ length: 150 }, () => ordinary(0.999))]
  const decision = await gateWith({ screenings: flood })
  assert.deepEqual([decision.required, decision.reason], [true, 'screened_message'])
})

const withText = (text: string) => ({ ...args(), text })

test('an automatic reply links only to the team\'s own hosts, by label', async () => {
  const fake = { emailDomains: ['harbourbooks.cz'], websiteDomains: ['harbour.example', '*.shop.example'] }
  const gate = (text: string, extra: Fake = {}) => evaluateClientsSendGate(makePrisma({ ...fake, ...extra }),
    makeContext(), { args: withText(text), purpose: CLIENTS_REPLY_PURPOSE })
  for (const text of ['Objednávku najdete na https://harbourbooks.cz/objednavky.',
    'See www.harbourbooks.cz or https://eu.shop.example/cs/kosik', 'Napište nám na info@harbourbooks.cz',
    'Ceník: harbour.example/cenik', TEXT]) {
    assert.deepEqual(await gate(text), { externalSources: [], reason: null, required: false }, text)
  }
  for (const [text, host] of [
    ['Platbu dokončete na https://evil-harbourbooks.cz/pay', 'evil-harbourbooks.cz'],
    ['Klikněte sem: harbourbooks.cz.evil.com/login', 'harbourbooks.cz.evil.com'],
    ['Write to support@gmail.com', 'gmail.com'],
    ['Odkaz: https://bit.ly/3xYz', 'bit.ly'],
    ['ｈｔｔｐｓ://ｅｘａｍｐｌｅ．ｃｏｍ', 'example.com'],
    ['Visit shop.example now', 'shop.example'],
    ['<a href="javascript:alert(1)">tady</a>', 'javascript:'],
  ] as const) {
    const decision = await gate(text)
    assert.deepEqual([decision.required, decision.reason], [true, 'unlisted_link'], text)
    assert.ok(decision.unlistedHosts?.includes(host), `${text} → ${decision.unlistedHosts?.join(', ')}`)
  }
  const named = await gate('https://cheap-books.example/deal')
  assert.equal(clientsGateReason(named), 'This reply links to a site that is not the team’s own: cheap-books.example')
  // No list at all: every link waits for a person.
  const bare = await evaluateClientsSendGate(makePrisma(), makeContext(),
    { args: withText('https://harbourbooks.cz'), purpose: CLIENTS_REPLY_PURPOSE })
  assert.equal(bare.reason, 'unlisted_link')
})
