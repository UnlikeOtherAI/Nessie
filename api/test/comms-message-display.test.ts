import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { CommsMessage as MessageRow, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { HistoricalPeopleReadError, UoaRosterRejectedError } from '@nessie/team-admin'
import { serializeCommsMessageRows } from '../src/services/comms/message-page.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const authorId = randomUUID()
const conversationId = randomUUID()
const identity = { organizationId: 'original-org', subject: 'original-viewer', teamId: 'team', tokenVersion: 2 }
const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: viewerId, roles: ['member'] },
  tenant: { organizationId }, actionContext: { requestId: 'message-display', uoaIdentity: identity } }
const row = (extra: Partial<MessageRow> = {}): MessageRow => ({ id: randomUUID(), conversationId,
  kind: 'outbound', authorUserId: authorId, authorAgentId: null, authorLabel: 'Copied human snapshot',
  body: 'Verbatim customer history', occurredAt: new Date('2026-10-15T09:00:00Z'), streamId: null,
  deliveredAt: null, readAt: null, deliveryState: null, attachmentSummary: null, providerDeletedAt: null,
  deliveryErrorCode: null, ...extra }) as MessageRow
const fake = (local = false, sourceOrg = organizationId): PrismaClient => ({
  commsConversation: { findMany: async () => [{ id: conversationId, organizationId: sourceOrg }] },
  organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return where.id.in.map(id => ({ id, uoaSub: local ? null : id === viewerId ? identity.subject : 'human-author',
      displayName: 'Locally owned person', avatarUrl: null, avatarAttachmentId: null }))
  } },
  agent: { findMany: async () => [{ id: 'product-agent', name: 'Product agent name' }] },
}) as unknown as PrismaClient

test('human null cannot resurrect snapshots and duplicate authors share one original-viewer read', async () => {
  const messages = [row(), row({ kind: 'note' })]
  let reads = 0
  const projected = await serializeCommsMessageRows(fake(), organizationId, messages, actor, {
    readDisplay: async input => {
      reads += 1
      assert.deepEqual(input.identity, identity)
      assert.equal(input.externalOrgId, identity.organizationId)
      return { id: input.subject, name: null, deleted: false }
    },
  })
  assert.equal(reads, 1)
  assert.deepEqual(projected.map(message => [message.id, message.authorUserId, message.authorLabel, message.body]),
    messages.map(message => [message.id, authorId, null, message.body]))
  assert.equal(messages[0]?.authorLabel, 'Copied human snapshot')
})

test('customer, provider and product-agent authority is unchanged and needs no human display lookup', async () => {
  const messages = [row({ kind: 'inbound', authorLabel: 'Customer label' }),
    row({ authorUserId: null, authorLabel: 'Provider label' }),
    row({ authorAgentId: 'product-agent', authorLabel: 'Old agent name' })]
  const projected = await serializeCommsMessageRows(fake(), organizationId, messages, actor, {
    readDisplay: async () => { assert.fail('these structural kinds are not human authors') },
  })
  assert.deepEqual(projected.map(message => [message.authorKind, message.authorLabel]),
    [['customer', 'Customer label'], ['provider', 'Provider label'], ['agent', 'Product agent name']])
})

test('former, renamed and unresolved human authors retain IDs/content/order without copied fallback', async () => {
  for (const name of ['Former member', 'Přejmenovaný člověk', null]) {
    const [projected] = await serializeCommsMessageRows(fake(), organizationId, [row()], actor, {
      readDisplay: async input => ({ id: input.subject, name, deleted: false }),
    })
    assert.equal(projected?.authorLabel, name)
    assert.equal(projected?.authorUserId, authorId)
  }
  const [missing] = await serializeCommsMessageRows(fake(), organizationId, [row()], actor, {
    readDisplay: async () => { throw new UoaRosterRejectedError('missing target', 404) },
  })
  assert.equal(missing?.authorLabel, null)
  assert.equal(missing?.authorUserId, authorId)
})

test('foreign source provenance refuses before identity IO and no-IdP names remain locally owned', async () => {
  await assert.rejects(serializeCommsMessageRows(fake(false, randomUUID()), organizationId, [row()], actor, {
    readDisplay: async () => { assert.fail('foreign original source') },
  }), (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  const [local] = await serializeCommsMessageRows(fake(true), organizationId, [row()], actor, {
    readDisplay: async () => { assert.fail('local identity') },
  })
  assert.equal(local?.authorLabel, 'Locally owned person')
})

test('original viewer refusal and dependency outage stay explicit and sanitized', async () => {
  for (const status of [403, 503] as const) {
    await assert.rejects(serializeCommsMessageRows(fake(), organizationId, [row()], actor, {
      readDisplay: async () => { throw new UoaRosterRejectedError('sensitive detail', status) },
    }), (error: unknown) => error instanceof HistoricalPeopleReadError
      && error.statusCode === status && !error.message.includes('sensitive'))
  }
})
