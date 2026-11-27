import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { FinanceNativeDisputePrefixSchema } from '@nessie/schemas/finance-native-disputes'
import { FinanceNativeMutationResultSchema, FINANCE_NATIVE_API_BASE as Base }
  from '@nessie/schemas/finance-native-transport'
import { FinanceScheduleOutputSchema } from '@nessie/schemas/finance-schedule'
import { registerFinanceNativeDisputeRoutes } from '../src/routes/finance-native-disputes.js'
import { registerFinanceNativeReadRoutes } from '../src/routes/finance-native-reads.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const headers = { origin: 'https://nessie.test', 'content-type': 'application/json' }

async function disputeTransport(t: TestContext) {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const app = Fastify(); t.after(() => app.close())
  const deps = { prisma: f.prisma, requireActorContext: () => f.state.actor,
    requireUserActor: () => true, allowedCorsOrigins: new Set(['https://nessie.test']),
    config: { mode: 'local' }, parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true } as unknown as RouteDeps
  registerFinanceNativeDisputeRoutes(app, deps)
  registerFinanceNativeReadRoutes(app, deps, createFinanceNativeReadService(f.prisma))
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const saved = await f.saveDraft()
  const prepared = await f.prepare(saved.command)
  const invoiceId = prepared.receipt.resultId
  const path = Base + '/invoices/' + invoiceId + '/disputes'
  const evidence = { kind: 'human_recorded_statement' as const, reference: 'Customer call on 10 November' }
  const original = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: { id: invoiceId } })
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload })
  const query = (query = '') => app.inject(path + '?ledgerId=' + f.ledgerId + query)
  const record = (sequence = prepared.receipt.sequence) => ({ contractVersion: 1 as const,
    key: randomUUID(), ledgerId: f.ledgerId, invoiceId, disputeId: randomUUID(),
    invoiceEvidenceHash: original.evidenceHash,
    expectedThroughSequence: sequence, effectiveDate: '2026-11-10',
    reason: 'Part of the original work is disputed', evidence,
    components: [{ lineId: 'line-1', kind: 'net', componentId: '', money: { currency: 'GBP', amount: '0.01' } },
      { lineId: 'line-1', kind: 'tax', componentId: 'vat', money: { currency: 'GBP', amount: '0.02' } }],
  })
  return { ...f, app, prepared, invoiceId, original, path, evidence, post, query, record,
    finalize: () => f.finalized('invoice', saved.command) }
}

dbTest('dispute routes require independent admission, a finalized original and the selected team', async t => {
  const f = await disputeTransport(t)
  const record = f.record()
  assert.equal((await f.query()).statusCode, 403)
  assert.equal((await f.post(f.path + '/record', record)).statusCode, 403)
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  assert.equal((await f.query()).statusCode, 404)
  await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  assert.equal((await f.post(f.path + '/record', record)).statusCode, 404)
  const finalized = await f.finalize()
  assert.equal(finalized.receipt.resultId, f.invoiceId)
  const current = await f.query()
  assert.equal(current.statusCode, 200, current.body)
  assert.equal(current.headers['cache-control'], 'private, no-store')
  assert.equal(FinanceNativeDisputePrefixSchema.parse(current.json().data).invoices[0]?.disputedGross.amount, '0.00')
  assert.equal((await f.query('&throughSequence=' + f.prepared.receipt.sequence)).statusCode, 404)
  const selectedActor = f.state.actor
  try {
    // Keep the genuine admitted human carrier while modeling a request with no selected team.
    f.state.actor = { ...selectedActor, tenant: { organizationId: selectedActor.tenant.organizationId } }
    const unselected = await f.query()
    assert.equal(unselected.statusCode, 404)
    assert.equal(unselected.json().error.code, 'FINANCE_NATIVE_SCOPE_NOT_FOUND')
  } finally { f.state.actor = selectedActor }
  const siblingLedger = await f.prisma.financeNativeLedger.create({ data: { id: randomUUID(),
    organizationId: f.org.id, teamId: f.sibling.id } })
  const foreign = await f.app.inject(f.path + '?ledgerId=' + siblingLedger.id)
  assert.equal(foreign.statusCode, 404)
  assert.doesNotMatch(foreign.body, /original work|Customer call/)
  assert.equal((await f.post(f.path + '/record', { ...record, ledgerId: siblingLedger.id })).statusCode, 404)
  assert.equal((await f.post(f.path + '/record', { ...record, invoiceId: randomUUID() })).statusCode, 400)
  assert.equal((await f.post(f.path + '/record', { ...record, evidence: { ...record.evidence, fileId: randomUUID() } }))
    .statusCode, 400)
  assert.equal(await f.prisma.financeNativeDispute.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('record and resolve reconcile exact schedule and per-invoice history at each pinned prefix', async t => {
  const f = await disputeTransport(t)
  const scheduleResources = ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast'] as const
  for (const resourceType of scheduleResources)
    await f.grant({ resourceType, action: 'view' })
  const finalized = await f.finalize()
  await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  const schedule = async (boundary: { sequence: string; knownAt: string }) => {
    const response = await f.post(Base + '/schedule/query', { snapshot: { ledgerId: f.ledgerId,
      throughSequence: boundary.sequence, knownThrough: boundary.knownAt, effectiveThrough: boundary.knownAt },
    filter: { basis: 'reviewed_association', client: f.reference } })
    assert.equal(response.statusCode, 200, response.body)
    const data = response.json().data
    const prefix = FinanceNativeDisputePrefixSchema.parse(data.disputePrefix)
    assert.deepEqual(prefix.invoiceIds, [f.invoiceId])
    assert.equal(data.coverage.disputes, 'complete')
    assert.equal(data.coverage.externalBooks, 'not_assessed')
    assert.equal(prefix.coverage.externalDisputes, 'not_assessed')
    assert.equal(prefix.coverage.unrecordedDisputes, 'not_assessed')
    assert.equal(prefix.coverage.throughSequence, boundary.sequence)
    const output = FinanceScheduleOutputSchema.parse(data.output)
    assert.equal(output.reconciliation.state, 'exact')
    assert.equal(output.sources[0]?.components.dispute.state, 'complete')
    assert.equal(output.contributions[0]?.outstanding?.amount, f.original.grossAmount.toFixed(2))
    return { prefix, output, disputed: output.contributions[0]?.partition?.disputed.amount }
  }
  assert.equal((await schedule(finalized.receipt)).disputed, '0.00')
  const record = f.record(finalized.receipt.sequence)
  const recorded = await f.post(f.path + '/record', record)
  assert.equal(recorded.statusCode, 200, recorded.body)
  const accepted = FinanceNativeMutationResultSchema.parse(recorded.json().data)
  assert.equal(accepted.replayed, false)
  const stale = await f.post(f.path + '/record', f.record(finalized.receipt.sequence))
  assert.equal(stale.json().error.code, 'FINANCE_NATIVE_DISPUTE_STALE_PREFIX')
  const resolved = await f.post(f.path + '/resolve', { contractVersion: 1, key: randomUUID(), ledgerId: f.ledgerId,
    invoiceId: f.invoiceId, invoiceEvidenceHash: f.original.evidenceHash, disputeId: record.disputeId,
    resolutionId: randomUUID(),
    expectedThroughSequence: accepted.receipt.sequence, effectiveDate: '2026-11-11',
    reason: 'Accepted after comparing the work',
    evidence: { ...f.evidence, reference: 'Resolution email on 11 November' } })
  assert.equal(resolved.statusCode, 200, resolved.body)
  const closed = FinanceNativeMutationResultSchema.parse(resolved.json().data)
  const middle = await schedule(accepted.receipt)
  assert.equal(middle.disputed, '0.03')
  assert.deepEqual(middle.prefix.invoices[0]?.activeDisputeIds, [record.disputeId])
  const pinned = await f.query('&throughSequence=' + accepted.receipt.sequence + '&knownThrough='
    + accepted.receipt.knownAt + '&effectiveThrough=' + accepted.receipt.knownAt)
  assert.equal(pinned.statusCode, 200, pinned.body)
  assert.deepEqual(pinned.json().data, middle.prefix)
  const end = await schedule(closed.receipt)
  assert.equal(end.disputed, '0.00')
  assert.equal(end.prefix.history[0]?.dispute.evidence.reference, record.evidence.reference)
  assert.equal(end.prefix.history[0]?.resolution?.value.evidence.reference, 'Resolution email on 11 November')
  const replay = await f.post(f.path + '/record', record)
  assert.deepEqual(replay.json().data, { ...accepted, replayed: true })
})
