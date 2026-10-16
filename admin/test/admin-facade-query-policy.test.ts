import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import { opsHealthQueryOptions } from '../src/facades/ops-health/hooks'
import { toolFeedbackListOptions } from '../src/facades/system-tool-feedback/hooks'
import { billingCyclesContract, billingInvoiceContract } from '../src/facades/billing/document-contracts'

test('manual operational retries cannot bypass the facade manager gate', async () => {
  let calls = 0
  const api = { get: async () => { calls += 1; return {} } } as unknown as ApiClient
  for (const options of [opsHealthQueryOptions(api, false),
    toolFeedbackListOptions(api, false, SystemToolFeedbackQuerySchema.parse({}))]) {
    assert.equal(options.enabled, false)
    assert.throws(options.queryFn, { code: 'FORBIDDEN' })
  }
  assert.equal(calls, 0)
  await opsHealthQueryOptions(api, true).queryFn()
  await toolFeedbackListOptions(api, true, SystemToolFeedbackQuerySchema.parse({})).queryFn()
  assert.equal(calls, 2)
})
test('billing reads reuse the protocol validators and reject malformed legal/statement data', () => {
  assert.equal(billingCyclesContract.safeParse({ cycles: [] }).success, false)
  assert.equal(billingInvoiceContract.safeParse({ invoice_id: 'unknown' }).success, false)
})
