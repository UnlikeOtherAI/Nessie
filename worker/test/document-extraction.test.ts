import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { classifyUpload } from '@nessie/knowledge'
import { extractOfficeText } from '../src/documents/office-text.js'
import { DocumentOcrError, extractPdfDocument } from '../src/documents/pdf-extraction.js'
import { readPdfContent } from '../src/run/pa-tools/attachment-pdf.js'
import { buildPdf } from './pdf-fixture.js'

test('document types are admitted by filename and MIME, including RTF before text/*', () => {
  for (const extension of ['doc', 'docx', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp',
    'pages', 'numbers', 'key', 'rtf', 'epub', 'eml', 'msg']) {
    assert.notEqual(classifyUpload(`document.${extension}`, 'application/octet-stream'), 'unsupported', extension)
  }
  assert.equal(classifyUpload('upload', 'application/vnd.apple.pages'), 'document')
  assert.equal(classifyUpload('upload', 'Text/Rtf; charset=utf-8'), 'document')
  assert.equal(classifyUpload('unknown.bin', 'application/octet-stream'), 'unsupported')
})

test('a text PDF stays local and a mixed PDF only OCRs missing pages in order', async () => {
  const noOcr = async (): Promise<never> => { throw new Error('must not call OCR') }
  const plain = await extractPdfDocument(buildPdf(['Část textu', 'Native page']), noOcr)
  assert.equal(plain.pages[1], 'Native page')
  let selected: number[] | undefined
  const mixed = await extractPdfDocument(buildPdf(['Invoice 42', null, 'Total 75']), async (_bytes, pages) => {
    selected = pages
    return new Map([[1, 'Scanned signature: Jane']])
  })
  assert.deepEqual(selected, [1])
  assert.deepEqual(mixed.pages, ['Invoice 42', 'Scanned signature: Jane', 'Total 75'])
})

test('OCR failure retains local text, marks the tool result incomplete, and leaves indexing retryable', async () => {
  const bytes = buildPdf(['A readable page', null])
  const unavailable = async (): Promise<never> => { throw new Error('HTTP 503') }
  await assert.rejects(extractPdfDocument(bytes, unavailable), DocumentOcrError)
  const output = (await readPdfContent(bytes, unavailable)).join('\n')
  assert.match(output, /INCOMPLETE/)
  assert.match(output, /A readable page/)
  await assert.rejects(extractPdfDocument(bytes, async () => new Map()), /did not return requested page 2/)
})

test('reads only the requested PDF prefix for an attachment', async () => {
  const pdf = await extractPdfDocument(buildPdf(['Local', null, null]), async (_bytes, pages) => {
    assert.deepEqual(pages, [1])
    return new Map([[1, 'OCR page two']])
  }, 2)
  assert.equal(pdf.pageCount, 3)
  assert.deepEqual(pdf.pages, ['Local', 'OCR page two'])
})

test('real Apple Pages and Keynote containers are extracted locally', async () => {
  for (const [extension, expected] of [['pages', 'Hello World from Pages'], ['key', 'Hello World from Keynote']]) {
    const bytes = await readFile(new URL(`./fixtures/documents/sample.${extension}`, import.meta.url))
    assert.match(await extractOfficeText(bytes, `sample.${extension}`, 'application/octet-stream'), new RegExp(expected!))
  }
})

test('RTF is decoded rather than returned as binary or raw control words', async () => {
  const text = await extractOfficeText(Buffer.from('{\\rtf1\\ansi A readable \\b document\\b0.}'), 'sample.rtf', 'text/rtf')
  assert.match(text, /readable/)
  assert.match(text, /document/)
  assert.doesNotMatch(text, /\\rtf1/)
})
