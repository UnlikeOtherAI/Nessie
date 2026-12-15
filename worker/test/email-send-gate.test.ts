import assert from 'node:assert/strict'
import test from 'node:test'

import { parseOrganizationId } from '@nessie/schemas'

import { runReplyBasis } from '../src/run/execute/agent-message.js'
import {
  emailConversationScope,
} from '../src/run/execute/disclosure-basis.js'
import { recordMcpSourceScope } from '../src/run/mcp-disclosure.js'
import { recordMessageChannelRead } from '../src/run/pa-tools/message-search-basis.js'
import {
  buildEmailSendApprovalHook,
  evaluateEmailSendGate,
} from '../src/run/execute/email-send-gate.js'
import { runEmailListTool, runEmailReadTool } from '../src/run/pa-tools/agent-email.js'

import { ORG, PROJECT, TEAM, CHANNEL, AGENT, MAILBOX, OWNER,
  CONVERSATION, OTHER_CONVERSATION, makePrisma, toolContext, loadOwnConversation, scopeKeys, makeContext,
} from './email-send-gate-fixture.js'

test('the default policy parks every send for a human', async () => {
  const decision = await evaluateEmailSendGate(makePrisma(), makeContext(), {
    args: { text: 'hi' },
    interactive: true,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
})

test('a legacy auto_reply mailbox still parks an admitted reply for a human', async () => {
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
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
  assert.deepEqual(decision.externalSources, [])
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

test('an interactive request under auto_reply still needs its exact send approved', async () => {
  // Asked from an ordinary room: no conversation is being answered, and the
  // run has read no mail.
  const context = makeContext({ emailConversationId: null, emailMailboxId: null })
  const decision = await evaluateEmailSendGate(
    makePrisma({ sendPolicy: 'auto_reply' }),
    context,
    { args: { subject: 'Hello', text: 'hi', to: ['petra@example.com'] }, interactive: true },
  )
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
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
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
  assert.deepEqual(decision.externalSources, [])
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

test('the mailbox’s own room adds no disclosure but the send still asks', async () => {
  // The backing room is stored public. Reading its own history — the run
  // reports and earlier approvals — adds no external disclosure.
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  recordMessageChannelRead({ channel: room, consumedSources: context.consumedSources }, [
    { id: CHANNEL, visibility: 'public' },
  ])
  const decision = await evaluateEmailSendGate(makePrisma({ sendPolicy: 'auto_reply' }), context, {
    args: { text: 'on it' },
    interactive: false,
  })
  assert.equal(decision.required, true)
  assert.equal(decision.reason, 'policy_approval')
  assert.deepEqual(decision.externalSources, [])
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

test('a legacy auto_reply send cannot bypass the approval hook', async () => {
  const context = makeContext()
  context.consumedSources.add(emailConversationScope(CONVERSATION))
  const hook = buildEmailSendApprovalHook(
    makePrisma({ sendPolicy: 'auto_reply' }),
    context,
    false,
  )
  const decision = await hook({ args: { text: 'on it' }, toolName: 'email_send' })
  assert.equal(decision?.escalate, true)
  assert.equal(decision?.requiredApproverUserId, OWNER)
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
  assert.match(decision?.reason ?? '', /information the recipient cannot access/)
  assert.doesNotMatch(decision?.reason ?? '', /space-private|user:/)
  assert.equal(
    JSON.stringify(extra).includes('@'),
    false,
    'no address may reach the approval row',
  )
})

test('a reply woken by one correspondent cannot carry another conversation out unasked', async () => {
  // Petra wrote in; only her exact reviewed reply may leave.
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
  // Petra's correspondence is not the new recipient's to read, so the human
  // review names that disclosure even under a legacy auto_reply policy.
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
