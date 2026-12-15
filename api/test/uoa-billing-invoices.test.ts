import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BILLING_LOCALE_HEADER,
  BILLING_PRESENTATION_HEADER,
  BILLING_PRESENTATION_VERSION,
  billingCustomerInvoiceDetailV1ConformanceFixture,
  billingCustomerInvoicesListV1ConformanceFixture,
} from '@unlikeotherai/billing-statement-protocol'

import {
  downloadUoaBillingInvoice,
  getUoaBillingInvoice,
  listUoaBillingInvoices,
} from '../src/services/uoa-billing-invoices.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const detail = {
  ...billingCustomerInvoiceDetailV1ConformanceFixture,
  scope: { ...billingCustomerInvoiceDetailV1ConformanceFixture.scope,
    organisation_id: subjectBody.organisation_id, team_id: subjectBody.team_id },
  document: billingCustomerInvoiceDetailV1ConformanceFixture.document && {
    ...billingCustomerInvoiceDetailV1ConformanceFixture.document,
    download_action: { ...billingCustomerInvoiceDetailV1ConformanceFixture.document.download_action,
      body: { ...billingCustomerInvoiceDetailV1ConformanceFixture.document.download_action.body,
        ...subjectBody, financial_scope: 'organisation' as const } },
  },
}
const list = { ...billingCustomerInvoicesListV1ConformanceFixture, subject: subjectBody,
  invoices: [{ ...detail, payments: undefined, charges: undefined, document: undefined,
    schema_version: undefined }] }
const request = (response: unknown) => ({ env,
  fetchImpl: (async () => new Response(JSON.stringify(response))) as typeof fetch })

test('invoice list and detail bind product, charge month and organisation', async () => {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = []
  const deps = { env, presentationLocale: 'cs' as const, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    assert.equal(headers.get(BILLING_LOCALE_HEADER), 'cs')
    assert.equal(headers.get(BILLING_PRESENTATION_HEADER), BILLING_PRESENTATION_VERSION)
    const path = new URL(input.toString()).pathname
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    calls.push({ path, body })
    return new Response(JSON.stringify(path.endsWith('/list') ? list : detail))
  }) as typeof fetch }
  const page = await listUoaBillingInvoices(prisma() as never, actorContext as never,
    '2026-10', 'cursor_1', deps)
  assert.equal(page.invoices.length, 1)
  assert.deepEqual(calls[0], { path: '/billing/v1/invoices/list',
    body: { ...subjectBody, financial_scope: 'organisation', charge_month: '2026-10', limit: 24, cursor: 'cursor_1' } })
  await getUoaBillingInvoice(prisma() as never, actorContext as never,
    detail.invoice_id, '2026-10', deps)
  assert.deepEqual(calls[1], { path: '/billing/v1/invoices/detail',
    body: { ...subjectBody, financial_scope: 'organisation', invoice_id: detail.invoice_id, charge_month: '2026-10' } })
})

test('invoice rejects cross-organisation and forged download action before bytes', async () => {
  const crossTeam = { ...detail, scope: { ...detail.scope, organisation_id: 'other-org' } }
  await assert.rejects(getUoaBillingInvoice(prisma() as never, actorContext as never,
    detail.invoice_id, undefined, request(crossTeam)), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  const forged = { ...detail, document: { ...detail.document,
    download_action: { ...detail.document?.download_action,
      body: { ...detail.document?.download_action.body, team_id: 'other-team' } } } }
  await assert.rejects(downloadUoaBillingInvoice(prisma() as never, actorContext as never,
    detail.invoice_id, detail.document?.document_id ?? '', request(forged)),
  { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('legal invoice download relays verified PDF bytes only', async () => {
  const deps = { env, fetchImpl: (async (input: RequestInfo | URL) => {
    const path = new URL(input.toString()).pathname
    return path.endsWith('/download')
      ? new Response(Buffer.from('%PDF-1.4\n%%EOF'), {
        headers: { 'content-type': 'application/pdf', 'cache-control': 'private, no-store' },
      })
      : new Response(JSON.stringify(detail))
  }) as typeof fetch }
  const pdf = await downloadUoaBillingInvoice(prisma() as never, actorContext as never,
    detail.invoice_id, detail.document?.document_id ?? '', deps)
  assert.match(pdf.bytes.toString(), /^%PDF-/u)
  assert.equal(pdf.contentType, 'application/pdf')
})
