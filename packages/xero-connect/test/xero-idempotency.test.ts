import assert from 'node:assert/strict'
import test from 'node:test'
import { billIdempotencyKey, callXeroTool, XERO_ATTACHMENT_MAX_BYTES } from '../src/index.js'
import { readXeroAttachment } from '../src/xero-attachment-content.js'
import { ACCESS_TOKEN, ATTACHMENT_ID, BILL_ID, CONTACT_ID, createXeroDouble, routeOf, TENANT_ID } from './xero-double.js'

test('different newline-bearing batches cannot share a receipt; reordered retries do', async () => {
  assert.notEqual(billIdempotencyKey(TENANT_ID, ['a\nb']), billIdempotencyKey(TENANT_ID, ['a', 'b']))
  const receipts = new Map<string, { body: string; response: unknown }>()
  const double = createXeroDouble(request => {
    const key = request.headers['idempotency-key']!
    const previous = receipts.get(key)
    if (previous) { assert.equal(JSON.stringify(request.json), previous.body); return { json: previous.response } }
    const invoices = (request.json as { Invoices: object[] }).Invoices
    const response = { Invoices: invoices.map(invoice => ({ ...invoice, InvoiceID: BILL_ID, StatusAttributeString: 'OK' })) }
    receipts.set(key, { body: JSON.stringify(request.json), response })
    return { json: response }
  })
  const bill = (sourceKey: string) => ({ sourceKey, contactId: CONTACT_ID, date: '2026-11-12',
    amountsIncludeTax: false, lines: [{ description: 'Receipt', unitAmount: 1 }] })
  for (const keys of [['a\nb'], ['b', 'a'], ['a', 'b']]) {
    const answer = await callXeroTool('bill_draft_create', { bills: keys.map(bill) }, {
      accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http,
    })
    assert.equal(answer.success, true)
    const results = JSON.parse(answer.output).results as { sourceKey: string }[]
    assert.deepEqual(results.map(result => result.sourceKey), keys)
  }
  assert.equal(receipts.size, 2)
})

test('equal-size attachments and sanitized filename collisions need equal bytes', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4])
  for (const exact of [false, true]) {
    const double = createXeroDouble(request => {
      assert.equal(request.method, 'GET')
      if (routeOf(request).path.endsWith('/Attachments')) return { json: { Attachments: [{
        AttachmentID: ATTACHMENT_ID, FileName: 'r_.pdf', ContentLength: bytes.length,
      }] } }
      assert.equal(request.headers.accept, 'application/octet-stream')
      assert.equal(request.headers['xero-tenant-id'], TENANT_ID)
      assert.ok(request.url.endsWith('/Attachments/r_.pdf'))
      return { bytes: exact ? bytes : new Uint8Array([4, 3, 2, 1]) }
    })
    const result = await callXeroTool('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID }, {
      accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http,
      loadAttachment: async () => ({ kind: 'file', file: { bytes, fileName: 'r#.pdf', mime: 'application/pdf' } }),
    })
    assert.equal(result.success, exact)
    assert.match(result.output, exact ? /already attached/ : /different file/)
    assert.equal(double.requests.length, 2)
  }
})

test('an unreadable existing attachment is a conflict, not a successful retry', async () => {
  const double = createXeroDouble(request => routeOf(request).path.endsWith('/Attachments')
    ? { json: { Attachments: [{ FileName: 'r.pdf', ContentLength: 1 }] } } : { status: 503 })
  const result = await callXeroTool('bill_attach', { billId: BILL_ID, attachmentId: ATTACHMENT_ID }, {
    accessToken: ACCESS_TOKEN, tenantId: TENANT_ID, http: double.http,
    loadAttachment: async () => ({ kind: 'file', file: {
      bytes: new Uint8Array([1]), fileName: 'r.pdf', mime: 'application/pdf',
    } }),
  })
  assert.equal(result.success, false)
  assert.match(result.output, /different file/)
  assert.equal(double.requests.length, 2)
})

test('attachment comparison bounds both declared and streamed bytes', async () => {
  assert.equal(await readXeroAttachment(new Response('x', {
    headers: { 'content-length': String(XERO_ATTACHMENT_MAX_BYTES + 1) },
  })), null)
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(1_000_001)) },
    cancel() { cancelled = true },
  })
  assert.equal(await readXeroAttachment(new Response(stream)), null)
  assert.equal(cancelled, true)
})
