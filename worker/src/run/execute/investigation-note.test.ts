import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, InvestigationRecord, WebSearchCard } from '@nessie/schemas'
import { hashJsonValue } from '@deep/agent'
import { assertInvestigationStillReadable, investigationNote } from './investigation-note.js'
import { citeInvestigatedEvidence } from './investigation-citation.js'

const card: WebSearchCard = {
  schemaVersion: 1, query: 'records', provider: 'test', count: 10, page: 1, hasMore: true,
  results: Array.from({ length: 10 }, (_, n) => ({
    position: n + 1, url: 'https://example.org/' + n, title: 'Source ' + n, snippet: String(n).repeat(900),
  })),
}
const selection = { kind: 'search' as const, messageId: '00000000-0000-4000-8000-000000000007', page: 1, query: card.query, url: card.results[7]!.url }
const input = { organizationId: 'org', channelId: 'room', threadId: 'thread',
  sourceActor: { tenant: { organizationId: 'org', teamId: 'team' }, actionContext: {}, actor: { actorType: 'user', actorId: 'person' } } as AuthorizedActionContext }

const read = (record: InvestigationRecord, readable = true) => investigationNote({
  message: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
    assert.equal(where.id, selection.messageId)
    assert.equal(where.threadId, 'thread')
    assert.equal(where.deletedAt, null)
    assert.deepEqual(where.thread, { channelId: 'room', channel: { organizationId: 'org' } })
    assert.deepEqual(where.disclosureSources, { every: { sourceChannelId: 'room' } })
    assert.deepEqual(where.OR, [{ basisScopes: { every: { OR: [
      { scopeType: 'channel', scopeId: 'room' }, { scopeType: 'team', scopeId: 'team' },
      { scopeType: 'organization', scopeId: 'org' },
    ] } } }])
    return readable ? { role: 'assistant', metadata: { webSearch: card } } : null
  } },
} as unknown as PrismaClient, record, input)

test('one result supplies the model evidence and the published citation', async () => {
  const { note, citation } = await read({ selection })
  assert.ok(citation)
  assert.ok(note.includes(card.results[7]!.snippet!))
  assert.ok(!note.includes(card.results[6]!.url))
  assert.ok(Buffer.byteLength(note) < Buffer.byteLength(JSON.stringify(card)) / 5)
  assert.equal(citation.url, selection.url)
  const answer = citeInvestigatedEvidence('These records cover the period.', [citation])
  assert.ok(answer.endsWith('[Source 7](<https://example.org/7>)'))
  assert.equal(citeInvestigatedEvidence(answer, [citation]), answer)
})

test('a replaced or unreadable result supplies neither evidence nor a citation', async () => {
  for (const result of [
    await read({ selection }, false), await read({ selection: { ...selection, url: 'https://example.org/gone' } }),
    await read({ selection: { ...selection, page: 2 }, pagedResult: card.results[4] }),
  ]) {
    assert.equal(result.citation, null)
    assert.ok(!result.note.includes('https://'))
  }
})

test('a source removed after prompt assembly prevents publishing its answer', async () => {
  const { note, citation } = await read({ selection })
  assert.ok(citation)
  const prisma = { message: { findFirst: async ({ where }: { where: { id: string } }) =>
    where.id === 'question' ? { role: 'user', userId: 'person', metadata: { authorship: 'person', investigation: { selection } } } : null,
  } } as unknown as PrismaClient
  await assert.rejects(assertInvestigationStillReadable(prisma, {
    ...citation, evidenceHash: hashJsonValue(note), questionId: 'question', sourceMessageId: selection.messageId,
  }, { ...input, files: {} as import('@nessie/runtime').FileService }), /no longer readable/)
})
