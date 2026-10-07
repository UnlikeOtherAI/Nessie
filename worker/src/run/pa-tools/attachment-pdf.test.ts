import assert from 'node:assert/strict'
import test from 'node:test'

import { MAX_TOOL_RESULT_CHARS } from '../tool-util.js'
import { PDF_READ_MAX_PAGES, PDF_READ_MAX_TEXT_CHARS, renderPdfPages } from './attachment-pdf.js'

test('a short PDF is shown whole, page by page', () => {
  assert.deepEqual(renderPdfPages({ pageCount: 2, pages: ['Invoice 7', 'Total 42.00'] }), [
    'content (pages 1–2 of 2):',
    '--- page 1 ---\nInvoice 7',
    '--- page 2 ---\nTotal 42.00',
  ])
  assert.equal(renderPdfPages({ pageCount: 1, pages: ['Receipt'] })[0], 'content (page 1 of 1):')
})

test('a 60-page PDF shows its 40 read pages and says where it stopped', () => {
  const pages = Array.from({ length: PDF_READ_MAX_PAGES }, (_, index) => `page text ${index + 1}`)
  const lines = renderPdfPages({ pageCount: 60, pages })
  assert.equal(lines[0], 'content (showing pages 1–40 of 60 — only the first 40 pages are read):')
  assert.equal(lines.length, 41)
  assert.equal(lines[40], '--- page 40 ---\npage text 40')
})

test('text past the bound stops at a whole page and says so', () => {
  const pages = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)]
  const lines = renderPdfPages({ pageCount: 9, pages }, 120)
  assert.equal(lines[0], 'content (showing pages 1–2 of 9 — the rest did not fit in one answer):')
  assert.deepEqual(lines.slice(1), [`--- page 1 ---\n${'a'.repeat(40)}`, `--- page 2 ---\n${'b'.repeat(40)}`])
})

test('a first page longer than the bound shows its beginning', () => {
  const lines = renderPdfPages({ pageCount: 3, pages: ['x'.repeat(500), 'y'] }, 100)
  assert.equal(lines[0], 'content (showing the beginning of page 1 of 3 — the rest did not fit in one answer):')
  assert.equal(lines[1]?.length, 100)
})

test('a scan answers "no text layer" rather than nothing', () => {
  assert.deepEqual(renderPdfPages({ pageCount: 2, pages: ['', '  \n '] }), [
    'content=(no text layer: its 2 pages hold no text — this PDF is a scan or pictures of pages, '
    + 'so nothing here can be read as text. Flag it for a person to read.)',
  ])
  const long = renderPdfPages({ pageCount: 73, pages: Array.from({ length: 40 }, () => '') })
  assert.match(long[0] ?? '', /^content=\(no text layer: pages 1–40 of 73 hold no text/)
  const single = renderPdfPages({ pageCount: 1, pages: [''] })
  assert.match(single[0] ?? '', /^content=\(no text layer: its 1 page holds no text/)
})

test('a page without text among pages with text is marked, not dropped', () => {
  assert.deepEqual(renderPdfPages({ pageCount: 2, pages: ['Signed', ''] }), [
    'content (pages 1–2 of 2):',
    '--- page 1 ---\nSigned',
    '--- page 2 ---\n(no text layer on this page)',
  ])
})

test('the text bound sits under the loop\'s cut, so a stop is always said here', () => {
  assert.ok(PDF_READ_MAX_TEXT_CHARS < MAX_TOOL_RESULT_CHARS)
  const pages = Array.from({ length: 40 }, () => 'z'.repeat(2_000))
  const output = renderPdfPages({ pageCount: 40, pages }).join('\n')
  assert.ok(output.length <= MAX_TOOL_RESULT_CHARS - 1_000, `${output.length} characters`)
  assert.match(output, /^content \(showing pages 1–\d+ of 40 — the rest did not fit in one answer\):/)
})
