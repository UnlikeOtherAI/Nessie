import assert from 'node:assert/strict'
import test from 'node:test'
import { isCreditsExhaustedError } from '@nessie/runtime'
import { createDocumentOcr, DOCUMENT_OCR_MODEL } from '../src/documents/mistral-ocr.js'
import type { DocumentOcrOptions } from '../src/documents/mistral-ocr.js'

const options = (overrides: Partial<DocumentOcrOptions> = {}): DocumentOcrOptions => ({
  attribution: { organizationId: 'org', actorId: 'person', userId: 'person', teamId: 'selected-team',
    agentId: 'agent', runId: 'run' },
  env: { LEDGER_PUBLIC_URL: 'https://ledger.example/', LEDGER_PROXY_TOKEN: 'test-product-token' },
  ledgerIdentity: { requestHeaders: async () => ({ 'x-nessie-context': 'signed', 'x-uoa-delegation': 'delegated' }) },
  toolCallId: 'document-read-1',
  resolveHost: async () => ['8.8.8.8'],
  ...overrides,
})

test('OCR uses the exact 4.1 model, signed Ledger path, zero-based pages and inline private bytes', async () => {
  const signed: unknown[] = []
  const result = await createDocumentOcr(options({
    ledgerIdentity: { requestHeaders: async (attribution, headers) => {
      signed.push({ attribution, headers })
      return { 'x-nessie-context': 'signed', 'x-uoa-delegation': 'delegated' }
    } },
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://ledger.example/v1/mistral-ocr/ocr')
      const body = JSON.parse(init!.body as string)
      assert.equal(body.model, DOCUMENT_OCR_MODEL)
      assert.deepEqual(body.pages, [0, 2])
      assert.equal(body.document.document_url, 'data:application/pdf;base64,cHJpdmF0ZSBwZGY=')
      assert.equal(new Headers(init!.headers).get('x-uoa-delegation'), 'delegated')
      assert.equal(init!.redirect, 'manual')
      return Response.json({ pages: [{ index: 2, markdown: 'Third' }, { index: 0, markdown: 'First' }] })
    },
  }))(Buffer.from('private pdf'), [2, 0, 2])
  assert.equal(result.get(0), 'First')
  assert.equal(result.get(2), 'Third')
  assert.equal(signed.length, 1)
})

test('unconfigured or malformed OCR refuses before sending any bytes', async () => {
  let calls = 0
  const fetchImpl: typeof fetch = async () => { calls++; throw new Error('must not fetch') }
  await assert.rejects(createDocumentOcr(options({ ledgerIdentity: null, fetchImpl }))(Buffer.from('pdf'), [0]),
    /configured Ledger OCR/)
  await assert.rejects(createDocumentOcr(options({ fetchImpl }))(Buffer.from('pdf'), [-1]), /Invalid.*range/)
  assert.equal(calls, 0)
})

test('OCR rejects missing, unexpected and duplicate page receipts and provider failures', async () => {
  for (const pages of [[], [{ index: 1, markdown: 'wrong page' }],
    [{ index: 0, markdown: 'one' }, { index: 0, markdown: 'two' }]]) {
    await assert.rejects(createDocumentOcr(options({
      fetchImpl: async () => Response.json({ pages }),
    }))(Buffer.from('pdf'), [0]))
  }
  await assert.rejects(createDocumentOcr(options({
    fetchImpl: async () => new Response('provider-secret-body', { status: 503 }),
  }))(Buffer.from('pdf'), [0]), error => {
    assert.match(String(error), /HTTP 503/)
    assert.doesNotMatch(String(error), /provider-secret-body/)
    return true
  })
})

test('large OCR selections are batched, with stable distinct dispatch IDs', async () => {
  const ids: unknown[] = []
  const ocr = createDocumentOcr(options({
    ledgerIdentity: { requestHeaders: async (attribution) => {
      ids.push(attribution.toolCallId)
      return { 'x-nessie-context': 'signed', 'x-uoa-delegation': 'delegated' }
    } },
    fetchImpl: async (_url, init) => {
      const { pages } = JSON.parse(init!.body as string) as { pages: number[] }
      assert.ok(pages.length <= 50)
      return Response.json({ pages: pages.map(index => ({ index, markdown: `page ${index}` })) })
    },
  }))
  const pages = Array.from({ length: 51 }, (_, index) => index)
  assert.equal((await ocr(Buffer.from('pdf'), pages)).size, 51)
  await ocr(Buffer.from('pdf'), pages)
  assert.notEqual(ids[0], ids[1])
  assert.equal(ids[0], ids[2])
})

test('the Ledger credit refusal is typed for retry and a late authority check runs before OCR', async () => {
  let dispatches = 0
  const fetchImpl = async () => { dispatches++; return new Response(null, { status: 402 }) }
  await assert.rejects(createDocumentOcr(options({ fetchImpl,
    beforeDispatch: async () => { throw new Error('authority retired') },
  }))(Buffer.from('pdf'), [0]), /authority retired/)
  assert.equal(dispatches, 0)
  await assert.rejects(createDocumentOcr(options({ fetchImpl }))(Buffer.from('pdf'), [0]), isCreditsExhaustedError)
  assert.equal(dispatches, 1)
})
