import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { postReferenceList } from './reference-list.js'

test('posting stores private locators separately, publishes a generic twin, and deduplicates a replay', async () => {
  const agentId = randomUUID()
  const run = { id: randomUUID(), threadId: randomUUID() }
  const messageId = randomUUID()
  const channel = { id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), visibility: 'private' }
  const pages = [randomUUID(), randomUUID()]
  const messages: { content: string; metadata: Record<string, unknown> }[] = []
  const events: unknown[] = []
  const stored: unknown[] = []
  const tx = {
    $executeRaw: async () => 1,
    message: {
      findUnique: async () => stored.length ? { referenceSources: stored[0] } : null,
      create: async ({ data }: { data: (typeof messages)[number] }) => {
        messages.push(data)
        return { id: messageId, ...data, createdAt: new Date() }
      },
      update: async ({ where, data }: { where: { id: string }; data: { referenceSources: unknown } }) => {
        stored.push({ messageId: where.id, sources: data.referenceSources })
        return { id: where.id }
      },
    },
  }
  const context = { agentId, run, channel, toolCallId: 'search-result',
    runContext: { run, channel, agent: { id: agentId },
      boundAgentIds: [], consumedSources: createConsumedSourceSink() },
    prisma: { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) },
    realtimeTransport: { publishWs: async (_: unknown, event: unknown) => { events.push(event) } },
  } as unknown as BuiltinToolRuntimeContext
  const sources = { kind: 'documents' as const, publishedOnly: true, pageIds: pages }
  await postReferenceList(context, sources)
  await postReferenceList(context, sources)
  assert.deepEqual(stored, [{ messageId, sources }])
  assert.equal(messages.length, 1)
  assert.deepEqual(messages[0]?.metadata.referenceList, { schemaVersion: 1, kind: 'documents' })
  assert.equal(messages[0]?.content, 'Document search results')
  assert.equal(events.length, 1)
  for (const id of pages) assert.ok(!JSON.stringify([messages, events]).includes(id))
})
