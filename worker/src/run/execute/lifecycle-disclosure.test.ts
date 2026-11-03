import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { loadRunContext } from './lifecycle.js'

const contextPayload = RunExecuteJobPayloadSchema.parse({
  runId: '00000000-0000-4000-8000-00000000006c', taskId: '00000000-0000-4000-8000-00000000006d',
  agentId: '00000000-0000-4000-8000-000000000067', threadId: '00000000-0000-4000-8000-00000000006a',
  messageId: '00000000-0000-4000-8000-000000000070',
  actorContext: { actor: { actorType: 'user', actorId: '00000000-0000-4000-8000-000000000071', roles: ['member'] },
    tenant: { organizationId: '00000000-0000-4000-8000-000000000065', teamId: '00000000-0000-4000-8000-000000000066' },
    actionContext: { requestId: 'captured-context-reader' } },
})

// Structural loading does not open instructions. Run execution admits those
// inside its failure boundary; these fixtures cover bindings and mailboxes.
const coreDocumentAdmissionDelegates = {
  // Context projection reads the run's captured source; it does not prepare a new execution grant.
  $queryRaw: async (query: { values: unknown[] }) => {
    assert.deepEqual(query.values, [contextPayload.runId, contextPayload.actorContext.tenant.organizationId])
    return [{ authorization_origin: captureActorAuthorityReference(contextPayload.actorContext) }]
  },
  agentCoreDocument: { findMany: async () => [] },
  agentCoreDocumentMigration: { findUnique: async () => null },
  runCoreDocumentSnapshot: {
    createMany: async () => ({ count: 0 }),
    findMany: async () => [],
  },
}

// Every delegate `loadRunContext` touches needs a stub in these fakes, and the
// client is cast — a model one omits is `undefined` at call time rather than a
// type error. `emailConversation` arrived with hosted mailboxes and took this
// suite down with a bare TypeError until it was modelled here too, and so did
// `commsConversation`, which a Clients channel's agent thread resolves.
test('loadRunContext resolves channel bindings once', async () => {
  const bindingQueries: unknown[] = []
  const prisma = {
    agentBinding: {
      findMany: async (args: unknown) => {
        bindingQueries.push(args)
        return [{ agentId: '00000000-0000-4000-8000-000000000067' }, { agentId: '00000000-0000-4000-8000-000000000068' }]
      },
    },
    emailConversation: { findUnique: async () => null },
    commsConversation: { findUnique: async () => ({ id: 'comms-conversation-1' }) },
    ...coreDocumentAdmissionDelegates,
    run: {
      update: async () => ({}),
      findUnique: async () => ({
        agent: {
          agentKind: 'shared',
          effort: 'medium',
          executionMode: 'inference',
          id: '00000000-0000-4000-8000-000000000067',
          model: null,
          name: 'Writer',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-08-31T00:00:00.000Z'),
        id: '00000000-0000-4000-8000-00000000006c',
        replyPlacement: null,
        tasks: [{ id: '00000000-0000-4000-8000-00000000006d' }],
        thread: {
          channel: {
            id: '00000000-0000-4000-8000-000000000069',
            organizationId: '00000000-0000-4000-8000-000000000065',
            project: { channelRoot: false, teamId: '00000000-0000-4000-8000-000000000066', teams: [] },
            projectId: '00000000-0000-4000-8000-00000000006b',
            systemChannelType: null,
            teamId: '00000000-0000-4000-8000-000000000066',
          },
          id: '00000000-0000-4000-8000-00000000006a',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    contextPayload,
  )

  assert.deepEqual(context?.boundAgentIds, ['00000000-0000-4000-8000-000000000067', '00000000-0000-4000-8000-000000000068'])
  assert.deepEqual(context?.coreDocuments, [], 'structural loading leaves instruction admission to execution')
  assert.equal(context?.commsConversationId, 'comms-conversation-1', 'a Clients agent thread knows its conversation')
  assert.equal(context?.websiteChatAnswerSpaceIds, null, 'only a customer\'s wake can be a website visitor\'s')
  assert.deepEqual(bindingQueries, [{
    select: { agentId: true },
    where: { channelId: '00000000-0000-4000-8000-000000000069' },
  }])

})

test('loadRunContext carries the mailbox when the thread is an email conversation', async () => {
  const prisma = {
    agentBinding: { findMany: async () => [{ agentId: '00000000-0000-4000-8000-000000000067' }] },
    // The one indexed lookup that makes reading a mailbox's own correspondence
    // unprivileged in its own operations room. Without it on the context, the
    // disclosure gate would restrict every email reply against its own thread.
    emailConversation: {
      findUnique: async () => ({ id: 'conversation-1', mailboxId: 'mailbox-1' }),
    },
    commsConversation: { findUnique: async () => null },
    ...coreDocumentAdmissionDelegates,
    run: {
      update: async () => ({}),
      findUnique: async () => ({
        agent: {
          agentKind: 'shared',
          effort: 'medium',
          executionMode: 'inference',
          id: '00000000-0000-4000-8000-000000000067',
          model: null,
          name: 'Support',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
        id: '00000000-0000-4000-8000-00000000006c',
        replyPlacement: null,
        tasks: [{ id: '00000000-0000-4000-8000-00000000006d' }],
        thread: {
          channel: {
            id: '00000000-0000-4000-8000-000000000069',
            organizationId: '00000000-0000-4000-8000-000000000065',
            project: { channelRoot: false, teamId: '00000000-0000-4000-8000-000000000066', teams: [] },
            projectId: '00000000-0000-4000-8000-00000000006b',
            systemChannelType: 'agent_email',
            teamId: '00000000-0000-4000-8000-000000000066',
          },
          id: '00000000-0000-4000-8000-00000000006a',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    contextPayload,
  )

  assert.equal(context?.emailMailboxId, 'mailbox-1')
  assert.equal(context?.emailConversationId, 'conversation-1')
})

test('an ordinary thread carries no mailbox, so nothing extra is implied', async () => {
  const prisma = {
    agentBinding: { findMany: async () => [] },
    emailConversation: { findUnique: async () => null },
    commsConversation: { findUnique: async () => null },
    ...coreDocumentAdmissionDelegates,
    run: {
      update: async () => ({}),
      findUnique: async () => ({
        agent: {
          agentKind: 'shared',
          effort: 'medium',
          executionMode: 'inference',
          id: '00000000-0000-4000-8000-000000000067',
          model: null,
          name: 'Writer',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
        id: '00000000-0000-4000-8000-00000000006c',
        replyPlacement: null,
        tasks: [{ id: '00000000-0000-4000-8000-00000000006d' }],
        thread: {
          channel: {
            id: '00000000-0000-4000-8000-000000000069',
            organizationId: '00000000-0000-4000-8000-000000000065',
            project: { channelRoot: false, teamId: '00000000-0000-4000-8000-000000000066', teams: [] },
            projectId: '00000000-0000-4000-8000-00000000006b',
            systemChannelType: null,
            teamId: '00000000-0000-4000-8000-000000000066',
          },
          id: '00000000-0000-4000-8000-00000000006a',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    contextPayload,
  )

  assert.equal(context?.emailMailboxId, null)
  assert.equal(context?.emailConversationId, null)
  assert.equal(context?.commsConversationId, null)
})
