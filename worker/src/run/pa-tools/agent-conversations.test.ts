import assert from 'node:assert/strict'
import test from 'node:test'

import { ConversationRefMetadataSchema, parseProjectId } from '@nessie/schemas'

import {
  runAgentConversationStartTool,
  runAgentConversationsListTool,
  neutralTitle,
  recordProjectNameRead,
  runConversationReferenceTool,
} from './agent-conversations.js'
import { recordStructuralConversationDirectoryRead } from './agent-conversation-directory.js'

import {
  ACTOR_ID, DESTINATION_CHANNEL_ID, NEW_THREAD_ID, ORIGIN_THREAD_ID, ORIGIN_CHANNEL_ID,
  TARGET_AGENT_ID, RUN_ID, OPENER_ID, PRIVATE_SOURCE_CHANNEL_ID, answerSpoken, makeFixture,
} from './agent-conversations.fixture.js'

test('the opener and the doorway are written, and the doorway carries the ref', async () => {
  const fixture = makeFixture()
  const result = await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check what our competitors charge for the team tier.',
  })

  assert.equal(result.toolName, 'agent_conversation_start')
  assert.equal(fixture.committed.length, 2)

  const [opener, doorway] = fixture.committed
  assert.ok(opener && doorway)
  // The opener lands in the NEW conversation; the doorway stays where the ask was.
  assert.equal(opener.threadId, NEW_THREAD_ID)
  assert.equal(opener.content, 'Check what our competitors charge for the team tier.')
  assert.equal(doorway.threadId, ORIGIN_THREAD_ID)
  // The doorway names the conversation by its title, which the opener's first
  // line gives it clipped to eight words (`deriveConversationTitle`).
  assert.equal(
    doorway.content,
    'Started a conversation with Researcher: "Check what our competitors charge for the team\u2026".',
  )

  // Same transaction, asserted by identity rather than by comment.
  assert.equal(opener.tx, doorway.tx)

  const ref = ConversationRefMetadataSchema.parse(
    (doorway.metadata as { conversationRef: unknown }).conversationRef,
  )
  assert.deepEqual(ref, {
    agentId: TARGET_AGENT_ID,
    channelId: DESTINATION_CHANNEL_ID,
    schemaVersion: 1,
    threadId: NEW_THREAD_ID,
  })

  // The output names the conversation and says the card exists, so the model
  // points at it instead of narrating a status it cannot see.
  const output = JSON.parse(result.outputPreview.split('\n')[0] ?? '{}')
  assert.equal(output.status, 'started')
  assert.equal(output.threadId, NEW_THREAD_ID)
  assert.equal(output.agentId, TARGET_AGENT_ID)
  assert.equal(output.where, '#research (Website)')
  assert.match(result.outputPreview, /live card/)
})

test('the target\'s run is claimed against the opener, unattended and threaded', async () => {
  const fixture = makeFixture()
  await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check the pricing page.',
  })

  assert.deepEqual(fixture.runsCreated, [
    { launchParentRunId: RUN_ID, replyPlacement: 'thread', triggerMessageId: OPENER_ID },
  ])
  // Two publications: the doorway on the run's own thread, and the opener on
  // the destination channel's lane.
  assert.deepEqual(fixture.published.map((entry) => entry.event), ['message.new', 'message.new'])
})

test('in the requester’s own DM the target answers in the main chat', async () => {
  // One person in the room: nobody else for a reply thread to spare, so the
  // target's answer lands below the opener rather than under it.
  const fixture = makeFixture({ destination: { members: [{ userId: ACTOR_ID }], type: 'dm' } })
  await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check the pricing page.',
  })

  assert.deepEqual(fixture.runsCreated, [
    { launchParentRunId: RUN_ID, replyPlacement: 'channel', triggerMessageId: OPENER_ID },
  ])
})

test('a busy target retains the calling run in its pending marker', async () => {
  const fixture = makeFixture({ busy: true })
  await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher', channel: DESTINATION_CHANNEL_ID, message: 'Check the pricing page.',
  })
  assert.deepEqual(fixture.pendingParents, [RUN_ID])
  assert.deepEqual(fixture.runsCreated, [])
  assert.deepEqual(fixture.enqueuedKeys, [])
})

test('an unattended run may start a conversation', async () => {
  // Deliberately NOT `agent_handoff`'s rule: "every morning, ask the researcher
  // to…" is the point of this tool, so a scheduled run is admitted.
  const fixture = makeFixture({ unattended: true })
  const result = await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'The morning scan.',
  })

  assert.equal(result.toolName, 'agent_conversation_start')
  assert.equal(fixture.committed.length, 2)
})

test('a failing claim leaves no doorway and no conversation', async () => {
  const fixture = makeFixture({ claimThrows: true })

  await assert.rejects(
    runAgentConversationStartTool(fixture.context, {
      agent: 'Researcher',
      channel: DESTINATION_CHANNEL_ID,
      message: 'Check the pricing page.',
    }),
    /claim exploded/,
  )
  // Nothing committed: a card pointing at work that never started is worse than
  // no card, and the opener would sit in a conversation nobody is answering.
  assert.deepEqual(fixture.committed, [])
  // The thread rolls back with them. Created before the transaction, it
  // survived every failure below it as an empty unnamed conversation sitting in
  // the target agent's list with nothing in it and nobody working on it.
  assert.deepEqual(fixture.committedThreads, [])
})

test('an unverified parent leaves no conversation, doorway, or execution job', async () => {
  const fixture = makeFixture({ parentVerified: false })
  await assert.rejects(runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher', channel: DESTINATION_CHANNEL_ID, message: 'Check the pricing page.',
  }), /INDEPENDENT_RUN_ADMISSION_REQUIRED/)
  assert.deepEqual(fixture.committed, [])
  assert.deepEqual(fixture.committedThreads, [])
  assert.deepEqual(fixture.enqueuedKeys, [])
})

test('the target run is enqueued under a key the tool call owns', async () => {
  const toolCallId = 'call_5f3a9c'
  const fixture = makeFixture({ toolCallId })
  await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check the pricing page.',
  })

  // The same shape peer delegation's `correlationId` uses. A key carrying the
  // new thread's id instead would be different on every redelivery of this very
  // tool call — which is the only thing it has to converge on.
  assert.deepEqual(fixture.enqueuedKeys, [`agent-conversation:${RUN_ID}:${toolCallId}`])
  assert.ok(!fixture.enqueuedKeys[0]?.includes(NEW_THREAD_ID))
})

test('the opener carries the destination\'s basis, not the origin\'s', async () => {
  // A shared destination: what the requester personally satisfies is NOT
  // subtracted, because the room has other readers.
  const fixture = makeFixture({
    consumed: [
      { scopeId: PRIVATE_SOURCE_CHANNEL_ID, scopeType: 'channel' },
      { scopeId: DESTINATION_CHANNEL_ID, scopeType: 'channel' },
      { scopeId: TARGET_AGENT_ID, scopeType: 'agent' },
    ],
  })
  await runAgentConversationStartTool(fixture.context, {
    agent: 'Researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check the pricing page.',
  })

  const openerBasis = fixture.basisRows
    .filter((row) => row.messageId === OPENER_ID)
    .map((row) => `${row.scopeType}:${row.scopeId}`)
  // The destination channel and its own bound agent are implied there and drop
  // out; the private source the run read does not and is stamped.
  assert.deepEqual(openerBasis, [`channel:${PRIVATE_SOURCE_CHANNEL_ID}`])
})

test('an agent the caller cannot see is "not found", never "forbidden"', async () => {
  const fixture = makeFixture({ entitledAgentName: null })
  await assert.rejects(
    runAgentConversationStartTool(fixture.context, {
      agent: 'Researcher',
      message: 'anything',
    }),
    /can't find an agent called "Researcher"/,
  )
  assert.deepEqual(fixture.committed, [])
})

test('an agent is addressable by the name the person used', async () => {
  const fixture = makeFixture({ entitledAgentName: 'Market Researcher' })
  const result = await runAgentConversationStartTool(fixture.context, {
    // Not the full name: resolution is a filter over the entitlement list, not
    // a guess at an id.
    agent: 'market researcher',
    channel: DESTINATION_CHANNEL_ID,
    message: 'Check the pricing page.',
  })
  assert.equal(result.toolName, 'agent_conversation_start')
})

test('agent_conversations_list prints one line per conversation', async () => {
  const fixture = makeFixture()
  const prisma = fixture.context.prisma as unknown as {
    $queryRaw: (query: { sql?: string; strings?: string[]; values?: unknown[] }) => Promise<unknown>
    thread: { findMany: (args: unknown) => Promise<unknown> }
    channel: { findMany: (args: unknown) => Promise<unknown> }
  }
  prisma.channel.findMany = async (args: unknown) => {
    const requested = args as { where?: { id?: { in?: string[] } } }
    return (requested.where?.id?.in ?? []).map((id) => ({
      id, visibility: 'public', type: 'standard', systemChannelType: null,
    }))
  }
  // A conversation is listed once something has been said in it, so this one
  // has an answer to the last-activity aggregate and nothing else.
  prisma.$queryRaw = async (query) => answerSpoken(query)
    ?? ((query.sql ?? query.strings?.join('') ?? '').includes('last_message_at')
      ? [{ thread_id: NEW_THREAD_ID, last_message_at: new Date('2026-09-08T09:05:00.000Z') }]
      : [])
  prisma.thread.findMany = async () => [
    {
      agentId: TARGET_AGENT_ID,
      channel: {
        agentBindings: [{ agentId: TARGET_AGENT_ID, principalUserId: null }],
        id: DESTINATION_CHANNEL_ID,
        label: 'research',
        systemChannelType: null,
        team: { project: { channelRoot: false, name: 'Website' } },
        type: 'standard',
      },
      createdAt: new Date('2026-09-08T09:00:00.000Z'),
      id: NEW_THREAD_ID,
      startedByUserId: ACTOR_ID,
      title: 'Pricing scan',
      updatedAt: new Date('2026-09-08T09:05:00.000Z'),
    },
  ]

  const result = await runAgentConversationsListTool(fixture.context, { agent: 'Researcher' })

  assert.equal(result.toolName, 'agent_conversations_list')
  // No active run and no terminal one in the fakes, so the structural answer is
  // "idle" — never a status composed from what the conversation says.
  assert.match(
    result.outputPreview,
    new RegExp(`- Pricing scan · #research \\(Website\\) · idle · threadId=${NEW_THREAD_ID}`),
  )
})

test('a disappeared channel cannot turn a scoped conversation title into a public line', async () => {
  const fixture = makeFixture()
  const prisma = fixture.context.prisma as unknown as {
    channel: { findMany: (args: unknown) => Promise<unknown> }
  }
  prisma.channel.findMany = async () => []
  await assert.rejects(
    recordStructuralConversationDirectoryRead(fixture.context, [DESTINATION_CHANNEL_ID]),
    /Conversation access changed/,
  )
})

test('agent_conversations_list refuses an agent the caller cannot see', async () => {
  const fixture = makeFixture({ entitledAgentName: null })
  await assert.rejects(
    runAgentConversationsListTool(fixture.context, { agent: 'Researcher' }),
    /can't find an agent called "Researcher"/,
  )
})

test('conversation_reference refuses a thread the acting person cannot see', async () => {
  const fixture = makeFixture()
  await assert.rejects(
    runConversationReferenceTool(fixture.context, {
      conversation: '00000000-0000-4000-8000-0000000000c1',
    }),
    /can't find that conversation/,
  )
  assert.deepEqual(fixture.committed, [])
})

test('conversation_reference refuses an id that is not a thread id at all', async () => {
  const fixture = makeFixture()
  await assert.rejects(
    runConversationReferenceTool(fixture.context, { conversation: 'the pricing one' }),
    /thread id/,
  )
})

test('an autonomous run may only reference a conversation in its own channel', async () => {
  const fixture = makeFixture({ unattended: true })
  // No acting person at all: strip the delegated identity the fixture adds.
  delete (fixture.context.actorContext.actionContext as { effectiveUserId?: string }).effectiveUserId

  await assert.rejects(
    runConversationReferenceTool(fixture.context, {
      conversation: '00000000-0000-4000-8000-0000000000c2',
    }),
    /only show a conversation from this very channel/,
  )
  assert.deepEqual(fixture.committed, [])
})

test('a reference the run may make posts one message carrying the doorway', async () => {
  const fixture = makeFixture({ unattended: true })
  delete (fixture.context.actorContext.actionContext as { effectiveUserId?: string }).effectiveUserId
  const prisma = fixture.context.prisma as unknown as {
    thread: { findFirst: () => Promise<unknown> }
  }
  prisma.thread.findFirst = async () => ({
    agentId: TARGET_AGENT_ID,
    channel: { agentBindings: [{ agentId: TARGET_AGENT_ID }], id: ORIGIN_CHANNEL_ID, label: 'research' },
    id: NEW_THREAD_ID,
    title: 'Pricing scan',
  })

  const result = await runConversationReferenceTool(fixture.context, {
    conversation: NEW_THREAD_ID,
    note: 'This is the scan I mentioned.',
  })

  assert.equal(result.toolName, 'conversation_reference')
  assert.equal(fixture.committed.length, 1)
  const [posted] = fixture.committed
  assert.ok(posted)
  assert.equal(posted.threadId, ORIGIN_THREAD_ID)
  assert.equal(posted.content, 'This is the scan I mentioned.')
  assert.deepEqual(
    ConversationRefMetadataSchema.parse(
      (posted.metadata as { conversationRef: unknown }).conversationRef,
    ),
    {
      agentId: TARGET_AGENT_ID,
      channelId: ORIGIN_CHANNEL_ID,
      schemaVersion: 1,
      threadId: NEW_THREAD_ID,
    },
  )
})

test('agent_conversations_list reads the run\'s own private room in full and redacts other private rooms', async () => {
  const fixture = makeFixture()
  const prisma = fixture.context.prisma as unknown as {
    $queryRaw: (query: { sql?: string; strings?: string[]; values?: unknown[] }) => Promise<unknown>
    thread: { findMany: (args: unknown) => Promise<unknown> }
    channel: { findMany: (args: unknown) => Promise<unknown> }
  }
  prisma.channel.findMany = async (args: unknown) => {
    const requested = args as { where?: { id?: { in?: string[] } } }
    return (requested.where?.id?.in ?? []).map((id) => ({
      id, visibility: 'private', type: 'standard', systemChannelType: null,
    }))
  }
  const OTHER_THREAD_ID = '00000000-0000-4000-8000-0000000000d1'
  prisma.$queryRaw = async (query) => answerSpoken(query)
    ?? ((query.sql ?? query.strings?.join('') ?? '').includes('last_message_at')
      ? [NEW_THREAD_ID, OTHER_THREAD_ID].map((threadId) => ({
          thread_id: threadId, last_message_at: new Date('2026-09-08T09:05:00.000Z'),
        }))
      : [])
  const row = (id: string, channelId: string, label: string, title: string) => ({
    agentId: TARGET_AGENT_ID,
    channel: {
      agentBindings: [{ agentId: TARGET_AGENT_ID, principalUserId: null }],
      id: channelId, label, systemChannelType: null,
      team: { project: { channelRoot: false, name: 'Website' } }, type: 'standard',
    },
    createdAt: new Date('2026-09-08T09:00:00.000Z'), id, startedByUserId: ACTOR_ID, title,
    updatedAt: new Date('2026-09-08T09:05:00.000Z'),
  })
  let rows = [
    row(NEW_THREAD_ID, ORIGIN_CHANNEL_ID, 'here', 'Pricing scan'),
    row(OTHER_THREAD_ID, DESTINATION_CHANNEL_ID, 'elsewhere', 'Salary review'),
  ]
  prisma.thread.findMany = async () => rows

  const result = await runAgentConversationsListTool(fixture.context, { agent: 'Researcher' })

  assert.match(result.outputPreview, /- Pricing scan · /, 'this room\'s own row is named')
  assert.doesNotMatch(result.outputPreview, /Salary review/, 'another private room\'s row is not')
  assert.match(result.outputPreview, new RegExp(`- Private conversation · .*threadId=${OTHER_THREAD_ID}`))
  assert.match(result.outputPreview, /Private titles are omitted/)

  // The only private room listed is the run's own: nothing was omitted, so nothing is said to be.
  rows = [row(NEW_THREAD_ID, ORIGIN_CHANNEL_ID, 'here', 'Pricing scan')]
  const own = await runAgentConversationsListTool(fixture.context, { agent: 'Researcher' })
  assert.match(own.outputPreview, /- Pricing scan · /)
  assert.doesNotMatch(own.outputPreview, /Private titles are omitted/)
})

test('a title taken from a project\'s name joins the run\'s sources and never reaches another room\'s text', () => {
  const fixture = makeFixture()
  const projectId = parseProjectId('00000000-0000-4000-8000-0000000000e1')
  const named = { title: 'Launch', titleFrom: 'projectName' as const, source: { kind: 'project' as const, projectId } }
  recordProjectNameRead(fixture.context, named)
  assert.ok(fixture.context.consumedSources?.list().some((scope) =>
    scope.scopeType === 'project' && scope.scopeId === projectId))
  assert.equal(neutralTitle(named), 'Project work')

  const stored = { title: 'Pricing scan', source: { kind: 'project' as const, projectId } }
  const before = fixture.context.consumedSources?.size()
  recordProjectNameRead(fixture.context, stored)
  assert.equal(fixture.context.consumedSources?.size(), before, 'a stored title names no project')
  assert.equal(neutralTitle(stored), 'Pricing scan')
})
