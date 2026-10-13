import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient, Prisma } from '@prisma/client'
import { filterCompanyChatDerivedRecords } from '../src/company-chat-derived-content.js'

const recentId = '11111111-1111-4111-8111-111111111111'
const oldId = '22222222-2222-4222-8222-222222222222'
const foreignId = '33333333-3333-4333-8333-333333333333'
const records = [
  { id: 'current', metadata: { memory_origin: 'post_run_consolidation', source_message_ids: [recentId] } },
  { id: 'fresh-copy-of-old-chat', metadata: { memory_origin: 'post_run_consolidation', source_message_ids: [oldId] } },
  { id: 'mixed', metadata: { source_message_ids: [recentId, oldId] } },
  { id: 'explicit-old-preference', metadata: { memory_origin: 'agent_memory_save', source_message_id: oldId } },
  { id: 'foreign', metadata: { source_message_ids: [foreignId] } },
  { id: 'untraceable-derived', metadata: { memory_origin: 'post_run_consolidation' } },
  { id: 'independent-document', metadata: { document_kind: 'customer-note' } },
]

test('fresh copies and preferences inherit the actual source history window, independent documents retain their ACL', async () => {
  let where: Prisma.MessageWhereInput | undefined
  const prisma = { message: { findMany: async (query: { where: Prisma.MessageWhereInput }) => {
    where = query.where
    return [{ id: recentId }]
  } } } as unknown as Pick<PrismaClient, 'message'>
  const limited = { kind: 'limited' as const, since: new Date('2026-09-29T12:00:00Z') }
  const visible = await filterCompanyChatDerivedRecords(prisma, 'company', records, limited)
  assert.deepEqual(visible.map(row => row.id), ['current', 'independent-document'])
  assert.deepEqual(where?.createdAt, { gte: limited.since })
  assert.deepEqual(where?.thread, { channel: { organizationId: 'company' } })
  assert.deepEqual((await filterCompanyChatDerivedRecords(prisma, 'company', records,
    { ...limited, kind: 'unavailable' })).map(row => row.id), visible.map(row => row.id))
  assert.deepEqual(await filterCompanyChatDerivedRecords(prisma, 'company', records,
    { kind: 'full', since: null }), records, 'Restoration returns the original retained records.')
  assert.deepEqual((await filterCompanyChatDerivedRecords(prisma, 'company', records,
    { kind: 'full', since: null, validUntil: new Date(Date.now() - 1) })).map(row => row.id),
  visible.map(row => row.id), 'An expired full receipt cannot restore saved old chat copies.')
})
