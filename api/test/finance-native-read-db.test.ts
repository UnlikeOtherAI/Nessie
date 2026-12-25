import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeReadSnapshotSchema } from '@nessie/schemas/finance-native-read'
import { nativeReadDbAvailable, nativeReadFixture } from './finance-native-read.fixture.js'
import { verifyFinanceNativeDocumentEvidence } from '../src/services/finance-native-core/evidence.js'
import { createIntlFinanceScheduleCalendar } from '../src/services/finance-schedule/index.js'

const dbTest = nativeReadDbAvailable ? test : test.skip
const pinnedSnapshot = FinanceNativeReadSnapshotSchema.strip()
const amounts = (value: { amount: string }) => value.amount

dbTest('selected team readers need no Xero or CRM lookup and ignore ambient project narrowing', async t => {
  const n = await nativeReadFixture(t), other = await nativeReadFixture(t)
  const a = await n.invoice(), foreign = await other.invoice()
  const siblingLedgerId = randomUUID()
  await n.client.query('INSERT INTO finance_native_ledgers(id,organization_id,team_id) VALUES($1,$2,$3)',
    [siblingLedgerId, n.f.org.id, n.f.sibling.id])
  const actor = { ...n.actor, tenant: { ...n.actor.tenant, projectId: randomUUID() } }
  const page = await n.reads.listDocuments(actor, { snapshot: n.snapshot, kind: 'invoice' })
  assert.deepEqual(page.page.documents.map(value => value.id), [a.id])
  assert.equal(page.labels, 'historical_document_evidence')
  assert.equal(page.coverage.basis, 'native_recorded_only')
  assert.equal(page.coverage.externalBooks, 'not_assessed')
  assert.equal(page.page.coverage, 'exhausted')
  await assert.rejects(n.reads.getDocument(actor, { snapshot: n.snapshot, kind: 'invoice', documentId: foreign.id }),
    { code: 'not_found' })
  await assert.rejects(n.reads.listDocuments(actor, { snapshot: other.snapshot, kind: 'invoice' }), { code: 'not_found' })
  await assert.rejects(n.reads.listDocuments(actor, { snapshot: n.snapshot, kind: 'invoice', filter: {
    basis: 'reviewed_association', client: other.f.reference } }), { code: 'invalid_request' })
  await assert.rejects(n.reads.listDocuments(actor, { snapshot: { ledgerId: siblingLedgerId }, kind: 'invoice' }),
    { code: 'not_found' })
  const foreignSettlement = await other.settlement()
  await assert.rejects(n.reads.getSourceCapacity(actor, { snapshot: n.snapshot,
    source: { kind: 'settlement', settlementId: foreignSettlement.id } }), { code: 'not_found' })
  assert.equal(await n.f.prisma.financeBooksBinding.count({ where: { teamId: n.f.team.id } }), 0)
})

dbTest('exact invoice balance includes active allocations once and excludes future reversal at every pinned boundary', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), payment = await n.settlement()
  const paid = await n.allocate(a.id, payment.id, '50.00')
  const credit = await n.credit(a, ['16.67', '3.33', '20.00'])
  let balance = await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id })
  assert.equal(amounts(balance.balance.outstanding), '70.00', 'unallocated credit does not reduce due')
  await n.allocate(a.id, credit.id, '20.00', 'credit')
  const before = await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id })
  assert.equal(amounts(before.balance.outstanding), '50.00')
  await n.reverse(paid.id)
  balance = await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id })
  assert.equal(amounts(balance.balance.outstanding), '100.00')
  assert.equal(balance.allocations.length, 2, 'original allocation evidence remains present')
  const atSequence = await n.reads.getInvoiceBalance(n.actor, {
    snapshot: pinnedSnapshot.parse(before.coverage.point), invoiceId: a.id })
  assert.deepEqual(atSequence.balance, before.balance)
  const atEffective = await n.reads.getInvoiceBalance(n.actor, { snapshot: { ...n.snapshot,
    effectiveThrough: '2026-01-06T23:59:59.999Z' }, invoiceId: a.id })
  assert.equal(amounts(atEffective.balance.outstanding), '50.00', 'a future-effective reversal cannot subtract past payment')
})

dbTest('full credit, paid cash, reusable credit and observed refund remain separate once across reversal', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), payment = await n.settlement('50.00')
  await n.allocate(a.id, payment.id, '50.00')
  const credit = await n.credit(a, ['100.00', '20.00', '120.00'])
  const allocation = await n.allocate(a.id, credit.id, '70.00', 'credit')
  const source = { kind: 'credit' as const, creditId: credit.id }
  const beforeRefund = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot, source })
  assert.equal(amounts(beforeRefund.capacity.available), '50.00')
  await n.refund(credit.id, '50.00', 'credit')
  const capacity = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot, source })
  assert.equal(amounts(capacity.capacity.original), '120.00')
  assert.equal(amounts(capacity.capacity.activeAllocated), '70.00')
  assert.equal(amounts(capacity.capacity.recordedRefunds), '50.00')
  assert.equal(amounts(capacity.capacity.available), '0.00')
  const balance = await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id })
  assert.equal(amounts(balance.balance.outstanding), '0.00')
  assert.equal(amounts(balance.balance.activePayments), '50.00')
  assert.equal(amounts(balance.balance.activeCredits), '70.00')
  const pinned = await n.reads.getSourceCapacity(n.actor, {
    snapshot: pinnedSnapshot.parse(beforeRefund.coverage.point), source,
  })
  assert.equal(pinned.capacity.available.amount, '50.00', 'later refund cannot change the original point')
  await n.reverse(allocation.id)
  const reversed = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot, source })
  assert.equal(amounts(reversed.capacity.available), '70.00')
  assert.equal(amounts(reversed.capacity.recordedRefunds), '50.00')
  assert.equal((await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id }))
    .balance.outstanding.amount, '70.00')
})

dbTest('reusable cash capacity counts allocations/refunds once and does not treat third-party payer as debtor', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), payment = await n.settlement()
  const allocation = await n.allocate(a.id, payment.id, '120.00')
  await n.refund(payment.id, '30.00')
  const source = { kind: 'settlement' as const, settlementId: payment.id }
  const used = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot, source })
  assert.equal(used.capacity.available.amount, '0.00')
  assert.deepEqual(used.compatibility.economicDebtor, n.f.reference)
  assert.ok('payer' in used.record.value && used.record.value.payer.reference === null)
  await n.reverse(allocation.id)
  const reversed = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot, source })
  assert.equal(reversed.capacity.available.amount, '120.00')
  assert.equal(reversed.capacity.recordedRefunds.amount, '30.00')
  const past = await n.reads.getSourceCapacity(n.actor, { snapshot: { ...n.snapshot,
    effectiveThrough: '2026-01-05T23:59:59.999Z' }, source })
  assert.equal(past.capacity.available.amount, '30.00', 'future reversal/refund are absent from this effective cut')
})

dbTest('known-late reversal is absent even when its effective date and sequence are inside the requested point', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), payment = await n.settlement()
  const allocation = await n.allocate(a.id, payment.id, '50.00')
  // Immutable knownAt is server-owned. Cross a real clock boundary instead of rewriting its evidence.
  await n.client.query('SELECT pg_sleep(0.01)')
  const reversal = await n.reverse(allocation.id)
  assert.ok(reversal.knownAt > allocation.receipt.knownAt)
  const past = await n.reads.getInvoiceBalance(n.actor, { snapshot: { ...n.snapshot,
    throughSequence: reversal.sequence, knownThrough: allocation.receipt.knownAt }, invoiceId: a.id })
  assert.equal(past.balance.outstanding.amount, '70.00')
  assert.equal(past.allocations[0]?.reversal, null)
  assert.equal((await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id }))
    .balance.outstanding.amount, '120.00')
})

dbTest('the database refuses a backdated spend and retains the original historical balances', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), payment = await n.settlement()
  const original = await n.allocate(a.id, payment.id, '120.00')
  await n.reverse(original.id)
  await assert.rejects(n.allocate(a.id, payment.id, '120.00'), { code: '23514' })
  const snapshot = { ...n.snapshot, effectiveThrough: '2026-01-05T23:59:59.999Z' }
  const invoice = await n.reads.getInvoiceBalance(n.actor, { snapshot, invoiceId: a.id })
  assert.equal(invoice.balance.outstanding.amount, '0.00')
  const source = await n.reads.getSourceCapacity(n.actor, { snapshot,
    source: { kind: 'settlement', settlementId: payment.id } })
  assert.equal(source.capacity.available.amount, '30.00')
})

dbTest('reviewed remap changes explicit grouping only; debtor, due and source compatibility remain immutable', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), b = await n.invoice(undefined, 'record-2')
  const credit = await n.credit(a, ['16.67', '3.33', '20.00'])
  const before = await n.reads.getDocument(n.actor, { snapshot: n.snapshot, kind: 'invoice', documentId: a.id })
  await n.remap(a.id, 'record-2')
  const clientB = { ...n.f.reference, nativeRecordId: 'record-2' }
  const grouped = await n.reads.listDocuments(n.actor, { snapshot: n.snapshot, kind: 'invoice', filter: {
    basis: 'reviewed_association', client: clientB } })
  assert.deepEqual(grouped.page.documents.map(value => value.id).sort(), [a.id, b.id].sort())
  const economic = await n.reads.listDocuments(n.actor, { snapshot: n.snapshot, kind: 'invoice', filter: {
    basis: 'economic_debtor', client: clientB } })
  assert.deepEqual(economic.page.documents.map(value => value.id), [b.id])
  const detail = await n.reads.getDocument(n.actor, { snapshot: n.snapshot, kind: 'invoice', documentId: a.id })
  assert.deepEqual(detail.document.value.economicDebtor, n.f.reference)
  assert.deepEqual(detail.document.value.association.client, clientB)
  assert.equal(detail.document.value.content.billTo.commercial.legalName?.value, 'Accepted document name')
  assert.equal((await n.reads.getDocument(n.actor, { snapshot: pinnedSnapshot.parse(before.coverage.point),
    kind: 'invoice', documentId: a.id })).document.value.association.revision, 1)
  const capacity = await n.reads.getSourceCapacity(n.actor, { snapshot: n.snapshot,
    source: { kind: 'credit', creditId: credit.id } })
  assert.deepEqual(capacity.compatibility.economicDebtor, n.f.reference)
  assert.equal(capacity.capacity.available.amount, '20.00')
  assert.equal((await n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id }))
    .balance.outstanding.amount, '120.00')
})

dbTest('document cursor pins exact source, filters, page size and sequence across a later commit', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice(), b = await n.invoice()
  const query = { snapshot: n.snapshot, kind: 'invoice' as const, limit: 1 }
  const first = await n.reads.listDocuments(n.actor, query)
  assert.ok(first.nextCursor)
  const late = await n.invoice()
  const second = await n.reads.listDocuments(n.actor, { ...query, cursor: first.nextCursor })
  assert.equal(second.nextCursor, null)
  assert.deepEqual([first.page.documents[0]!.id, second.page.documents[0]!.id], [a.id, b.id].sort())
  assert.equal(second.snapshot.throughSequence, first.snapshot.throughSequence)
  assert.ok(!second.page.documents.some(value => value.id === late.id))
  for (const changed of [{ limit: 2 }, { kind: 'credit' as const }, { filter: {
    basis: 'economic_debtor' as const, client: n.f.reference } }, { snapshot: { ...n.snapshot, throughSequence: '1' } }])
    await assert.rejects(n.reads.listDocuments(n.actor, { ...query, ...changed, cursor: first.nextCursor }),
      { code: 'invalid_cursor' })
})

dbTest('committed receipts, operation readback and event pages retain original IDs and bounded native coverage', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice()
  const receipt = await n.reads.getReceipt(n.actor, { snapshot: n.snapshot, key: a.receipt.key })
  assert.ok(receipt.receipt)
  assert.equal(receipt.receipt.id, a.receipt.id)
  assert.equal(receipt.receipt.inputHash, a.receipt.inputHash)
  assert.equal(receipt.receipt.resultId, a.id)
  const operation = await n.reads.getOperation(n.actor, { snapshot: n.snapshot, operationId: a.receipt.id })
  assert.deepEqual(operation.receipt, receipt.receipt)
  assert.equal((await n.reads.getReceipt(n.actor, { snapshot: { ...n.snapshot,
    throughSequence: (BigInt(a.receipt.sequence) - 1n).toString() }, key: a.receipt.key })).receipt, null)
  let page = await n.reads.listEvents(n.actor, { snapshot: n.snapshot, limit: 2 })
  assert.equal(page.page.coverage, 'page')
  const events = [...page.page.events]
  while (page.nextCursor) {
    page = await n.reads.listEvents(n.actor, { snapshot: n.snapshot, limit: 2, cursor: page.nextCursor })
    events.push(...page.page.events)
  }
  assert.equal(page.page.coverage, 'exhausted')
  assert.deepEqual(events.map(event => event.kind), ['issuer.configure', 'series.create', 'series.create',
    'invoice.prepare','invoice.availability.record','invoice.issue'])
  assert.deepEqual(events.map(event => event.sequence), events.map((_, i) => String(i + 1)))
  assert.equal(events.at(-1)?.operationId, a.receipt.id)
  const zero = await n.reads.listEvents(n.actor, { snapshot: { ...n.snapshot, throughSequence: '0' } })
  assert.deepEqual(zero.page.events, [])
  await assert.rejects(n.reads.listEvents(n.actor, { snapshot: { ...n.snapshot,
    throughSequence: '9223372036854775807' } }), { code: 'invalid_boundary' })
})

dbTest('schedule adapter reuses recorded history and exact currencies with recorded-only dispute coverage', async t => {
  const n = await nativeReadFixture(t, false), a = await n.invoice(), payment = await n.settlement()
  const allocation = await n.allocate(a.id, payment.id, '50.00')
  await n.invoice(['100.00', '0.00', '100.00'], 'record-2', 'EUR')
  await n.refund(payment.id, '30.00')
  const calendar = createIntlFinanceScheduleCalendar()
  const cutoff = new Date().toISOString(), date = cutoff.slice(0, 10)
  const next = new Date(Date.parse(date + 'T00:00:00.000Z') + 86400000).toISOString().slice(0, 10)
  const request = { snapshot: n.snapshot, scheduleAsOfInstant: cutoff,
    calendar: { timeZone: 'UTC', tzdbVersion: calendar.tzdbVersion, ruleVersion: 'iso8601-calendar-v1' as const },
    buckets: [{ id: 'today', start: date, end: next }] }
  const read = await n.reads.getSchedule(n.actor, request, calendar)
  const { ledgerId, throughSequence, knownThrough, effectiveThrough } = read.coverage.point
  const replay = await n.reads.getSchedule(n.actor, { ...request,
    snapshot: { ledgerId, throughSequence, knownThrough, effectiveThrough } }, calendar)
  assert.equal(read.output.inputDigest, replay.output.inputDigest)
  assert.equal(read.input.events.filter(event => event.kind === 'payment').length, 1)
  assert.equal(read.input.events.some(event => event.eventId.startsWith(allocation.receipt.id)), true)
  assert.equal(read.input.events.filter(event => event.kind === 'dispute').length, 2)
  assert.equal(read.input.sources[0]?.components.dispute.state, 'complete')
  assert.equal(read.disputePrefix?.coverage.externalDisputes, 'not_assessed')
  assert.equal(read.disputePrefix?.coverage.unrecordedDisputes, 'not_assessed')
  assert.deepEqual(read.input.events.filter(event => event.kind === 'principal').map(event => event.gross.currency).sort(),
    ['EUR', 'GBP'])
  assert.equal(read.output.reconciliation.state, 'exact')
  assert.equal(read.output.state, 'complete')
  assert.deepEqual(read.unavailableComponents, [])
  assert.deepEqual(read.output.reconciliation.currencies?.map(value => value.outstanding),
    [{ currency: 'EUR', amount: '100.00' }, { currency: 'GBP', amount: '50.00' }])
  await assert.rejects(n.reads.getSchedule(n.actor, { ...request,
    calendar: { ...request.calendar, tzdbVersion: 'unavailable-fixture-version' } }, calendar),
  { code: 'source_unavailable' })
  await assert.rejects(n.reads.getSchedule(n.actor, { ...request,
    snapshot: { ...n.snapshot, knownThrough: '2026-01-01T00:00:00.000Z' } }, calendar), { code: 'invalid_boundary' })
})


dbTest('stored full evidence preserves supported facts, immutable issuer profile, hold and non-delivery state', async t => {
  const n = await nativeReadFixture(t), invoice = await n.invoice()
  const credit = await n.credit(invoice, ['16.67', '3.33', '20.00'])
  for (const document of [invoice, credit]) {
    const row = (await n.client.query('SELECT e.*,v.commercial_profile FROM finance_native_document_evidence e ' +
      'JOIN finance_native_documents d ON d.ledger_id=e.ledger_id AND d.id=e.document_id ' +
      'JOIN finance_native_issuer_versions v ON v.ledger_id=d.ledger_id AND v.issuer_id=d.issuer_id ' +
      'AND v.version=d.issuer_version WHERE e.ledger_id=$1 AND e.document_id=$2', [n.ledgerId, document.id])).rows[0]
    assert.deepEqual(row.rules, document.evidence.rules)
    assert.deepEqual(row.commercial_profile, document.issuer.commercialProfile)
    assert.deepEqual(verifyFinanceNativeDocumentEvidence({ documentId: row.document_id, operationId: row.operation_id,
      rules: row.rules, evidenceHash: row.evidence_hash,
      minimumRetainThrough: row.minimum_retain_through.toISOString().slice(0, 10),
      legalHold: row.legal_hold, preparation: row.preparation }), document.evidence)
    assert.equal(row.legal_hold, true)
    assert.equal(row.preparation.customerAvailability, 'not_evidenced')
    for (const statement of ['UPDATE finance_native_document_evidence SET legal_hold=false WHERE document_id=$1',
      'DELETE FROM finance_native_document_evidence WHERE document_id=$1'])
      await assert.rejects(n.client.query(statement, [document.id]), error => error instanceof Error
        && 'code' in error && error.code === 'P0001')
    const recovered = await n.reads.getReceipt(n.actor, { snapshot: n.snapshot, key: document.receipt.key })
    assert.equal(recovered.receipt?.id, document.receipt.id)
    assert.equal(recovered.receipt?.inputHash, document.receipt.inputHash)
  }
})

dbTest('batch invoice balances and source capacities match single-record reads at one pinned snapshot', async t => {
  const n = await nativeReadFixture(t), other = await nativeReadFixture(t)
  const first = await n.invoice(), second = await n.invoice(['80.00', '16.00', '96.00'])
  const foreign = await other.invoice()
  const payment = await n.settlement('150.00')
  const credit = await n.credit(first, ['20.00', '4.00', '24.00'])
  await n.allocate(first.id, payment.id, '50.00')
  await n.allocate(first.id, credit.id, '24.00', 'credit')
  await n.allocate(second.id, payment.id, '40.00')
  await n.refund(payment.id, '10.00')

  const [singleFirst, singleSecond] = await Promise.all([
    n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: first.id }),
    n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: second.id }),
  ])
  const pinned = pinnedSnapshot.parse(singleFirst.coverage.point)
  const batchBalances = await n.reads.getInvoiceBalances(n.actor, {
    snapshot: pinned,
    invoiceIds: [first.id, second.id],
  })
  assert.equal(batchBalances.items.length, 2)
  assert.deepEqual(batchBalances.items[0]!.balance, singleFirst.balance)
  assert.deepEqual(batchBalances.items[1]!.balance, singleSecond.balance)
  assert.equal(amounts(batchBalances.items[0]!.balance.outstanding), '46.00')
  assert.equal(amounts(batchBalances.items[1]!.balance.outstanding), '56.00')

  await assert.rejects(
    n.reads.getInvoiceBalances(n.actor, { snapshot: pinned, invoiceIds: [first.id, foreign.id] }),
    { code: 'not_found' },
  )

  const sources = [
    { kind: 'credit' as const, creditId: credit.id },
    { kind: 'settlement' as const, settlementId: payment.id },
  ]
  const [singleCredit, singlePayment] = await Promise.all([
    n.reads.getSourceCapacity(n.actor, { snapshot: pinned, source: sources[0]! }),
    n.reads.getSourceCapacity(n.actor, { snapshot: pinned, source: sources[1]! }),
  ])
  const batchCapacities = await n.reads.getSourceCapacities(n.actor, { snapshot: pinned, sources })
  assert.equal(batchCapacities.items.length, 2)
  assert.deepEqual(batchCapacities.items[0]!.capacity, singleCredit.capacity)
  assert.deepEqual(batchCapacities.items[1]!.capacity, singlePayment.capacity)
  assert.equal(amounts(batchCapacities.items[0]!.capacity.available), '0.00')
  assert.equal(amounts(batchCapacities.items[1]!.capacity.available), '50.00')
})
