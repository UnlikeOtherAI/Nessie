import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { postAgentArtifactMessage, runSendMessageTool } from './message-delivery.js'

const AGENT_ID = '00000000-0000-4000-8000-000000000001'
const ATTACHMENT_ID = '00000000-0000-4000-8000-000000000002'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000003'
const MESSAGE_ID = '00000000-0000-4000-8000-000000000004'
const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000005'
const PROJECT_ID = '00000000-0000-4000-8000-000000000006'
const RUN_ID = '00000000-0000-4000-8000-000000000007'
const TEAM_ID = '00000000-0000-4000-8000-000000000008'
const THREAD_ID = '00000000-0000-4000-8000-000000000009'
const USER_ID = '00000000-0000-4000-8000-000000000010'

type AttachmentUpdate = {
  data: { messageId: string }
  where: {
    id: { in: string[] }
    messageId: null
    executorCommandId: null
    commsMessageId: null
    taskId: null
    emailMessageId: null
    knowledgePageId: null
    organizationId: string
    uploaderId: string
  }
}

const makeHarness = (
  linkedCount: number,
  options: { nonRelinkable?: boolean; knowledgeVersionCount?: number } = {},
) => {
  const attachmentUpdates: AttachmentUpdate[] = []
  const published: Array<{ data: Record<string, unknown> }> = []
  const messages: Array<{ data: Record<string, unknown> }> = []
  const channel = {
    id: CHANNEL_ID,
    label: 'Design',
    systemChannelType: null,
    team: { name: 'Studio', project: { name: 'Nessie' } },
    type: 'standard' as const,
  }
  const tx = {
    attachment: {
      findMany: async () => [{ id: ATTACHMENT_ID, executorCommandId: null, commsMessageId: null }],
      updateMany: async (input: AttachmentUpdate) => {
        attachmentUpdates.push(input)
        return { count: linkedCount }
      },
    },
    knowledgePageVersion: { count: async () => options.knowledgeVersionCount ?? 0 },
    toolImageAttachment: { count: async () => (options.nonRelinkable ? 1 : 0) },
    personalAssistantPortrait: { count: async () => 0 },
    financeNativeArtifactOutput: { count: async () => 0 },
    financeCashReceipt: { count: async () => 0 },
    financeCashStatement: { count: async () => 0 },
    message: {
      create: async (input: { data: Record<string, unknown> }) => {
        messages.push(input)
        return { id: MESSAGE_ID, createdAt: new Date(), threadId: THREAD_ID }
      },
    },
  }
  const prisma = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    // An ordinary thread: no work record names it.
    agentTicketWork: { findFirst: async () => null },
    channel: {
      findUnique: async () => ({ agentBindings: [], organizationId: ORGANIZATION_ID }),
    },
    thread: {
      findFirst: async () => ({ id: THREAD_ID, title: 'General', channel }),
    },
  }
  const context = {
    agentId: AGENT_ID,
    agentKind: 'personal_assistant' as const,
    actorContext: {
      actionContext: {
        agentId: AGENT_ID,
        channelId: CHANNEL_ID,
        correlationId: 'request-correlation',
        effectiveUserId: USER_ID,
        requestId: 'request-id',
        teamId: TEAM_ID,
        threadId: THREAD_ID,
      },
      actor: { actorId: USER_ID, actorType: 'user' as const, roles: ['owner'] },
      tenant: {
        channelId: CHANNEL_ID,
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    },
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID, systemChannelType: null },
    ledgerIdentity: null,
    prisma,
    realtimeTransport: {
      publishWs: async (_scopes: unknown, event: unknown) => {
        published.push(event as typeof published[number])
      },
    },
    run: { id: RUN_ID, messageId: MESSAGE_ID, threadId: THREAD_ID },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext

  return { attachmentUpdates, context, messages, published }
}

test('send_message links the acting user\'s pending image upload to its new message', async () => {
  const { attachmentUpdates, context, published } = makeHarness(1)

  const result = await runSendMessageTool(context, {
    attachmentIds: [ATTACHMENT_ID],
    content: 'Here is the chart I evaluated.',
  })

  assert.deepEqual(attachmentUpdates, [{
    data: { messageId: MESSAGE_ID },
    where: {
      id: { in: [ATTACHMENT_ID] },
      messageId: null,
      // An executor command's image names its person as uploader but is never
      // theirs to post: it is the run's.
      executorCommandId: null,
      // A file sent to a Clients customer is that conversation's.
      commsMessageId: null,
      taskId: null,
      emailMessageId: null,
      knowledgePageId: null,
      organizationId: ORGANIZATION_ID,
      uploaderId: USER_ID,
    },
  }])
  assert.match(result.outputPreview, /attachmentsLinked=1/)
  assert.equal(published.length, 1, 'the attachment-bearing message is announced')
})

test('send_message refuses a foreign or already-linked attachment instead of claiming it sent', async () => {
  const { attachmentUpdates, context, published } = makeHarness(0)

  await assert.rejects(
    () => runSendMessageTool(context, {
      attachmentIds: [ATTACHMENT_ID],
      content: 'Here is the chart I evaluated.',
    }),
    /Each attachment must be one of your own still-unlinked uploads/,
  )

  assert.equal(attachmentUpdates.length, 1)
  assert.equal(published.length, 0, 'a rejected attachment claim is not announced')
})

test('send_message refuses non-relinkable or knowledge-versioned attachments before linking', async () => {
  for (const options of [{ nonRelinkable: true }, { knowledgeVersionCount: 1 }]) {
    const { attachmentUpdates, context, published } = makeHarness(1, options)
    await assert.rejects(
      () => runSendMessageTool(context, {
        attachmentIds: [ATTACHMENT_ID],
        content: 'Here is a file.',
      }),
      /Each attachment must be one of your own still-unlinked uploads/,
    )
    assert.equal(attachmentUpdates.length, 0)
    assert.equal(published.length, 0)
  }
})


test('agent artifact output preserves its real author without becoming a new human turn or memory', async () => {
  const { context, messages, published } = makeHarness(1)
  context.agentKind = 'shared'
  context.run.principalUserId = USER_ID
  context.memoryCaptureConfig = new Proxy({}, {
    get: () => assert.fail('artifact output must not enter user-authored memory capture'),
  }) as NonNullable<BuiltinToolRuntimeContext['memoryCaptureConfig']>
  await postAgentArtifactMessage(context, { attachmentIds: [ATTACHMENT_ID], content: 'Exported workbook.' })
  assert.equal(messages[0]?.data.role, 'assistant')
  assert.equal(messages[0]?.data.agentId, AGENT_ID)
  assert.equal(messages[0]?.data.userId, undefined)
  assert.equal(messages[0]?.data.onBehalfOfUserId, undefined)
  assert.equal(published[0]?.data.role, 'assistant')
  assert.equal(published[0]?.data.agentId, AGENT_ID)
})

test('only a PA artifact retains its existing structural presence principal', async () => {
  const { context, messages } = makeHarness(1)
  context.run.principalUserId = USER_ID
  await postAgentArtifactMessage(context, { attachmentIds: [ATTACHMENT_ID], content: 'Exported workbook.' })
  assert.equal(messages[0]?.data.role, 'assistant')
  assert.equal(messages[0]?.data.agentId, AGENT_ID)
  assert.equal(messages[0]?.data.onBehalfOfUserId, USER_ID)
  assert.equal(messages[0]?.data.userId, undefined)
})
