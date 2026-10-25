import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { documentTextSections } from '@nessie/knowledge'
import { DOCUMENT_SOURCE_MAX_BYTES } from '@nessie/schemas'
import { readDocumentInSections, type DocumentReaderMessage } from '../src/documents/section-reader.js'
import { readDocumentBytes } from '../src/documents/source.js'
import { chooseDocumentResearchModel } from '../src/documents/research-model.js'
import { buildPdf } from './pdf-fixture.js'

const collect = async (bytes: Buffer, filename: string, startPage = 0, skipSections = 0) => {
  const messages: DocumentReaderMessage[] = []
  await readDocumentInSections({ bytes, filename, mime: 'application/octet-stream', startPage, skipSections },
    async message => { messages.push(message) })
  return messages
}

test('sections preserve Unicode, exact boundaries, tails and empty PDF pages', () => {
  const text = `${'😀'.repeat(6_000)}Tail č 100%_value`
  const sections = [...documentTextSections(text)]
  assert.equal(sections.length, 2)
  assert.equal(sections[0]!.content.length, 12_000)
  assert.equal(sections[0]!.endOffset, 6_000)
  assert.equal(sections[1]!.startOffset, 6_000)
  assert.equal(sections.map(section => section.content).join(''), text)
  assert.equal([...documentTextSections('', 3, 42, 9)][0]!.pageNumber, 9)
  assert.equal([...documentTextSections('x'.repeat(6_000), 0, 0, 1)].length, 1)
})

test('whole-file reader reaches PDF page 65 and resumes at the acknowledged page', async () => {
  const bytes = buildPdf(Array.from({ length: 65 }, (_, i) => `Original page ${i + 1}`))
  const messages = await collect(bytes, 'long.pdf', 39)
  const pages = messages.filter(message => message.kind === 'page')
  assert.equal(pages.length, 26)
  assert.equal(pages[0]!.page, 40)
  assert.equal(pages.at(-1)!.text, 'Original page 65')
  assert.ok(pages.every(page => !page.ocrBytes))
  assert.equal(messages.at(-1)!.kind, 'done')
})

test('OCR receives one physical page with stable bytes and its original page number', async () => {
  const bytes = buildPdf(['Native', null, 'Last'])
  const first = (await collect(bytes, 'mixed.pdf')).find(message => message.kind === 'page' && message.page === 2)
  const second = (await collect(bytes, 'mixed.pdf', 1)).find(message => message.kind === 'page' && message.page === 2)
  assert.ok(first?.kind === 'page' && first.ocrBytes)
  assert.ok(second?.kind === 'page' && second.ocrBytes)
  assert.equal((await PDFDocument.load(first.ocrBytes)).getPageCount(), 1)
  const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')
  assert.equal(hash(first.ocrBytes), hash(second.ocrBytes))
})

test('text beyond the former 500k output bound is available and prefix resume does not repeat it', async () => {
  const bytes = Buffer.from(`${'a'.repeat(510_000)}Exact tail invoice 9`)
  const messages = await collect(bytes, 'large.txt', 0, 84)
  const sections = messages.flatMap(message => message.kind === 'sections' ? message.sections : [])
  assert.equal(sections[0]!.index, 84)
  assert.match(sections.at(-1)!.text, /Exact tail invoice 9$/)
  assert.equal(sections.map(section => section.text).join(''), bytes.toString().slice(84 * 6_000))
})

test('readable Apple content uses the same section protocol as agent research', async () => {
  const bytes = await readFile(new URL('./fixtures/documents/sample.pages', import.meta.url))
  const messages = await collect(bytes, 'sample.pages')
  assert.match(messages.flatMap(message => message.kind === 'sections' ? message.sections.map(s => s.text) : []).join(''),
    /Hello World from Pages/)
})

test('the consumer can fail or stop a native reader without acknowledging more pages', async () => {
  let pages = 0
  await assert.rejects(readDocumentInSections({ bytes: buildPdf(['one', 'two']), filename: 'x.pdf',
    mime: 'application/pdf', startPage: 0, skipSections: 0 }, async message => {
    if (message.kind === 'page') { pages++; throw new Error('Database commit failed') }
  }), /Database commit failed/)
  assert.equal(pages, 1)
  const controller = new AbortController()
  controller.abort(new Error('Person stopped the run'))
  await assert.rejects(readDocumentInSections({ bytes: Buffer.from('x'), filename: 'x.txt', mime: 'text/plain',
    startPage: 0, skipSections: 0 }, async () => undefined, controller.signal), /Person stopped/)
})

test('large source reads pass the old 20 MiB bound and stop at the new actual-byte bound', async () => {
  const bytes = await readDocumentBytes(Readable.from([Buffer.alloc(21 * 1024 * 1024)]), DOCUMENT_SOURCE_MAX_BYTES)
  assert.equal(bytes.length, 21 * 1024 * 1024)
  const stream = Readable.from([Buffer.alloc(8), Buffer.alloc(9)])
  await assert.rejects(readDocumentBytes(stream, 16), /extraction limit/)
  assert.equal(stream.destroyed, true)
})


test('research chooses a listed helper by published rates and never treats unknown pricing as free', () => {
  const models = ['expensive', 'cheap', 'unknown'].map(model => ({ provider: 'allowed', providerDisplayName: 'Allowed',
    model, displayName: model }))
  const rates = [{ provider: 'allowed', model: 'expensive', inputPerMillion: 5, outputPerMillion: 10 },
    { provider: 'allowed', model: 'cheap', inputPerMillion: 0.1, outputPerMillion: 0.2 },
    { provider: 'allowed', model: 'unknown', inputPerMillion: null, outputPerMillion: null }]
  assert.deepEqual(chooseDocumentResearchModel(models, rates), { model: 'cheap', provider: 'allowed' })
  assert.equal(chooseDocumentResearchModel(models, rates, 'unknown'), null)
  assert.equal(chooseDocumentResearchModel(models.filter(model => model.model !== 'cheap'), rates)?.model, 'expensive')
  assert.equal(chooseDocumentResearchModel(models, rates, 'cheap', 'blocked'), null)
})


test('blank Word paragraphs and whitespace-only files report no extracted text', async () => {
  const blank = await readFile(new URL('./fixtures/documents/blank.docx', import.meta.url))
  for (const [bytes, filename] of [[blank, 'blank.docx'], [Buffer.from(' \n\t'), 'blank.txt']] as const) {
    const messages = await collect(bytes, filename)
    assert.equal(messages.some(message => message.kind === 'sections'), false)
    assert.equal(messages.at(-1)!.kind, 'done')
  }
})
