import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { parseAttachmentTextRange, readAttachmentText } from './attachment-text.js'

test('a large pasted file reads in bounded ranges with explicit continuation', async () => {
  const source = 'const answer = 42;\n'.repeat(4_000)
  const firstStream = Readable.from(Buffer.from(source))
  const first = await readAttachmentText(firstStream, parseAttachmentTextRange({}))
  assert.equal(first.lines[1], source.slice(0, 8_000))
  assert.match(first.lines[0]!, /offset=0, characters=8000, more available; continue with offset=8000/)
  assert.equal(firstStream.destroyed, true)

  const next = await readAttachmentText(Readable.from(Buffer.from(source)),
    parseAttachmentTextRange({ offset: 8_000, limit: 40 }))
  assert.equal(next.lines[1], source.slice(8_000, 8_040))
  assert.match(next.lines[0]!, /continue with offset=8040/)
})

test('Unicode offsets survive UTF-8 chunks and supplementary characters', async () => {
  const source = Buffer.from('Žluťoučký 🐱 konec')
  const chunks = Array.from(source, (byte) => Buffer.from([byte]))
  const first = await readAttachmentText(Readable.from(chunks), parseAttachmentTextRange({ limit: 11 }))
  assert.equal(first.lines[1], 'Žluťoučký 🐱')
  assert.match(first.lines[0]!, /continue with offset=11/)
  const rest = await readAttachmentText(Readable.from(chunks), parseAttachmentTextRange({ offset: 11 }))
  assert.equal(rest.lines[1], ' konec')
  assert.match(rest.lines[0]!, /end of file/)
  assert.equal(rest.downloadedBytes, source.byteLength)
})

test('a short or empty file and an exact end boundary do not claim more content', async () => {
  for (const source of ['', 'hello']) {
    const result = await readAttachmentText(Readable.from(Buffer.from(source)), parseAttachmentTextRange({ limit: 5 }))
    assert.deepEqual(result.lines, ['content:', source])
  }
  const beyond = await readAttachmentText(Readable.from(Buffer.from('hello')),
    parseAttachmentTextRange({ offset: 10 }))
  assert.equal(beyond.lines[1], '')
  assert.match(beyond.lines[0]!, /end of file/)
})

test('reading a range stops consuming and closes its source', async () => {
  let produced = 0
  let closed = false
  async function* source() {
    try {
      while (produced < 100) {
        produced += 1
        yield Buffer.from('x'.repeat(1_024))
      }
    } finally {
      closed = true
    }
  }
  const stream = Readable.from(source(), { highWaterMark: 1 })
  const result = await readAttachmentText(stream, parseAttachmentTextRange({ limit: 10 }))
  await new Promise<void>((resolve) => stream.closed ? resolve() : stream.once('close', resolve))
  assert.equal(result.lines[1], 'x'.repeat(10))
  assert.ok(produced < 100)
  assert.equal(closed, true)
})

test('storage failure releases the stream and does not fabricate a partial success', async () => {
  const stream = Readable.from((async function* () {
    yield Buffer.from('short')
    throw new Error('storage disconnected')
  })())
  await assert.rejects(readAttachmentText(stream, parseAttachmentTextRange({})), /storage disconnected/)
  assert.equal(stream.destroyed, true)
})

test('invalid ranges are rejected', () => {
  for (const input of [{ offset: -1 }, { offset: 0.5 }, { limit: 0 }, { limit: 12_001 }, { limit: 'all' }]) {
    assert.throws(() => parseAttachmentTextRange(input))
  }
  assert.deepEqual(parseAttachmentTextRange({}), { offset: 0, limit: 8_000 })
})

test('even a maximum range of supplementary characters fits inside the tool-result budget', async () => {
  const result = await readAttachmentText(Readable.from(Buffer.from('🐱'.repeat(12_001))),
    parseAttachmentTextRange({ limit: 12_000 }))
  assert.equal(Array.from(result.lines[1]!).length, 12_000)
  assert.ok(result.lines.join('\n').length < 30_000, 'leave room for metadata below the 32,000-character tool cap')
  assert.match(result.lines[0]!, /continue with offset=12000/)
})
