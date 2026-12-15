import assert from 'node:assert/strict'
import test from 'node:test'
import { inferenceTransport, isCreditsExhaustedError } from '@nessie/runtime'
import { readPdfDocumentText } from '@nessie/worker/attachment-content'
import { PDFDocument } from 'pdf-lib'
import { receiptModelReadsImages } from '../src/services/finance-cash/receipt-model.js'
import { receiptPhotoPdf } from '../src/services/finance-cash/receipt-ocr.js'
import { receiptReaderMessages } from '../src/services/finance-cash/receipt-reader.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64')

test('a custom chat connector must declare image input for the exact selected model', async t => {
  const config = { provider: 'openai', baseUrl: 'https://configured.example/v1', apiKey: 'synthetic',
    modelName: 'text-only' } as const
  const metadata = t.mock.method(inferenceTransport, 'fetch', async (url, init) => {
    assert.equal(url, 'https://configured.example/v1/models')
    assert.deepEqual([init.method, init.redirect, init.body], ['GET', 'error', undefined])
    return Response.json({ data: [
      { id: 'text-only', architecture: { input_modalities: ['text'] } },
      { id: 'picture-reader', architecture: { input_modalities: ['text', 'image'] } },
      { id: 'unknown' },
    ] })
  })
  assert.equal(await receiptModelReadsImages(config, 'text-only'), false)
  assert.equal(await receiptModelReadsImages(config, 'picture-reader'), true)
  assert.equal(await receiptModelReadsImages(config, 'unknown'), false)
  assert.equal(await receiptModelReadsImages(config, 'missing'), false)
  assert.equal(metadata.mock.callCount(), 4)
})

test('receipt OCR wraps a valid image in a single PDF page and bounds PNG decoding', async () => {
  assert.equal((await PDFDocument.load(await receiptPhotoPdf(png, 'image/png'))).getPageCount(), 1)
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(100_000, 16)
  oversized.writeUInt32BE(100_000, 20)
  await assert.rejects(receiptPhotoPdf(oversized, 'image/png'), /Invalid receipt image/)
})

test('a signed receipt OCR protocol read supplies only text to classification and preserves credit failure', async () => {
  const pdf = await receiptPhotoPdf(png, 'image/png')
  const content = 'Synthetic taxi ticket. Total GBP 12.50.'
  let responseStatus = 200
  const options: Parameters<typeof readPdfDocumentText>[1] = {
    maxPages: 1, ocr: {
      attribution: { organizationId: 'synthetic-org', actorId: 'person', userId: 'person', teamId: 'synthetic-team',
        systemComponent: 'finance-receipt-category', requestId: 'synthetic-request' },
      ledgerIdentity: { requestHeaders: async (subject, signing) => {
        assert.equal(subject.teamId, 'synthetic-team')
        assert.equal(signing?.requireUoaIdentity, true)
        return { 'x-nessie-context': 'synthetic', 'x-uoa-delegation': 'synthetic' }
      } },
      toolCallId: 'synthetic-receipt',
      env: { LEDGER_PUBLIC_URL: 'https://ledger.example', LEDGER_PROXY_TOKEN: 'synthetic' },
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (url, init) => {
        assert.equal(String(url), 'https://ledger.example/v1/mistral-ocr/ocr')
        const body = JSON.parse(init!.body as string)
        assert.deepEqual(body.pages, [0])
        assert.equal(body.document.document_url, 'data:application/pdf;base64,' + pdf.toString('base64'))
        return responseStatus === 200 ? Response.json({ pages: [{ index: 0, markdown: content }] })
          : new Response(null, { status: responseStatus })
      },
    },
  }
  const text = await readPdfDocumentText(pdf, options)
  const messages = JSON.stringify(receiptReaderMessages({ text, description: 'Receipt', supplier: null, categories: [] }))
  assert.match(messages, /Synthetic taxi ticket/)
  assert.doesNotMatch(messages, /base64|image_url/)
  responseStatus = 402
  await assert.rejects(readPdfDocumentText(pdf, options), isCreditsExhaustedError)
})
