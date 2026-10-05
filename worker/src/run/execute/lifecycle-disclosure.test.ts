import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { loadRunContext } from './lifecycle.js'

// Core-instruction admission runs inside `loadRunContext`: these fixtures are
// code-managed agents, so their read-only projected files bypass tenant core
// mappings and record an empty durable snapshot. These suites cover bindings
// and mailboxes only.
const coreDocumentAdmissionDelegates = {
  // The run's drafts-only boundary reads the cards its trigger answered
  // (`resolveRunFinancialBoundary`); these runs answer none.
  agentCard: { findMany: async () => [] },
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
        return [{ agentId: 'agent-1' }, { agentId: 'agent-2' }]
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
          id: 'agent-1',
          model: null,
          name: 'Writer',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-08-31T00:00:00.000Z'),
        id: 'run-1',
        replyPlacement: null,
        tasks: [{ id: 'task-1' }],
        thread: {
          channel: {
            id: 'channel-1',
            organizationId: 'org-1',
            project: { channelRoot: false, teamId: 'team-1', teams: [] },
            projectId: 'project-1',
            systemChannelType: null,
            teamId: 'team-1',
          },
          id: 'thread-1',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    { runId: 'run-1', taskId: 'task-1' } as RunExecuteJobPayload,
  )

  assert.deepEqual(context?.boundAgentIds, ['agent-1', 'agent-2'])
  assert.equal(context?.commsConversationId, 'comms-conversation-1', 'a Clients agent thread knows its conversation')
  assert.deepEqual(bindingQueries, [{
    select: { agentId: true },
    where: { channelId: 'channel-1' },
  }])

})

test('loadRunContext carries the mailbox when the thread is an email conversation', async () => {
  const prisma = {
    agentBinding: { findMany: async () => [{ agentId: 'agent-1' }] },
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
          id: 'agent-1',
          model: null,
          name: 'Support',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
        id: 'run-1',
        replyPlacement: null,
        tasks: [{ id: 'task-1' }],
        thread: {
          channel: {
            id: 'channel-1',
            organizationId: 'org-1',
            project: { channelRoot: false, teamId: 'team-1', teams: [] },
            projectId: 'project-1',
            systemChannelType: 'agent_email',
            teamId: 'team-1',
          },
          id: 'thread-1',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    { runId: 'run-1', taskId: 'task-1' } as RunExecuteJobPayload,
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
          id: 'agent-1',
          model: null,
          name: 'Writer',
          parentAgentId: null,
          provider: null,
          runLimits: null,
          systemManaged: true,
          systemPrompt: null,
        },
        createdAt: new Date('2026-09-02T00:00:00.000Z'),
        id: 'run-1',
        replyPlacement: null,
        tasks: [{ id: 'task-1' }],
        thread: {
          channel: {
            id: 'channel-1',
            organizationId: 'org-1',
            project: { channelRoot: false, teamId: 'team-1', teams: [] },
            projectId: 'project-1',
            systemChannelType: null,
            teamId: 'team-1',
          },
          id: 'thread-1',
        },
      }),
    },
  } as unknown as PrismaClient

  const context = await loadRunContext(
    prisma,
    { runId: 'run-1', taskId: 'task-1' } as RunExecuteJobPayload,
  )

  assert.equal(context?.emailMailboxId, null)
  assert.equal(context?.emailConversationId, null)
  assert.equal(context?.commsConversationId, null)
})
