import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeLegalRecordCommandSchema, FinanceNativeLegalStatementSchema,
  FinanceNativeCreditPrepareSchema, FinanceNativeCreditFinalizeSchema } from '../finance-native-legal.js'

const target = { kind: 'document', documentKind: 'invoice', documentId: randomUUID(), version: 1, evidenceHash: 'a'.repeat(64) }
const availability = () => ({ kind: 'availability', target,
  artifact: { id: randomUUID(), version: 1, sha256: 'b'.repeat(64) }, attemptId: randomUUID(),
  recipient: { economicDebtorHash: 'c'.repeat(64), destination: 'accounts@fixture.invalid' },
  method: 'existing_transmission', outcome: 'unknown', occurredAt: '2026-11-08T10:00:00.000Z',
  plannedFor: null, observation: 'Provider receipt was not available; outcome remains unknown.' })

test('legal statements refuse a bare identifier, authority flags and unsupported signatures', () => {
  assert.equal(FinanceNativeLegalStatementSchema.safeParse({ referenceId: randomUUID() }).success, false)
  assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...availability(), authorized: true }).success, false)
  const responsibility = { kind: 'responsibility', target, referenceId: randomUUID(),
    role: 'transaction_responsible', subject: 'stable-uoa-subject',
    signature: 'authenticated_application_record', declaration: 'accepted', statement: 'I accept responsibility for this transaction.' }
  assert.equal(FinanceNativeLegalStatementSchema.safeParse(responsibility).success, true)
  assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...responsibility, signature: 'qualified_signature' }).success, false)
})

test('preparation, issuer download and future plans cannot become actual availability outcomes', () => {
  for (const method of ['preparation', 'issuer_download', 'planned']) {
    assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...availability(), method, outcome: 'transmitted' }).success, false)
  }
  assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...availability(), method: 'planned',
    outcome: 'planned', occurredAt: null, plannedFor: '2027-01-01T00:00:00Z' }).success, true)
  assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...availability(), method: 'reasonable_recipient_effort',
    outcome: 'effort_recorded' }).success, true)
})

test('Czech claim settlement requires a retained period through settlement; no release or erasure command exists', () => {
  const s = { kind: 'retention', target, reason: 'cz_claim_settled', retainThrough: '2038-12-31',
    occurredAt: '2038-02-01T10:00:00Z', claimReference: randomUUID(), settlementPeriodEnd: '2038-12-31',
    explanation: 'The recorded claim settled in this accounting period.' }
  assert.equal(FinanceNativeLegalStatementSchema.safeParse(s).success, true)
  for (const change of [{ retainThrough: null }, { settlementPeriodEnd: null }, { retainThrough: '2037-12-31' },
    { reason: 'hold_release' }, { erase: true }]) {
    assert.equal(FinanceNativeLegalStatementSchema.safeParse({ ...s, ...change }).success, false)
  }
})

test('commands commit complete statements, exact source and explicit attempt revision', () => {
  const command = { contractVersion: 1, ledgerId: randomUUID(), key: randomUUID(), statement: availability(),
    evidence: { attachmentId: randomUUID(), source: { kind: 'message', id: randomUUID() }, sha256: 'd'.repeat(64) },
    expectedAttemptRevision: 0 }
  assert.equal(FinanceNativeLegalRecordCommandSchema.safeParse(command).success, true)
  assert.equal(FinanceNativeLegalRecordCommandSchema.safeParse({ ...command,
    expectedAttemptRevision: undefined }).success, false)
  assert.equal(FinanceNativeLegalRecordCommandSchema.safeParse({ ...command,
    statement: { ...availability(), artifact: null } }).success, false)
})

test('finalization retains the full original credit command and requires a separate immutable key/evidence selection', () => {
  const ledgerId = randomUUID(), originalKey = randomUUID()
  const preparedCommand = { contractVersion: 1, ledgerId, key: originalKey,
    issuer: { organizationId: randomUUID(), teamId: randomUUID(), issuerId: randomUUID(), configurationVersion: 1 },
    seriesId: randomUUID(), originalInvoiceId: randomUUID(), expectedCorrectionSequence: '0', issueDate: '2026-11-08',
    reason: 'Agreed reduction', lines: [{ lineId: 'line', netAmount: '10.00', quantity: '1' }],
    correction: { correctionCase: 'agreed_price_reduction', eventDate: '2026-11-08', vatStatusUnchanged: true,
      refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
      retentionExtensionThrough: null, legalHold: false } }
  const request = { contractVersion: 1, ledgerId, key: randomUUID(), documentKind: 'credit',
    preparedCommand, preparation: { target: { ...target, documentKind: 'credit' }, operationId: randomUUID(),
      inputHash: 'e'.repeat(64) }, artifact: { id: randomUUID(), version: 1, sha256: 'b'.repeat(64) },
    availabilityRecordIds: [randomUUID()], responsibilityRecordIds: [], expectedLegalSequence: '3' }
  assert.equal(FinanceNativeCreditPrepareSchema.safeParse(preparedCommand).success, true)
  assert.equal(FinanceNativeCreditFinalizeSchema.safeParse(request).success, true)
  for (const change of [{ key: originalKey }, { preparedCommand: { ...preparedCommand, correction: {} } },
    { issued: true }, { availabilityRecordIds: [] }, { preparedCommand: null },
    { preparation: { ...request.preparation, target: { ...target, documentKind: 'invoice' } } }]) {
    assert.equal(FinanceNativeCreditFinalizeSchema.safeParse({ ...request, ...change }).success, false)
  }
})
