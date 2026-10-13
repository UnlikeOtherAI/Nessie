import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { registerAgentEmailDraftRoutes } from '../src/routes/agent-email-draft.js'

const ids = { org: randomUUID(), team: randomUUID(), agent: randomUUID(), mailbox: randomUUID(),
  user: randomUUID(), approval: randomUUID(), conversation: randomUUID() }
const frozen = {
  to: ['original@example.test'], cc: ['copy@example.test'], bcc: ['hidden@example.test'],
  subject: 'Reviewed subject', text: 'Reviewed body',
  frozenEmailSend: {
    version: 1, scope: 'agent_send', requireAdmission: false, originalArgs: { text: 'Reviewed body' },
    mailboxId: ids.mailbox, conversationId: ids.conversation, principalUserId: ids.user,
    sourceMessageId: null, sources: [],
  },
}

const makeApp = (options: { args?: unknown; actorId?: string; active?: boolean } = {}) => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => options.active === false ? null : { id: ids.user },
      findUnique: async () => options.active === false ? null : { role: 'owner', deactivatedAt: null },
    },
    teamMember: { count: async () => 1 },
    agent: {
      findFirst: async () => ({ id: ids.agent, organizationId: ids.org, ownerUserId: null,
        systemManaged: true, agentKind: 'shared', visibility: 'team', parentAgentId: null }),
      findUniqueOrThrow: async () => ({ agentKind: 'shared', name: 'Research' }),
    },
    agentMailbox: { findFirst: async () => ({ id: ids.mailbox, agentId: ids.agent, teamId: ids.team,
      principalUserId: null, address: 'research@team.org.nessie.works', displayName: 'Research' }) },
    approvalRequest: { findFirst: async () => ({ id: ids.approval, agentId: ids.agent,
      requiredApproverUserId: ids.user, context: { emailConversationId: ids.conversation },
      resumeState: { args: options.args ?? frozen }, status: 'pending', expiresAt: new Date('2036-01-01') }) },
    // A later normal or spam message must never be consulted while reviewing a frozen draft.
    emailMessage: { findFirst: async () => { throw new Error('Preview consulted a newer email') } },
    emailConversation: { findUnique: async () => { throw new Error('Preview consulted mutable conversation') } },
  } as unknown as PrismaClient
  const app = Fastify()
  registerAgentEmailDraftRoutes(app, { prisma, requireActorContext: () => ({
    actor: { actorId: options.actorId ?? ids.user, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: ids.org, teamId: ids.team }, actionContext: {},
  }) as AuthorizedActionContext } as never)
  return app
}

test('hosted preview uses the exact frozen addresses, subject and body without reading later mail', async () => {
  const app = makeApp()
  try {
    const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
    assert.equal(response.statusCode, 200, response.body)
    const draft = response.json().data
    for (const field of ['to', 'cc', 'bcc', 'subject', 'text'] as const) assert.deepEqual(draft[field], frozen[field])
    assert.equal(response.headers['cache-control'], 'private, no-store')
  } finally { await app.close() }
})

test('hosted preview refuses unbound drafts, a different mailbox and a different approver', async () => {
  for (const [options, expected] of [
    [{ args: { text: 'Old unbound draft' } }, 409],
    [{ args: { ...frozen, frozenEmailSend: { ...frozen.frozenEmailSend, mailboxId: randomUUID() } } }, 404],
    [{ actorId: randomUUID() }, 404],
    [{ active: false }, 404],
  ] as const) {
    const app = makeApp(options)
    try {
      const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
      assert.equal(response.statusCode, expected, response.body)
      assert.equal(response.headers['cache-control'], 'private, no-store')
    } finally { await app.close() }
  }
})
