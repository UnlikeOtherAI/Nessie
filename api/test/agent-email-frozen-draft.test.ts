import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { hashJsonValue } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { registerAgentEmailDraftRoutes } from '../src/routes/agent-email-draft.js'

const ids = { org: randomUUID(), team: randomUUID(), agent: randomUUID(), mailbox: randomUUID(),
  user: randomUUID(), approval: randomUUID(), conversation: randomUUID(), file: randomUUID() }
const frozen = {
  to: ['original@example.test'], cc: ['copy@example.test'], bcc: ['hidden@example.test'],
  subject: 'Reviewed subject', text: 'Reviewed body',
  frozenEmailSend: {
    version: 1, scope: 'agent_send', requireAdmission: false, originalArgs: { text: 'Reviewed body' },
    mailboxId: ids.mailbox, conversationId: ids.conversation, principalUserId: ids.user,
    sourceMessageId: null, sources: [],
  },
}
const frozenFile = { sourceId: ids.file, filename: 'review.txt', mime: 'text/plain',
  digest: createHash('sha256').update('reviewed').digest('hex') }
const withFile = { ...frozen, attachmentIds: [ids.file], frozenEmailSend: { ...frozen.frozenEmailSend,
  originalArgs: { text: frozen.text, attachmentIds: [ids.file] }, attachments: [frozenFile] } }

const makeApp = (options: { args?: unknown; actorId?: string; active?: boolean;
  argsHash?: string; actorType?: 'agent' | 'user'; opened?: string[];
  attachment?: 'valid' | 'missing' | 'removed' | 'wrong-team' | 'unreadable';
  requiredApproverUserId?: string | null; role?: 'owner' | 'admin' | 'member'; personal?: boolean } = {}) => {
  const prisma = {
    user: { findUnique: async () => ({ uoaSub: null }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => options.active === false ? null : { id: ids.user },
      findUnique: async () => options.active === false ? null : { role: options.role ?? 'owner', deactivatedAt: null },
    },
    teamMember: { count: async () => 1 },
    agent: {
      findFirst: async () => ({ id: ids.agent, organizationId: ids.org, ownerUserId: null,
        systemManaged: true, agentKind: 'shared', visibility: 'team', parentAgentId: null,
        executionMode: options.personal ? 'external_mcp' : 'inference' }),
      findUniqueOrThrow: async () => ({ agentKind: 'shared', name: 'Research' }),
    },
    agentMailbox: { findFirst: async () => ({ id: ids.mailbox, agentId: ids.agent, teamId: ids.team,
      principalUserId: options.personal ? ids.user : null, address: 'research@team.org.nessie.works', displayName: 'Research' }) },
    approvalRequest: { findFirst: async () => ({ id: ids.approval, agentId: ids.agent,
      argsHash: options.argsHash ?? hashJsonValue(options.args ?? frozen),
      requiredApproverUserId: options.requiredApproverUserId === undefined ? ids.user : options.requiredApproverUserId,
      context: { emailConversationId: ids.conversation },
      resumeState: { args: options.args ?? frozen }, status: 'pending', expiresAt: new Date('2036-01-01') }) },
    // A later normal or spam message must never be consulted while reviewing a frozen draft.
    emailMessage: { findFirst: async () => { throw new Error('Preview consulted a newer email') } },
    emailConversation: { findUnique: async () => { throw new Error('Preview consulted mutable conversation') } },
    attachment: { findMany: async (query: { where: { removedAt: unknown } }) => {
      assert.equal(query.where.removedAt, null, 'preview must exclude removed files')
      if (options.attachment === 'missing' || options.attachment === 'removed') return []
      return [{ id: ids.file, organizationId: ids.org, uploaderId: ids.user,
        filename: 'review.txt', mime: 'text/plain', sizeBytes: 8n,
        messageId: options.attachment === 'wrong-team' ? randomUUID() : null }]
    } },
    smsDocument: { findFirst: async () => null },
    toolImageAttachment: { findUnique: async () => null },
    dashboardDataset: { findMany: async () => [] },
    dashboardSourceMaterial: { findMany: async () => [] },
    knowledgePageVersion: { findFirst: async () => null },
    commsStream: { findUnique: async () => null },
    message: { findFirst: async (query: unknown) => {
      assert.ok(JSON.stringify(query).includes(ids.team), 'source ACL must use the selected team')
      return null
    } },
  } as unknown as PrismaClient
  const app = Fastify()
  registerAgentEmailDraftRoutes(app, { prisma, fileService: { openStream: async (id: string) => {
    options.opened?.push(id)
    return options.attachment === 'unreadable' ? null : { stream: Readable.from(Buffer.from('reviewed')) }
  } }, requireActorContext: () => ({
    actor: { actorId: options.actorId ?? ids.user, actorType: options.actorType ?? 'user',
      roles: [options.role ?? 'owner'] },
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

test('hosted preview exposes only the exact frozen authorized attachment selection', async () => {
  const opened: string[] = []
  const app = makeApp({ args: withFile, attachment: 'valid', opened })
  try {
    const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.attachments, [{ kind: 'file', id: ids.file, name: 'review.txt',
      contentType: 'text/plain', sizeBytes: '8', downloadUrl: `/api/attachments/${ids.file}`,
      thumbnailUrl: null, width: null, height: null, fetch: null }])
    assert.deepEqual(opened, [ids.file])
  } finally { await app.close() }
})

test('hosted attachment review refuses lost access, removed bytes and changed frozen hashes', async () => {
  for (const [options, expected, expectedOpens] of [
    [{ actorId: randomUUID() }, 404, 0],
    [{ actorType: 'agent' }, 404, 0],
    [{ active: false }, 404, 0],
    [{ attachment: 'missing' }, 409, 0],
    [{ attachment: 'removed' }, 409, 0],
    [{ attachment: 'wrong-team' }, 409, 0],
    [{ attachment: 'unreadable' }, 409, 1],
    [{ argsHash: 'changed' }, 409, 0],
    [{ args: { ...withFile, frozenEmailSend: { ...withFile.frozenEmailSend,
      attachments: [{ ...frozenFile, digest: '0'.repeat(64) }] } } }, 409, 1],
    [{ args: { ...withFile, attachmentIds: [] } }, 409, 0],
  ] as const) {
    const opened: string[] = []
    const app = makeApp({ args: withFile, opened, ...options })
    try {
      const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
      assert.equal(response.statusCode, expected, response.body)
      assert.equal(opened.length, expectedOpens, 'a denied selection must not open bytes')
      assert.equal(response.json().data, undefined, 'a denied review must disclose no frozen draft')
      assert.equal(response.headers['cache-control'], 'private, no-store')
    } finally { await app.close() }
  }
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

test('ordinary frozen drafts preserve owner/admin fallback and a pinned steward distinct from the requester', async () => {
  const otherSteward = randomUUID()
  for (const options of [
    { requiredApproverUserId: null, role: 'owner' as const },
    { requiredApproverUserId: null, role: 'admin' as const, actorId: randomUUID() },
    { requiredApproverUserId: otherSteward, actorId: otherSteward },
  ]) {
    const app = makeApp(options)
    try {
      const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().data.to, frozen.to)
    } finally { await app.close() }
  }
  const member = makeApp({ requiredApproverUserId: null, role: 'member' })
  try { assert.equal((await member.inject(`/api/agent-email/approvals/${ids.approval}/draft`)).statusCode, 404) }
  finally { await member.close() }
})

test('external frozen drafts always require the exact personal owner even for organization admins', async () => {
  const args = { ...frozen, frozenEmailSend: { ...frozen.frozenEmailSend, scope: 'external_draft' } }
  for (const [options, expected] of [
    [{ personal: true, args, role: 'member' as const }, 200],
    [{ personal: true, args, requiredApproverUserId: null }, 404],
    [{ personal: true, args, actorId: randomUUID() }, 404],
    [{ args }, 404],
    [{ personal: true, args: { ...args, frozenEmailSend: {
      ...args.frozenEmailSend, principalUserId: randomUUID(),
    } } }, 404],
  ] as const) {
    const app = makeApp(options)
    try {
      const response = await app.inject(`/api/agent-email/approvals/${ids.approval}/draft`)
      assert.equal(response.statusCode, expected, response.body)
      assert.equal(response.headers['cache-control'], 'private, no-store')
    } finally { await app.close() }
  }
})
