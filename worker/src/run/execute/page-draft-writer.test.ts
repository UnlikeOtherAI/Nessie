import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PageDraftEventSchema, type PageDraftEvent } from '@nessie/schemas'
import { openPageDraftWriter } from './page-draft-writer.js'

const open = async (text: string, publish?: (event: PageDraftEvent) => Promise<void>) => {
  const events: PageDraftEvent[] = []
  const rows = new Map<string, { files: unknown; seq: number }>()
  const input = { draftId: randomUUID(), files: new Map([[null as string | null, text]]), mode: 'edit' as const,
    organizationId: randomUUID(), pageId: randomUUID(), runId: randomUUID() }
  const prisma = { knowledgePageLiveDraft: {
    create: async ({ data }: { data: { id: string; files: unknown; seq: number } }) => { rows.set(data.id, data) },
    updateMany: async ({ where, data }: { where: { id: string }; data: { files: unknown; seq: number } }) => {
      if (rows.has(where.id)) rows.set(where.id, data)
    },
    deleteMany: async ({ where }: { where: { id: string } }) => { rows.delete(where.id) },
  } }
  const writer = await openPageDraftWriter({ ...input, prisma: prisma as never,
    publish: publish ?? (async (event) => { events.push(PageDraftEventSchema.parse(event)) }) })
  return { events, input, rows, writer }
}

/** What a reader makes of the frames alone. */
const read = (events: PageDraftEvent[], start: string): string => events.reduce((text, event) =>
  event.type === 'splice' ? text.slice(0, event.at) + event.insert + text.slice(event.at + event.remove) : text, start)

test('neighbouring changes share a frame, and the frames rebuild the text in order', async () => {
  const { events, input, rows, writer } = await open('<h1>Shop</h1>')
  assert.equal(rows.size, 1)
  writer.add([{ path: null, at: 4, remove: 4, insert: '' }, { path: null, at: 4, remove: 0, insert: 'Bak' }])
  writer.add([{ path: null, at: 7, remove: 0, insert: 'ery' }])
  await writer.end('v2:0')
  assert.deepEqual(events.map((event) => event.type), ['start', 'splice', 'end'])
  assert.equal(read(events, '<h1>Shop</h1>'), '<h1>Bakery</h1>')
  assert.equal(writer.files.get(null), '<h1>Bakery</h1>')
  assert.deepEqual(events.at(-1), { type: 'end', pageId: input.pageId, draftId: input.draftId, saved: 'v2:0' })
  assert.equal(rows.size, 0)
})

test('more text than one notification holds goes out in numbered pieces that lose nothing', async () => {
  const { events, writer } = await open('')
  const text = '<p>Příliš žluťoučký kůň 🐎</p>'.repeat(600)
  writer.add([{ path: null, at: 0, remove: 0, insert: text }])
  await writer.end(null)
  const seqs = events.flatMap((event) => event.type === 'splice' ? [event.seq] : [])
  assert.ok(seqs.length > 1)
  assert.deepEqual(seqs, seqs.map((_, index) => index + 1))
  assert.equal(read(events, ''), text)
})

test('the snapshot names the last frame it contains', async () => {
  const { events, rows, writer } = await open('')
  writer.add([{ path: null, at: 0, remove: 0, insert: 'one' }])
  await new Promise((resolve) => setTimeout(resolve, 900))
  const [row] = [...rows.values()]
  const last = events.findLast((event) => event.type === 'splice')
  assert.deepEqual(row, { files: [{ path: null, text: 'one' }], seq: last?.type === 'splice' ? last.seq : -1 })
  await writer.end(null)
})

test('a lane that is down never stops the design from being written', async () => {
  const warn = console.warn
  console.warn = () => undefined
  try {
    const { writer } = await open('', async () => { throw new Error('the lane is down') })
    writer.add([{ path: null, at: 0, remove: 0, insert: 'text' }])
    await writer.end('v1:0')
    assert.equal(writer.files.get(null), 'text')
  } finally { console.warn = warn }
})
