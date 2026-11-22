import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { investigationNote } from '../src/run/execute/investigation-note.js'

export const checkpointSearchEvidence = async (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext; userId: string; questionId: string; runId: string; threadId: string; channelId: string
}) => {
  const url = 'https://example.org/opening-hours'
  const metadata = (snippet: string) => ({ webSearch: { schemaVersion: 1, provider: 'fixture',
    query: 'hours', count: 1, page: 1, hasMore: false, results: [{ title: 'Hours', url, position: 1, snippet }] } })
  const source = await prisma.message.create({ data: { threadId: input.threadId, role: 'assistant',
    metadata: metadata('Open until 18:00'), content: 'Search results' } })
  const record = { selection: { kind: 'search' as const, messageId: source.id, query: 'hours', page: 1, url } }
  await prisma.message.update({ where: { id: input.questionId }, data: { userId: input.userId,
    role: 'user', metadata: { authorship: 'person', investigation: record } } })
  const selected = await investigationNote(prisma, record, { sourceActor: input.actor,
    organizationId: input.actor.tenant.organizationId, channelId: input.channelId, threadId: input.threadId })
  assert.ok(selected.citation)
  await prisma.runCheckpoint.update({ where: { runId: input.runId }, data: { sources: {
    version: 1, links: [], investigationReceipts: [{ questionId: input.questionId, sourceMessageId: source.id,
      evidenceHash: hashJsonValue(selected.note) }] } } })
  return (snippet: string) => prisma.message.update({ where: { id: source.id }, data: { metadata: metadata(snippet) } })
}
