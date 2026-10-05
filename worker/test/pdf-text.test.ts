import assert from 'node:assert/strict'
import test from 'node:test'

import { isPdfPasswordError, parsePdfText, readPdfPages } from '../src/pdf-text.js'
import { buildPdf } from './pdf-fixture.js'

// The real pdf-parse on real (generated) documents: what `attachment_read` and
// Knowledge's extraction both read through.

test('reads a text PDF page by page and counts its pages', async () => {
  const pdf = await readPdfPages(buildPdf(['Invoice INV-1042', 'Total GBP 42.00']), 40)
  assert.equal(pdf.pageCount, 2)
  assert.deepEqual(pdf.pages, ['Invoice INV-1042', 'Total GBP 42.00'])
})

test('renders only the first pages of a long document, and still counts all of them', async () => {
  const pages = Array.from({ length: 60 }, (_, index) => `Line item page ${index + 1}`)
  const pdf = await readPdfPages(buildPdf(pages), 40)
  assert.equal(pdf.pageCount, 60)
  assert.equal(pdf.pages.length, 40)
  assert.equal(pdf.pages[0], 'Line item page 1')
  assert.equal(pdf.pages[39], 'Line item page 40')
})

test('a page with no text layer reads as empty, beside pages that have text', async () => {
  const pdf = await readPdfPages(buildPdf([null, 'Signed copy', null]), 40)
  assert.equal(pdf.pageCount, 3)
  assert.deepEqual(pdf.pages, ['', 'Signed copy', ''])
})

test('a PDF held in a view part-way into a larger buffer reads as itself', async () => {
  // Node pools every Buffer under 4 KiB into one shared slab, so a small
  // stored file arrives as exactly this: a view that does not start at its
  // buffer's first byte. Another document sits in front of it here.
  const decoy = buildPdf(['Somebody else entirely'])
  const pdf = buildPdf(['Receipt 77', 'Paid in full'])
  const slab = Buffer.alloc(decoy.length + pdf.length)
  decoy.copy(slab)
  pdf.copy(slab, decoy.length)
  const view = slab.subarray(decoy.length)

  assert.deepEqual(await readPdfPages(view, 40), { pageCount: 2, pages: ['Receipt 77', 'Paid in full'] })
  assert.equal((await parsePdfText(view)).text, '\n\nReceipt 77\n\nPaid in full')
})

test('the whole-document text Knowledge indexes is unchanged by the per-page reader', async () => {
  const parsed = await parsePdfText(buildPdf(['First page', 'Second page']))
  assert.equal(parsed.text, '\n\nFirst page\n\nSecond page')
})

test('bytes that are not a PDF are refused, and not as a password problem', async () => {
  await assert.rejects(
    readPdfPages(Buffer.from('%PDF-1.4 followed by nothing that parses as a document'), 40),
    (error: unknown) => {
      assert.equal(isPdfPasswordError(error), false)
      return true
    },
  )
})

test('an encrypted PDF without its password is told apart', async () => {
  const encrypted = Buffer.from(`%PDF-1.4
1 0 obj
<</Type/Catalog/Pages 2 0 R>>
endobj
2 0 obj
<</Type/Pages/Kids[3 0 R]/Count 1>>
endobj
3 0 obj
<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>
endobj
4 0 obj
<</Filter/Standard/V 1/R 2/O<0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20>/U<0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20>/P -1>>
endobj
trailer
<</Root 1 0 R/Encrypt 4 0 R/ID[<0102030405060708090a0b0c0d0e0f10><0102030405060708090a0b0c0d0e0f10>]>>
`, 'latin1')
  await assert.rejects(readPdfPages(encrypted, 40), (error: unknown) => {
    assert.equal(isPdfPasswordError(error), true)
    return true
  })
})
