import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeLegalStatementSchema } from '@nessie/schemas/finance-native-legal'
import { legalAvailability, legalResponsibility, legalRetention, validateLegalAttempt,
  legalDocumentLifecycle, requireLegalAvailabilityForFinalization,
  type LegalFact } from '../src/services/finance-native-legal/state.js'

const target = { kind: 'document' as const, documentKind: 'invoice' as const,
  documentId: randomUUID(), version: 1 as const, evidenceHash: 'a'.repeat(64) }
const source = { attachmentId: randomUUID(), source: { kind: 'message' as const, id: randomUUID() }, sha256: 'f'.repeat(64) }
const statement = () => { const result = FinanceNativeLegalStatementSchema.parse({ kind: 'availability', target,
  artifact: { id: randomUUID(), version: 1, sha256: 'b'.repeat(64) }, attemptId: randomUUID(),
  recipient: { economicDebtorHash: 'c'.repeat(64), destination: 'debtor@fixture.invalid' },
  method: 'existing_transmission', outcome: 'unknown', occurredAt: '2026-11-08T10:00:00Z', plannedFor: null,
  observation: 'No final provider outcome was recorded.' });
  if (result.kind !== 'availability') throw Error('Expected availability'); return result }
const fact = (s: unknown, revision = 1, sequence = '1'): LegalFact => ({ id: randomUUID(), source,
  statement: FinanceNativeLegalStatementSchema.parse(s), revision, sequence,
  operationId: randomUUID(), knownAt: '2026-11-08T12:00:00Z', effectiveAt: '2026-11-08T10:00:00Z' })

test('unknown and failed attempts survive same-attempt recovery with exact identity and CAS', () => {
  const original = statement(), unknown = fact(original)
  assert.equal(validateLegalAttempt([unknown], { ...original, outcome: 'transmitted' }, 1), 2)
  assert.throws(() => validateLegalAttempt([unknown], original, 0), { code: 'stale_attempt' })
  if (original.kind !== 'availability') assert.fail('Expected availability')
  for (const changed of [{ ...original, recipient: { ...original.recipient, destination: 'other@fixture.invalid' } },
    { ...original, artifact: { ...original.artifact, sha256: 'd'.repeat(64) } },
    { ...original, target: { ...target, evidenceHash: 'e'.repeat(64) } }]) {
    assert.throws(() => validateLegalAttempt([unknown], changed, 1), { code: 'evidence_mismatch' })
  }
  const accepted = fact({ ...original, outcome: 'transmitted' }, 2, '2')
  assert.throws(() => validateLegalAttempt([unknown, accepted], original, 2), { code: 'attempt_final' })
  assert.equal(unknown.statement.kind === 'availability' && unknown.statement.outcome, 'unknown')
})

test('preparation/download/plans and failed/unknown effort never prove availability or recognition', () => {
  const baseline = statement()
  const cases = [
    { ...baseline, method: 'preparation', outcome: 'prepared' },
    { ...baseline, method: 'issuer_download', outcome: 'downloaded' },
    { ...baseline, method: 'planned', outcome: 'planned', occurredAt: null, plannedFor: '2026-12-01T00:00:00Z' },
    { ...baseline, method: 'reasonable_recipient_effort', outcome: 'failed' }, baseline,
  ]
  assert.equal(legalAvailability(cases.map(s => fact(s))).status, 'not_evidenced')
  const observed = legalAvailability([fact({ ...baseline, method: 'reasonable_recipient_effort', outcome: 'effort_recorded' })])
  assert.equal(observed.status, 'recorded_evidence')
  assert.equal(observed.taxRecognition, 'not_determined')
})

test('both responsibility roles must match the exact target and reference', () => {
  const referenceId = randomUUID(), base = { kind: 'responsibility', target, referenceId, subject: 'uoa-stable-subject',
    signature: 'authenticated_application_record',
    declaration: 'accepted', statement: 'Přijímám odpovědnost za tuto účetní operaci.' }
  const transaction = fact({ ...base, role: 'transaction_responsible' })
  const accounting = fact({ ...base, role: 'accounting_entry_responsible' })
  assert.equal(legalResponsibility([], target, referenceId).status, 'missing')
  assert.equal(legalResponsibility([transaction], target, referenceId).status, 'missing')
  assert.equal(legalResponsibility([transaction, accounting], target, randomUUID()).status, 'missing')
  assert.equal(legalResponsibility([transaction, accounting], { ...target, evidenceHash: 'd'.repeat(64) }, referenceId).status, 'missing')
  assert.equal(legalResponsibility([transaction, accounting], target, referenceId).status, 'recorded')
})

test('longest retention and inherited holds survive unpaid claims beyond the floor and settlement', () => {
  const claimReference = randomUUID(), common = { kind: 'retention', target, claimReference,
    explanation: 'Retain the unpaid claim and its settlement evidence.' }
  const unpaid = fact({ ...common, reason: 'unpaid_cz_claim', retainThrough: null,
    occurredAt: '2026-11-08T10:00:00Z', settlementPeriodEnd: null }, 1, '2')
  const settled = fact({ ...common, reason: 'cz_claim_settled', retainThrough: '2038-12-31',
    occurredAt: '2038-02-01T10:00:00Z', settlementPeriodEnd: '2038-12-31' }, 1, '4')
  const held = fact({ ...common, claimReference: null, reason: 'legal_hold', retainThrough: '2040-01-01',
    occurredAt: '2026-11-08T10:00:00Z', settlementPeriodEnd: null }, 1, '3')
  assert.deepEqual(legalRetention('2036-12-31', false, [unpaid]).unresolvedClaims, [claimReference])
  const state = legalRetention('2036-12-31', true, [settled, unpaid, held])
  assert.equal(state.minimumRetainThrough, '2040-01-01')
  assert.equal(state.legalHold, true)
  assert.deepEqual(state.unresolvedClaims, [])
  assert.equal(state.deletionEligibility, 'not_assessed')
})

test('one prepared document remains outside principal/schedules until a real finalization row exists', () => {
  const unknown = statement(), failed = { ...unknown, outcome: 'failed' as const }
  assert.equal(legalDocumentLifecycle(true, false, []).lifecycle, 'prepared')
  assert.equal(legalDocumentLifecycle(true, false, [fact(unknown)]).principalAvailability, 'withheld')
  assert.equal(legalDocumentLifecycle(true, false, [fact(unknown), fact(failed, 2, '2')]).lifecycle, 'prepared')
  const transmitted = fact({ ...unknown, outcome: 'transmitted' })
  assert.equal(legalDocumentLifecycle(true, false, [transmitted]).lifecycle, 'recorded_issue_awaiting_finalization')
  assert.equal(legalDocumentLifecycle(true, false, [transmitted]).scheduleCoverage, 'pending_preparations')
  assert.equal(legalDocumentLifecycle(true, true, [transmitted]).lifecycle, 'issued')
  assert.equal(legalDocumentLifecycle(false, false, []).lifecycle, 'legacy_unassessed')
})

test('finalization needs actual same-document/artifact/debtor/date observations; unknown/effort/download cannot suffice', () => {
  const original = statement()
  const success = fact({ ...original, outcome: 'transmitted' })
  const validate = (f: LegalFact) => requireLegalAvailabilityForFinalization([f], [f.id],
    original.artifact, original.recipient.economicDebtorHash, '2026-11-08')
  assert.equal(validate(success).issueOccurredAt, original.occurredAt)
  for (const s of [original, { ...original, method: 'issuer_download', outcome: 'downloaded' },
    { ...original, method: 'reasonable_recipient_effort', outcome: 'effort_recorded' },
    { ...original, outcome: 'transmitted', artifact: { ...original.artifact, sha256: 'e'.repeat(64) } },
    { ...original, outcome: 'transmitted', occurredAt: '2026-11-09T10:00:00Z' }]) {
    assert.throws(() => validate(fact(s)), { code: 'not_finalizable' })
  }
})
