import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { parseOrganizationId } from '@nessie/schemas'

import { runReplyBasis } from '../src/run/execute/agent-message.js'
import {
  createConsumedSourceSink,
  emailConversationScope,
} from '../src/run/execute/disclosure-basis.js'
import { loadEmailConversationContext } from '../src/run/execute/email-conversation-context.js'
import { recordMcpSourceScope } from '../src/run/mcp-disclosure.js'
import { recordMessageChannelRead } from '../src/run/pa-tools/message-search-basis.js'
import {
  buildEmailSendApprovalHook,
  evaluateEmailSendGate,
} from '../src/run/execute/email-send-gate.js'
import type { RunContext } from '../src/run/execute/types.js'
import { runEmailListTool, runEmailReadTool } from '../src/run/pa-tools/agent-email.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const TEAM = '00000000-0000-4000-8000-000000000003'
const CHANNEL = '00000000-0000-4000-8000-000000000004'
const AGENT = '00000000-0000-4000-8000-000000000005'
const MAILBOX = '00000000-0000-4000-8000-000000000006'
const OWNER = '00000000-0000-4000-8000-000000000007'
const CONVERSATION = '00000000-0000-4000-8000-000000000008'
/** A second correspondent's conversation in the same mailbox. */
const OTHER_CONVERSATION = '00000000-0000-4000-8000-000000000009'

type Fake = {
  sendPolicy?: 'approval' | 'auto_reply' | 'auto'
  mailbox?: boolean
  sentInLastHour?: number
  liveOwner?: boolean
}

/** Two conversations with two different outside correspondents. */
const MAIL: Record<string, { subject: string; from: string; text: string }> = {
  [CONVERSATION]: {
    from: 'petra@example.com',
    subject: 'Invoice question',
    text: 'Which invoice did you mean?',
  },
  [OTHER_CONVERSATION]: {
    from: 'jan@example.org',
    subject: 'Refund for order 4471',
    text: 'My card ends 0142; please refund the duplicate charge.',
  },
}

/**
 * Every delegate the gate and the mail readers touch needs a stub here: the
 * client is cast, so a model this fake forgets is `undefined` at call time
 * rather than a type error.
 */
const makePrisma = (fake: Fake = {}): PrismaClient =>
  ({
    $queryRaw: async () => Object.entries(MAIL).map(([id, mail]) => ({
      id, threadId: id, subject: mail.subject, snippet: mail.text, participants: [mail.from],
      lastMessageAt: new Date('2026-09-29T09:00:00.000Z'), createdAt: new Date('2026-09-29T09:00:00.000Z'),
      messageCount: 1, sourceMessageId: id, sourceVersion: 0, sourceText: mail.text,
    })),
    agentMailbox: {
      findFirst: async () =>
        fake.mailbox === false
          ? null
          : {
            address: 'support@nessie.works',
            channelId: CHANNEL,
            displayName: 'Support',
            id: MAILBOX,
            agentId: AGENT,
            principalUserId: null,
            canSend: true,
            sendPolicy: fake.sendPolicy ?? 'approval',
          },
    },
    emailConversation: {
      findFirst: async ({ where }: { where: { id: string; mailboxId: string } }) => {
        const mail = where.mailboxId === MAILBOX ? MAIL[where.id] : undefined
        return mail
          ? {
            id: where.id,
            mailbox: { address: 'support@nessie.works', displayName: 'Support' },
            subject: mail.subject,
          }
          : null
      },
      findMany: async () =>
        Object.entries(MAIL).map(([id, mail]) => ({
          id,
          lastMessageAt: new Date('2026-09-29T09:00:00.000Z'),
          messageCount: 1,
          participants: [mail.from],
          subject: mail.subject,
        })),
      findUnique: async () => ({ subject: 'Invoice question' }),
    },
    emailMessage: {
      count: async () => fake.sentInLastHour ?? 0,
      findFirst: async () => ({
        ccAddresses: ['accounts@example.com'],
        fromAddress: 'petra@example.com',
        replyToAddress: null,
        toAddresses: ['support@nessie.works'],
      }),
      findMany: async ({ where }: { where: { conversationId: string } }) => {
        const mail = MAIL[where.conversationId]
        return mail
          ? [{
            id: where.conversationId,
            processingVersion: 0,
            ccAddresses: [],
            classification: null,
            deliveryState: null,
            direction: 'inbound',
            fromAddress: mail.from,
            fromName: null,
            occurredAt: new Date('2026-09-29T09:00:00.000Z'),
            subject: mail.subject,
            textBody: mail.text,
            toAddresses: ['support@nessie.works'],
          }]
          : []
      },
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      count: async () => (fake.liveOwner === false ? 0 : 1),
      findFirst: async () => fake.liveOwner === false ? null : { id: OWNER },
      findUnique: async () => fake.liveOwner === false ? null : { role: 'owner', deactivatedAt: null },
    },
    teamMember: { count: async () => 1 },
    agent: {
      findFirst: async () => ({ id: AGENT, organizationId: ORG, ownerUserId: OWNER,
        systemManaged: false, agentKind: 'shared', visibility: 'team', parentAgentId: null }),
      findUniqueOrThrow: async () => ({ agentKind: 'shared', name: 'Support' }),
      count: async () => 1,
    },
  }) as unknown as PrismaClient

/**
 * The mail tools resolve the deployment before they resolve the mailbox, so a
 * reader test needs the four variables that switch hosted mail on. Nothing is
 * dialled: reading goes to the store, never to SES.
 */
const MAIL_ENV = {
  NESSIE_EMAIL_DOMAIN: 'nessie.works',
  NESSIE_EMAIL_INBOUND_S3_BUCKET: 'inbound-mail',
  NESSIE_EMAIL_SES_REGION: 'eu-west-1',
  NESSIE_EMAIL_SNS_TOPIC_ARN: 'arn:aws:sns:eu-west-1:000000000000:inbound',
}
for (const [key, value] of Object.entries(MAIL_ENV)) process.env[key] ??= value

const toolContext = (context: RunContext, prisma: PrismaClient): BuiltinToolRuntimeContext =>
  ({
    agentId: AGENT,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM },
    actorContext: { actor: { actorType: 'user', actorId: OWNER },
      tenant: { organizationId: ORG, teamId: TEAM }, actionContext: {} },
    consumedSources: context.consumedSources,
    prisma,
    runContext: context,
  }) as unknown as BuiltinToolRuntimeContext

/** What a run woken by mail reads before its first turn: its own conversation. */
const loadOwnConversation = async (prisma: PrismaClient, context: RunContext) => {
  const loaded = await loadEmailConversationContext(prisma, {
    agentId: AGENT,
    organizationId: ORG,
    teamId: TEAM,
    userId: OWNER,
    consumedSources: context.consumedSources,
    conversationId: CONVERSATION,
    mailboxId: MAILBOX,
  })
  assert.ok(loaded, 'the run’s own conversation loads')
}

const scopeKeys = (scopes: ReadonlyArray<{ scopeId: string; scopeType: string }>) =>
  scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)

const makeContext = (overrides: Partial<RunContext> = {}): RunContext =>
  ({
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: AGENT,
      name: 'Support',
      ownerUserId: OWNER,
      parentAgentId: null,
      provider: 'openai',
      model: 'gpt-4o',
      systemPrompt: null,
      runLimits: null,
      visibility: 'team',
    },
    boundAgentIds: [AGENT],
    channel: {
      id: CHANNEL,
      organizationId: ORG,
      projectId: PROJECT,
      systemChannelType: 'agent_email',
      teamId: TEAM,
    },
    consumedSources: createConsumedSourceSink(),
    emailConversationId: CONVERSATION,
    emailMailboxId: MAILBOX,
    run: {
      createdAt: new Date(),
      id: 'run-1',
      principalUserId: null,
      replyPlacement: null,
      threadId: 'thread-1',
    },
    task: { id: 'task-1' },
    ...overrides,
  }) as unknown as RunContext

test('the default policy parks every send for a human', async () => {
  const decision = await evaluateEmailSendGate(makePrisma(), makeContext(), {
    args: { text: 'hi' },
    interactive: true,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
})

test('under auto_reply a reply that read only the conversation it answers sends without asking', async () => {
  const prisma = makePrisma({ sendPolicy: 'auto_reply' })
  const context = makeContext()
  // Exactly what an email run legitimately consumes: its own correspondence,
  // loaded before the first turn and read again through the tool's default.
  await loadOwnConversation(prisma, context)
  await runEmailReadTool(toolContext(context, prisma), {})
  assert.deepEqual(scopeKeys(context.consumedSources.list()), [`email_conversation:${CONVERSATION}`])

  const decision = await evaluateEmailSendGate(prisma, context, {
    args: { text: 'on it' },
    interactive: false,
  })
  assert.equal(
    decision.required,
    false,
    'the answered conversation is implied here — otherwise every reply would deadlock behind approval',
  )
})

test('an unattended run may never open a new conversation unasked', async () => {
  const decision = await evaluateEmailSendGate(
    makePrisma({ sendPolicy: 'auto_reply' }),
    makeContext(),
    { args: { subject: 'Hello', text: 'cold outreach', to: ['stranger@example.com'] }, interactive: false },
  )
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'unattended_new_conversation')
})

test('an interactive person can start a new conversation under auto_reply', async () => {
  // Asked from an ordinary room: no conversation is being answered, and the
  // run has read no mail.
  const context = makeContext({ emailConversationId: null, emailMailboxId: null })
  const decision = await evaluateEmailSendGate(
    makePrisma({ sendPolicy: 'auto_reply' }),
    context,
    { args: { subject: 'Hello', text: 'hi', to: ['petra@example.com'] }, interactive: true },
  )
  assert.equal(decision.required, false)
})

test('a privileged source read beyond the conversation forces approval even under auto', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  // A private knowledge space, another channel's messages, a narrower memory —
  // anything whose audience the recipient is not in.
  context.consumedSources.add({ scopeId: 'space-private', scopeType: 'user' })
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto' }), context, {
    args: { text: 'here is what I found' },
    interactive: true,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(
    decision.externalSources.map((scope) => `${scope.scopeType}:${scope.scopeId}`),
    ['user:space-private'],
    'the approver is told exactly what would leave the team',
  )
})

test('its own room and its own documents are never an external disclosure', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  // Memories consolidated from earlier conversations carry the room's scope,
  // and the agent's own documents enter every run it makes.
  context.consumedSources.add({ scopeId: CHANNEL, scopeType: 'channel' })
  context.consumedSources.add({ scopeId: AGENT, scopeType: 'agent' })
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto_reply' }), context, {
    args: { text: 'ok' },
    interactive: false,
  })
  assert.equal(decision.required, false)
})

// The mailbox's room sits in the agent's own team and project, so all three
// look unrestricted in that room. The recipient is in none of them.
for (const [what, scope] of [
  ['a team knowledge space or a team connector such as DeepCRM', { scopeId: TEAM, scopeType: 'team' }],
  ['a project knowledge space', { scopeId: PROJECT, scopeType: 'project' }],
  ['an organisation knowledge space', { scopeId: ORG, scopeType: 'organization' }],
] as const) {
  test(`an unattended reply built from ${what} in the mailbox’s own team still asks`, async () => {
    const context = makeContext()
    context.consumedSources.add(emailConversationScope(CONVERSATION))
    context.consumedSources.add(scope)
    const decision = await evaluateEmailSendGate(
      makePrisma({ sendPolicy: 'auto_reply' }),
      context,
      { args: { text: 'here is what our records say' }, interactive: false },
    )
    assert.equal(decision.required, true)
    assert.equal(decision.reason, 'external_disclosure')
    assert.deepEqual(decision.externalSources, [scope], 'the approver is told what would leave')
  })
}

// Organisation-wide material restricts nothing in the room, so it never
// enters the basis — but the recipient is outside the organisation. These go
// through the real recording paths, which is where the gate used to go blind.
const room = { id: CHANNEL, organizationId: parseOrganizationId(ORG) }
const PUBLIC_ROOM = '00000000-0000-4000-8000-000000000010'

test('an unattended reply built from another public room still asks', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  recordMessageChannelRead({ channel: room, consumedSources: context.consumedSources }, [
    { id: PUBLIC_ROOM, visibility: 'public' },
  ])
  assert.deepEqual(context.consumedSources.list(), [emailConversationScope(CONVERSATION)], 'no basis in the room')
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto_reply' }), context, {
    args: { text: 'as announced in #general' },
    interactive: false,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(decision.externalSources, [{ scopeId: ORG, scopeType: 'organization' }])
})

test('an unattended reply built from an organisation connector still asks', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  await recordMcpSourceScope({} as never, context.consumedSources, { scopeId: ORG, scopeType: 'organization' }, room)
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto_reply' }), context, {
    args: { text: 'our system says' },
    interactive: false,
  })
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(decision.externalSources, [{ scopeId: ORG, scopeType: 'organization' }])
})

test('the mailbox’s own public room never asks', async () => {
  // The backing room is stored public. Reading its own history — the run
  // reports and earlier approvals — must not park every reply.
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  recordMessageChannelRead({ channel: room, consumedSources: context.consumedSources }, [
    { id: CHANNEL, visibility: 'public' },
  ])
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto_reply' }), context, {
    args: { text: 'on it' },
    interactive: false,
  })
  assert.equal(decision.required, false)
})

test('another agent in the room is not the mailbox’s own agent', async () => {
  const OTHER = '00000000-0000-4000-8000-000000000009'
  const context = makeContext({ boundAgentIds: [AGENT, OTHER] })
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  // Its documents reach the people who can see that agent — no recipient.
  context.consumedSources.add({ scopeId: OTHER, scopeType: 'agent' })
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto' }), context, {
    args: { text: 'ok' },
    interactive: true,
  })
  assert.equal(decision.reason, 'external_disclosure')
})

test('the hourly cap parks the overflow instead of dropping or blasting it', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  const decision = await evaluateEmailSendGate(
    makePrisma({ sendPolicy: 'auto', sentInLastHour: 30 }),
    context,
    { args: { text: 'again' }, interactive: true },
  )
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'rate_limited')
})

test('an agent with no mailbox is not gated — the tool itself refuses', async () => {
  const decision = await evaluateEmailSendGate(makePrisma({ mailbox: false }), makeContext(), {
    args: { text: 'hi' },
    interactive: true,
  })
  assert.equal(decision.required, false)
})

test('the hook ignores every tool but email_send', async () => {
  const hook = buildEmailSendApprovalHook(makePrisma(), makeContext(), true)
  // null, not `{escalate:false}`: a null answer means this family does not own
  // the tool, so authorization falls through to the standing-consent path.
  assert.equal(await hook({ args: {}, toolName: 'kb_search' }), null)
  const owned = await hook({ args: { text: 'x' }, toolName: 'email_send' })
  assert.equal(owned?.escalate, true)
})

test('a send that needs no approval is owned but not escalated', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  const hook = buildEmailSendApprovalHook(
    makePrisma({ sendPolicy: 'auto_reply' }),
    context,
    false,
  )
  const decision = await hook({ args: { text: 'on it' }, toolName: 'email_send' })
  assert.deepEqual(
    decision,
    { escalate: false },
    'owning the decision is what keeps email_send off the send-as-you consent path',
  )
})

test('the approval pins the agent’s live steward and records why it asked', async () => {
  const hook = buildEmailSendApprovalHook(makePrisma(), makeContext(), true)
  const decision = await hook({ args: { text: 'replying' }, toolName: 'email_send' })
  assert.equal(decision?.escalate, true)
  assert.equal(decision?.requiredApproverUserId, OWNER)
  // The reason reaches the approval card: "approval required" alone does not
  // tell somebody whether to read the message carefully or just press send.
  assert.match(decision?.reason ?? '', /approve every message/i)
})

test('the approval context carries no addresses — only the conversation and scopes', async () => {
  // The approval row is readable through the approvals surface by an org
  // owner. Recipients belong to the owner-gated draft route, which resolves
  // them at read time; putting them here would widen them to every owner.
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  context.consumedSources.add({ scopeId: 'space-private', scopeType: 'user' })
  const hook = buildEmailSendApprovalHook(makePrisma({ sendPolicy: 'auto' }), context, true)
  const decision = await hook({ args: { text: 'x' }, toolName: 'email_send' })

  const extra = (decision?.contextExtra ?? {}) as Record<string, unknown>
  assert.deepEqual(Object.keys(extra).sort(), ['emailConversationId', 'externalDisclosureSources'])
  assert.deepEqual(extra.externalDisclosureSources, ['user:space-private'])
  assert.equal(
    JSON.stringify(extra).includes('@'),
    false,
    'no address may reach the approval row',
  )
})

test('a reply woken by one correspondent cannot carry another conversation out unasked', async () => {
  // Petra wrote in; under auto_reply her answer may leave without a person.
  // The agent looks up Jan's conversation in the same mailbox while answering.
  const prisma = makePrisma({ sendPolicy: 'auto_reply' })
  const context = makeContext()
  await loadOwnConversation(prisma, context)
  await runEmailReadTool(toolContext(context, prisma), { conversationId: OTHER_CONVERSATION })

  const decision = await evaluateEmailSendGate(prisma, context, {
    args: { text: 'Jan was refunded for the duplicate charge on his card.' },
    interactive: false,
  })
  assert.equal(decision.required, true, 'Jan’s mail is not Petra’s to receive')
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(scopeKeys(decision.externalSources), [`email_conversation:${OTHER_CONVERSATION}`])
})

test('the mailbox listing names every correspondent, so a reply after it asks', async () => {
  const prisma = makePrisma({ sendPolicy: 'auto_reply' })
  const context = makeContext()
  await loadOwnConversation(prisma, context)
  await runEmailListTool(toolContext(context, prisma), {})

  const decision = await evaluateEmailSendGate(prisma, context, {
    args: { text: 'You are not the only one asking about refunds.' },
    interactive: false,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(scopeKeys(decision.externalSources), [`email:${MAILBOX}`])
})

test('a new conversation opened from inside one carries that one outward, so it asks', async () => {
  // A person in the operations thread asks the agent to mail somebody new.
  // Under auto_reply they may, but Petra's correspondence is not the new
  // recipient's to read, so a person decides whether it leaves.
  const prisma = makePrisma({ sendPolicy: 'auto_reply' })
  const context = makeContext()
  await loadOwnConversation(prisma, context)

  const decision = await evaluateEmailSendGate(prisma, context, {
    args: { subject: 'Petra’s invoice', text: 'Forwarding her question.', to: ['books@example.net'] },
    interactive: true,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'external_disclosure')
  assert.deepEqual(scopeKeys(decision.externalSources), [`email_conversation:${CONVERSATION}`])
})

test('the operations thread implies its own conversation and no other', async () => {
  // The chat half of the non-deadlock rule: the run report in the thread that
  // discusses Petra's mail is unrestricted and streams live…
  const prisma = makePrisma()
  const context = makeContext()
  await loadOwnConversation(prisma, context)
  assert.deepEqual(runReplyBasis(context), [])

  // …but Jan's mail stays in its basis. The next run answering Petra reads
  // this report back as its history; unstamped, it would hand that run Jan's
  // mail to send with nothing left to say where it came from.
  await runEmailReadTool(toolContext(context, prisma), { conversationId: OTHER_CONVERSATION })
  assert.deepEqual(scopeKeys(runReplyBasis(context)), [`email_conversation:${OTHER_CONVERSATION}`])
})

test('a deactivated steward falls back to the owner role rather than being unanswerable', async () => {
  const hook = buildEmailSendApprovalHook(makePrisma({ liveOwner: false }), makeContext(), true)
  const decision = await hook({ args: { text: 'x' }, toolName: 'email_send' })
  assert.equal(decision?.requiredApproverUserId, null)
})
