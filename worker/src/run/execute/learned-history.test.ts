import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { LearnedRecall } from '../learned-memory.js'
import { filterCompanyLearnedRecall } from './learned-history.js'

const messageId = '11111111-1111-4111-8111-111111111111'
const oldMessageId = '22222222-2222-4222-8222-222222222222'
const thoughtId = '33333333-3333-4333-8333-333333333333'
const entry = (recordId: string, kind: 'message' | 'knowledge_version', id: string) => ({
  recordId, revisionId: `${recordId}:revision`, role: 'preference' as const, agentSpecific: true,
  slot: null, text: 'Synthetic retained content',
  sources: [{ epoch: 1, id, kind, revision: 'revision', rootId: 'root', scopeKey: 'channel:room' }],
})

test('learned cards use original chat pointers; untraceable external recall waits for full access', async () => {
  const recall: LearnedRecall = {
    entries: [entry('current-chat', 'message', messageId), entry('fresh-copy-old-chat', 'message', oldMessageId),
      entry('independent-document', 'knowledge_version', 'document-version'),
      { ...entry('untraceable', 'message', messageId), sources: [] },
      entry(`nessie-thought:${thoughtId}`, 'message', messageId)],
    slots: [], descriptors: [], scopes: [], unavailable: false,
  }
  const prisma = {
    thought: { findMany: async () => [{ id: thoughtId,
      metadata: { memory_origin: 'post_run_consolidation', source_message_ids: [oldMessageId] } }] },
    message: { findMany: async () => [{ id: messageId }] },
  } as unknown as PrismaClient
  const limited = { kind: 'limited' as const, since: new Date('2026-09-29T12:00:00Z') }
  const visible = await filterCompanyLearnedRecall(prisma, 'company', recall, limited)
  assert.deepEqual(visible.entries.map(item => item.recordId), ['current-chat', 'independent-document'])
  assert.deepEqual((await filterCompanyLearnedRecall(prisma, 'company', recall,
    { ...limited, kind: 'unavailable' })).entries, visible.entries)
  assert.equal(await filterCompanyLearnedRecall(prisma, 'company', recall, { kind: 'full', since: null }), recall,
    'Full access restores original entries without deleting memory authority records.')
  assert.deepEqual((await filterCompanyLearnedRecall(prisma, 'company', recall,
    { kind: 'full', since: null, validUntil: new Date(Date.now() - 1) })).entries, visible.entries,
  'External recall arriving after receipt expiry cannot use the full-access shortcut.')
})
