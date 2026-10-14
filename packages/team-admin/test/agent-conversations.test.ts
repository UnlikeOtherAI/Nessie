import assert from 'node:assert/strict'
import test from 'node:test'

import { channelInTeamWhere, mailboxReadableWhere } from '@nessie/db'
import { Prisma } from '@prisma/client'

import {
  buildAgentConversationWhere,
  buildViewerThreadWhere,
  DEFAULT_CONVERSATION_TITLE,
} from '../src/agent-conversations.js'
import { clipConversationTitle, deriveConversationTitle } from '../src/conversation-title.js'

const USER = '11111111-1111-4111-8111-111111111111'
const OTHER_USER = '22222222-2222-4222-8222-222222222222'
const ORG = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const TEAM = '55555555-5555-4555-8555-555555555555'

// The predicate and the title rule are pure, and both are the kind of thing a
// database test would prove slowly and vaguely. What matters here is their
// exact shape: `findThreadForUser`, the conversation list, the start door and
// the `conversation_reference` tool all compose these, so a silent change to
// either widens or narrows four surfaces at once.

test('buildViewerThreadWhere inherits the room audience and excludes integrated conversations', () => {
  const mailboxAudience = mailboxReadableWhere({ organizationId: ORG, teamId: TEAM, userId: USER })
  assert.deepEqual(buildViewerThreadWhere(USER, ORG, TEAM), {
    channel: {
      organizationId: ORG,
      // A soft-deleted channel's threads are nobody's audience.
      deletedAt: null,
      // Integrated history belongs to the dashboard's own doorway.
      dashboardId: null,
      // Nor is another team's room, whatever its visibility.
      AND: [channelInTeamWhere(TEAM), { OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'client_channel' } },
      ] }, { OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'agent_email' } },
        { agentMailbox: { is: mailboxAudience } },
      ] }],
      OR: [
        { type: 'standard', systemChannelType: null, visibility: 'public' },
        { members: { some: { userId: USER } } },
        { systemChannelType: 'agent_email', agentMailbox: { is: mailboxAudience } },
      ],
    },
    AND: [{ OR: [
      { emailConversation: { is: null } },
      { emailConversation: { is: { mailbox: { is: mailboxAudience } } } },
    ] }],
  })
})

test('the agent list requires viewer access for owned, bound and updated conversations', () => {
  const where = buildAgentConversationWhere({
    agentId: AGENT,
    organizationId: ORG,
    teamId: TEAM,
    userId: USER,
  })

  // The viewer predicate survives as a top-level field, which is what ANDs it
  // with the OR rather than letting either arm escape it.
  assert.deepEqual(where.channel, buildViewerThreadWhere(USER, ORG, TEAM).channel)
  assert.deepEqual(where.OR, [
    { agentId: AGENT },
    {
      agentId: null,
      NOT: {
        runs: { some: { delegationInvocationId: { not: null } }, none: { delegationInvocationId: null } },
      },
      channel: {
        agentBindings: {
          some: {
            agentId: AGENT,
            // Somebody else's assistant presence in a shared room is not this
            // person's conversation, and must not appear in their list.
            OR: [{ principalUserId: null }, { principalUserId: USER }],
          },
        },
      },
    },
    { messages: { some: {
      agentId: AGENT, role: 'assistant', deletedAt: null,
      metadata: { path: ['agentConversationDelivery'], not: Prisma.AnyNull },
    } } },
  ])
})

test('another person cannot be substituted into the presence clause', () => {
  const where = buildAgentConversationWhere({
    agentId: AGENT,
    organizationId: ORG,
    teamId: TEAM,
    userId: USER,
  })
  assert.ok(!JSON.stringify(where).includes(OTHER_USER))
})

test('a caller-supplied title wins, trimmed', () => {
  assert.equal(
    deriveConversationTitle({ message: 'ignored', title: '  Q3 pricing  ' }),
    'Q3 pricing',
  )
})

test('a title falls back to the first non-empty line of the opening message', () => {
  assert.equal(
    deriveConversationTitle({ message: '\n\n  Draft   the   brief \nand then send it' }),
    'Draft the brief',
  )
})

test('a derived title is bounded, with the elision visible', () => {
  const title = deriveConversationTitle({ message: 'x'.repeat(200) })
  assert.equal(title.length, 80)
  assert.ok(title.endsWith('…'))
})

test('a derived title keeps at most eight words, with the cut shown', () => {
  assert.equal(
    deriveConversationTitle({ message: 'Could you please go through every single invoice we sent in March' }),
    'Could you please go through every single invoice\u2026',
  )
  // Eight words exactly is not a cut.
  assert.equal(
    deriveConversationTitle({ message: 'one two three four five six seven eight' }),
    'one two three four five six seven eight',
  )
})

test('a typed title keeps every word the person chose', () => {
  const typed = 'A name with rather more than eight words in it, on purpose'
  assert.equal(deriveConversationTitle({ title: typed }), typed)
})

test('the clip bounds a model title the same way, whitespace collapsed', () => {
  assert.equal(clipConversationTitle('  Q3   pricing\n review  '), 'Q3 pricing review')
  assert.equal(
    clipConversationTitle('Nine words is one word too many for a title'),
    'Nine words is one word too many for\u2026',
  )
  // A script written without spaces is held by the character bound instead.
  const unspaced = '\u8bf7'.repeat(120)
  const clipped = clipConversationTitle(unspaced)
  assert.equal(clipped.length, 80)
  assert.ok(clipped.endsWith('\u2026'))
})

test('nothing to derive is null, and never the words a person may type', () => {
  // `null` is the marker `threads.title` stores for "unnamed", which is what
  // leaves the first message free to name it. Returning
  // `DEFAULT_CONVERSATION_TITLE` here made the placeholder indistinguishable
  // from a person who typed those very words, and their title was overwritten.
  assert.equal(deriveConversationTitle({}), null)
  assert.equal(deriveConversationTitle({ message: '   \n  ', title: '   ' }), null)
  // Typed, it is a title like any other — and it survives, because it is one.
  assert.equal(
    deriveConversationTitle({ message: 'Payroll escalation', title: DEFAULT_CONVERSATION_TITLE }),
    DEFAULT_CONVERSATION_TITLE,
  )
})
