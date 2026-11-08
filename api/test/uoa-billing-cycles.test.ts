import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BILLING_LOCALE_HEADER,
  BILLING_PRESENTATION_HEADER,
  BILLING_PRESENTATION_VERSION,
  billingCycleDetailV2ConformanceFixture,
  billingCyclesListV2ConformanceFixture,
} from '@unlikeotherai/billing-statement-protocol'

import {
  downloadUoaBillingCycleDocument,
  getUoaBillingCycle,
  listUoaBillingCycles,
} from '../src/services/uoa-billing-cycles.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

const detail = {
  ...billingCycleDetailV2ConformanceFixture,
  product: { ...billingCycleDetailV2ConformanceFixture.product, identifier: 'nessie' },
  scope: { ...billingCycleDetailV2ConformanceFixture.scope,
    organisation_id: subjectBody.organisation_id, team_id: subjectBody.team_id },
  documents: billingCycleDetailV2ConformanceFixture.documents.map((item) => ({
    ...item,
    download_action: item.download_action && { ...item.download_action,
      body: { ...item.download_action.body, ...subjectBody, financial_scope: 'organisation' as const } },
  })),
}
const summary = { cycle_id: detail.cycle_id, period: detail.period, state: detail.state,
  scope: detail.scope, product: detail.product, totals: detail.totals,
  document_available: detail.document_available }
const list = { ...billingCyclesListV2ConformanceFixture, subject: subjectBody,
  cycles: [summary] }

test('cycle list uses organisation scope and document download preserves PDF bytes', async () => {
  const requests: Array<{ path: string; body: unknown }> = []
  const deps = { env, presentationLocale: 'cs' as const, fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    assert.equal(headers.get(BILLING_LOCALE_HEADER), 'cs')
    assert.equal(headers.get(BILLING_PRESENTATION_HEADER), BILLING_PRESENTATION_VERSION)
    const path = new URL(input.toString()).pathname
    requests.push({ path, body: JSON.parse(String(init?.body)) as unknown })
    if (path.endsWith('/list')) return new Response(JSON.stringify(list))
    if (path.endsWith('/detail')) return new Response(JSON.stringify(detail))
    return new Response(Buffer.from('%PDF-1.4\n%%EOF'), {
      headers: { 'content-type': 'application/pdf', 'cache-control': 'private, no-store' },
    })
  }) as typeof fetch }
  const page = await listUoaBillingCycles(prisma() as never, actorContext as never,
    'older-cursor', deps)
  assert.equal(page.cycles.length, 1)
  const pdf = detail.documents.find((item) => item.format === 'pdf' && item.state === 'available')
  assert.ok(pdf)
  const downloaded = await downloadUoaBillingCycleDocument(prisma() as never,
    actorContext as never, detail.cycle_id, pdf.document_id, deps)
  assert.equal(downloaded.contentType, 'application/pdf')
  assert.match(downloaded.bytes.toString(), /^%PDF-/u)
  assert.deepEqual(requests[0], { path: '/billing/v1/cycles/list',
    body: { ...subjectBody, financial_scope: 'organisation', limit: 24, cursor: 'older-cursor' } })
  assert.deepEqual(requests.at(-1), { path: '/billing/v1/cycles/download',
    body: pdf.download_action?.body })
})

test('cycle detail rejects cross-organisation scope and forged download action', async () => {
  await assert.rejects(getUoaBillingCycle(prisma() as never, actorContext as never,
    detail.cycle_id, { env, fetchImpl: (async () => new Response(JSON.stringify({
      ...detail, scope: { ...detail.scope, organisation_id: 'other-org' },
    }))) as typeof fetch }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  const forged = { ...detail, documents: detail.documents.map((item) => ({ ...item,
    download_action: item.download_action && { ...item.download_action,
      body: { ...item.download_action.body, team_id: 'other-team' } },
  })) }
  await assert.rejects(getUoaBillingCycle(prisma() as never, actorContext as never,
    detail.cycle_id, { env, fetchImpl: (async () => new Response(JSON.stringify(forged))) as typeof fetch }),
  { code: 'UOA_BILLING_RESPONSE_INVALID' })
})
