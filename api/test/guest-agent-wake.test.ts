import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { attachGuestReach, NO_SELECTED_TEAM_ID } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { enqueueMessageAgentWake } from '../src/services/message-agent-wake.js'
import type { CreateThreadMessageInput } from '../src/services/message-create-contract.js'

/** Any read or write on this transaction fails the test. */
const untouchedTransaction = new Proxy({}, {
  get: (_target, property) => {
    throw new Error(`the wake touched the transaction (${String(property)})`)
  },
}) as Prisma.TransactionClient

/**
 * Until agents answer guests (phase 5 of docs/plans/2026-12-17-project-guests),
 * a guest's post enqueues no agent work, so it never sits in the queue being
 * refused as if its author had to sign in again.
 */
test('a project guest’s post wakes no agent', async () => {
  const tenant = { organizationId: 'org-1', teamId: NO_SELECTED_TEAM_ID }
  attachGuestReach(tenant, { teamId: 'team-1', projectIds: ['project-1'] })
  const actorContext = {
    actor: { actorId: 'guest-1', actorType: 'user', roles: ['guest'] },
    tenant,
    actionContext: { requestId: 'request-1' },
  } as unknown as AuthorizedActionContext
  await enqueueMessageAgentWake(untouchedTransaction, {
    input: { actorContext, content: 'Can you check the brief?', threadId: 'thread-1' } as CreateThreadMessageInput,
    message: { id: 'message-1', role: 'user' },
    channelId: 'channel-1',
    channelAgents: [{ id: 'agent-1', name: 'Helper', role: 'assistant', systemPrompt: null }],
    agentMentions: [],
  })
})
