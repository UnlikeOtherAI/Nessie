import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { AuthorizedActionContextSchema, FinanceDraftContentSchema } from '@nessie/schemas'
import { FinanceNativeInvoiceCommitSchema } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { issueFinanceNativeInvoice, prepareFinanceNativeInvoice } from '../src/services/finance-native-issue/index.js'
import { readFinanceNativeIssueSnapshot } from '../src/services/finance-native-issue/snapshot.js'
import { financeNativeHash } from '../src/services/finance-native-core/index.js'
import { financeDraftCalculation } from '../src/services/finance-drafts/content.js'
import { financeDraftHash } from '../src/services/finance-drafts/receipts.js'

const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
const snapshotFixture = () => {
  const organizationId = randomUUID(), teamId = randomUUID(), issuerId = randomUUID(), ledgerId = randomUUID()
  const reference = { organizationId, teamId, provider: 'deepcrm' as const,
    authorityBindingId: randomUUID(), nativeObjectId: 'company', nativeRecordId: 'record-1' }
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === 'GB')!
  const configuration = { schemaVersion: 1, reference: { organizationId, teamId, issuerId, configurationVersion: 1 },
    business: { legalName: 'Issuer Ltd', postalAddress: { lines: ['1 Street'], countryCode: 'GB' },
      registrations: [], taxRegistrations: [] }, issuingCountryCode: 'GB', defaultCurrencyCode: 'GBP',
    ruleset: rule.reference, retentionPolicy: rule.retentionPolicy }
  const content = FinanceDraftContentSchema.parse({ schemaVersion: 1,
    billTo: { role: 'business', reference, commercial: { legalName: entered('Accepted name') } },
    deliveryContact: null, payer: null, serviceLocation: null, issuerIntent: {},
    currency: entered('GBP'), issueDate: entered('2026-11-08'), dueDate: entered('2026-12-08'),
    terms: entered('Agreed due date'), evidence: [], lines: [{ lineId: 'one', description: entered('Service'),
      quantity: entered('1'), unitPrice: entered('100'), discountPercent: entered('0'),
      tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] }) }] })
  const referenceObservations = [{ reference, role: 'business', authorityVersion: 'v1', schemaVersion: 'v1',
    recordVersion: 'v1', observedAt: '2026-11-08T12:00:00.000Z' }]
  const saved = { content, referenceObservations, ...financeDraftCalculation(content) }
  const command = FinanceNativeInvoiceCommitSchema.parse({ contractVersion: 1, ledgerId, key: randomUUID(),
    draftId: randomUUID(), expectedDraftRevision: 1, expectedDraftHash: financeDraftHash(saved),
    issuer: configuration.reference, seriesId: randomUUID(), facts: {
      legalForm: 'uk_private_limited', issuerEstablishedCountryCode: 'GB', debtorEstablishedCountryCode: 'GB',
      placeOfSupplyCountryCode: 'GB', territory: 'great_britain', recipientKind: 'business', supplyKind: 'services',
      supplyStatus: 'completed', regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false,
      supplyDate: '2026-11-08', taxPointDate: '2026-11-08', taxTreatment: 'domestic_standard', vatStatus: 'registered',
      vatStatusValidFrom: '2026-01-01', vatStatusValidThrough: null, issuerContact: 'accounts@fixture.invalid',
      czechRegisterEntry: null, recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true, plannedAvailabilityDate: '2026-11-08', accountingPeriodEnd: '2026-12-31',
      vatPeriodEnd: '2026-11-30', retentionExtensionThrough: null, legalHold: true,
      accountingResponsibilityReference: null, localTaxFx: null,
      ukTaxPointBasis: { method: 'invoice_within_14_days', validFrom: '2026-01-01', validThrough: null,
        evidenceReference: randomUUID() },
    } })
  const draft = { id: command.draftId, organizationId, teamId, revision: 1, deletedAt: null, ...saved }
  const event = { draftId: command.draftId, organizationId, teamId, revision: 1,
    contentHash: command.expectedDraftHash, content: saved }
  const queries: Array<{ model: string; args: unknown }> = []
  const model = (name: string, read: () => unknown) => ({ findFirst: async (args: unknown) => {
    queries.push({ model: name, args })
    const row = read()
    if (row === null) return null
    assert.ok(row && typeof row === 'object')
    const where = (args as { where: Record<string, unknown> }).where
    for (const [key, value] of Object.entries(where)) {
      assert.ok(Object.hasOwn(row, key), 'Unexpected fixture predicate: ' + key)
      assert.ok(value === null || typeof value !== 'object', 'Unsupported fixture predicate: ' + key)
      if ((row as Record<string, unknown>)[key] !== value) return null
    }
    return row
  } })
  const db = { financeNativeLedger: model('ledger', () => ({ id: ledgerId, organizationId, teamId })),
    financeDraft: model('draft', () => draft), financeDraftEvent: model('event', () => event),
    financeNativeDocument: model('document', () => null),
    financeNativeIssuerVersion: model('issuer', () => ({ ledgerId, issuerId, version: 1, configuration,
      configurationHash: financeNativeHash(configuration), commercialProfile: null, operationId: randomUUID() })),
    financeNativeSeries: model('series', () => ({ id: command.seriesId, ledgerId, issuerId,
      kind: 'invoice', prefix: 'I/', firstNumber: 1n, nextNumber: 1n, numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY })),
  } as unknown as Prisma.TransactionClient
  return { db, command, draft, event, saved, queries, scope: { organizationId, teamId } }
}

test('full commit parsing refuses incomplete/extra authority fields before database or source I/O', async () => {
  const f = snapshotFixture()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
    tenant: f.scope, actionContext: { requestId: randomUUID() } })
  const db = new Proxy({} as PrismaClient, { get: () => { assert.fail('Invalid input must not reach database') } })
  for (const command of [{ ...f.command, facts: {} }, { ...f.command, issueReady: true },
    { ...f.command, facts: { ...f.command.facts, accountingResponsibility: { approved: true } } }]) {
    await assert.rejects(issueFinanceNativeInvoice(db, actor, command), z.ZodError)
    await assert.rejects(prepareFinanceNativeInvoice(db, actor, command), z.ZodError)
  }
})

test('scoped snapshot projects only selected organisation/team, even from a richer internal context', async () => {
  const f = snapshotFixture()
  const context = { ...f.scope, operationId: randomUUID(), tx: f.db, sponsorUserId: randomUUID() }
  const snapshot = await readFinanceNativeIssueSnapshot(f.db, context, f.command)
  assert.equal(snapshot.saved.preview.grossAmount, '120.00')
  for (const name of ['ledger', 'draft', 'event']) {
    const query = f.queries.find(value => value.model === name)!.args as { where: Record<string, unknown> }
    assert.equal(query.where.organizationId, f.scope.organizationId)
    assert.equal(query.where.teamId, f.scope.teamId)
    for (const key of ['operationId', 'tx', 'sponsorUserId', 'projectId']) assert.equal(Object.hasOwn(query.where, key), false)
  }
})

test('a stored hash mismatch or different current content never becomes reviewed intent', async () => {
  const f = snapshotFixture()
  f.event.contentHash = '0'.repeat(64)
  await assert.rejects(readFinanceNativeIssueSnapshot(f.db, f.scope, { ...f.command,
    expectedDraftHash: f.event.contentHash }), { reason: 'evidence_mismatch' })
  f.event.contentHash = f.command.expectedDraftHash
  f.draft.content = { ...f.draft.content, terms: entered('Changed current intent') }
  await assert.rejects(readFinanceNativeIssueSnapshot(f.db, f.scope, f.command), { reason: 'evidence_mismatch' })
})

test('self-conserving stored money still must equal the exact calculation of the saved input', async () => {
  const f = snapshotFixture(); assert.ok(f.saved.preview)
  const preview = { ...f.saved.preview, netAmount: '200.00', taxAmount: '40.00', grossAmount: '240.00',
    lines: f.saved.preview.lines.map(line => ({ ...line, netAmount: '200.00', grossAmount: '240.00',
      taxComponents: line.taxComponents.map(tax => ({ ...tax, amount: '40.00' })) })) }
  const changed = { ...f.saved, preview }; f.event.content = changed; f.draft.preview = preview
  f.event.contentHash = financeDraftHash(changed)
  await assert.rejects(readFinanceNativeIssueSnapshot(f.db, f.scope,
    { ...f.command, expectedDraftHash: financeDraftHash(changed) }), { reason: 'evidence_mismatch' })
})

test('the scoped fixture refuses a sibling-team ledger read even when the ledger ID is known', async () => {
  const f = snapshotFixture(), teamId = randomUUID()
  await assert.rejects(readFinanceNativeIssueSnapshot(f.db, { ...f.scope, teamId },
    { ...f.command, issuer: { ...f.command.issuer, teamId } }), { reason: 'scope_not_found' })
  assert.deepEqual(f.queries.map(value => value.model), ['ledger'])
})
