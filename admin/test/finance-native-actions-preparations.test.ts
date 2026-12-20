import assert from 'node:assert/strict'
import test from 'node:test'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import type { FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import { remainingCreditNet, nativeCommandHash } from '../src/facades/finance-native-actions/gateway'
import { buildNativeActionCommand, emptyNativeActionBuffer, receiptMatches } from '../src/facades/finance-native-actions/model'
import { artifactReference, availabilityTemplate, finalizationCandidate, legalFinalizeCommand, legalRecordCommand,
  readStatement, requireOperationReceipt } from '../src/facades/finance-native-preparations/model'
import { NativePreparationSchema, type NativePreparation } from '../src/facades/finance-native-preparations/contracts'
import { makeNativeActionsData, makeNativeActionReview, nativeActionId as id, nativeFixtureReceipt } from '../e2e/finance-native-actions/data'

const day = '2026-11-09'
const observedAt = day + 'T08:15:00.000Z'
const hash = 'a'.repeat(64)
const source = { attachmentId: id(71), source: { kind: 'ticket' as const, id: id(72) }, sha256: hash }

function preparation(country: 'GB' | 'CZ' = 'GB', kind: 'invoice' | 'credit' = 'invoice') {
  const data = makeNativeActionsData(country)
  const original = kind === 'invoice' ? data.invoice : data.credit
  const buffer = emptyNativeActionBuffer(kind, original.ledgerId, id(kind === 'invoice' ? 8 : 14))
  const prepared = buildNativeActionCommand(original, { ...buffer, fields: kind === 'invoice' ? data.fields : {
    seriesId: id(13), correctionCase: 'agreed_price_reduction', reason: 'Agreed discount', issueDate: day,
    eventDate: day, vatStatusUnchanged: 'yes', accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-11-30',
    legalHold: 'no',
  }, lines: kind === 'credit' ? [{ lineId: 'consulting', selected: true, netAmount: '10.00', quantity: '0.10' }] : [] }, id(30))
  const target = { kind: 'document' as const, documentKind: kind, documentId: id(31), version: 1 as const, evidenceHash: hash }
  const detail = NativePreparationSchema.parse({
    preparation: { target, operationId: id(32), inputHash: hash }, preparedCommand: prepared.command,
    economicDebtorHash: hash, number: 'INV-031', issueDate: day, issuingCountryCode: country,
    responsibilityReference: country === 'CZ' ? id(33) : null, responsibleSubject: 'verified-member',
    state: { target, preparationOperationId: id(32), lifecycle: 'prepared', legalSequence: '0',
      records: [], preparationRecords: [], responsibilities: { status: 'missing', transactionRecordId: null,
        accountingRecordId: null }, customerAvailability: { recordIds: [] } },
    artifacts: [{ artifactId: id(34), documentId: id(31), documentVersion: 1,
      renderVersion: FINANCE_NATIVE_RENDER_VERSION, inputHash: hash,
      format: 'pdf', sha256: hash, byteLength: 2048, customerAvailability: 'not_asserted' }],
  })
  const statement = { kind: 'availability' as const, target, artifact: artifactReference(detail.artifacts[0]!),
    attemptId: id(35), recipient: { economicDebtorHash: hash, destination: 'accounts@fixture.invalid' },
    method: 'existing_transmission' as const, outcome: 'transmitted' as const,
    occurredAt: observedAt, plannedFor: null, observation: 'The source relay recorded transmission.' }
  return { detail, statement, data, prepared }
}
function withRecord(detail: NativePreparation, statement: FinanceNativeLegalStatement,
  revision = 1, recordId = id(36)) {
  const sequence = String(detail.state.records.length + 5)
  return { ...detail, state: { ...detail.state, legalSequence: sequence, records: [...detail.state.records, {
    id: recordId, operationId: id(37), revision, sequence, statement, source,
    knownAt: observedAt, effectiveAt: observedAt,
  }] } }
}

test('a reviewed draft prepares with a distinct commitment and cannot recover an issue receipt', async () => {
  const { prepared, data } = preparation()
  const review = makeNativeActionReview(data.invoice, prepared)
  const preparationHash = await nativeCommandHash('invoice.prepare', review.command)
  const previous = nativeFixtureReceipt(review)
  assert.notEqual(preparationHash, review.inputHash)
  assert.equal(receiptMatches({ ...review, preparationHash }, previous), false)
  const receipt = { ...previous, inputHash: preparationHash, action: 'invoice.prepare' as const }
  assert.equal(receiptMatches({ ...review, preparationHash }, receipt), true)
  await requireOperationReceipt(receipt, 'invoice.prepare', prepared.command)
  await assert.rejects(requireOperationReceipt(receipt, 'invoice.issue', prepared.command))
})

test('valid original bytes bind to the selected evidence and keep exact record and finalisation keys through reload', async () => {
  for (const kind of ['invoice', 'credit'] as const) {
    const { detail, statement } = preparation('GB', kind)
    const bytes = new TextEncoder().encode(JSON.stringify(statement))
    const statementFile = await readStatement(bytes)
    assert.deepEqual(statementFile.statement, statement)
    assert.match(statementFile.sha256, /^[a-f0-9]{64}$/)
    const evidence = { ...source, sha256: statementFile.sha256 }
    const first = await legalRecordCommand(detail, statement, evidence)
    assert.deepEqual(first, await legalRecordCommand(structuredClone(detail), statement, evidence))
    assert.notEqual(first.key, detail.preparedCommand.key)
    const after = withRecord(detail, statement)
    const finalize = await legalFinalizeCommand(after, id(36))
    assert.deepEqual(finalize, await legalFinalizeCommand(structuredClone(after), id(36)))
    assert.equal(finalize.documentKind, kind)
    assert.equal(finalize.expectedLegalSequence, '5')
    assert.deepEqual(finalize.availabilityRecordIds, [id(36)])
    assert.notEqual(finalize.key, first.key)
  }
})

test('empty templates, failed observations, wrong dates and other artifacts cannot finalize', async () => {
  const { detail, statement } = preparation()
  const template = availabilityTemplate(detail, detail.artifacts[0]!, id(35))
  await assert.rejects(readStatement(new TextEncoder().encode(JSON.stringify(template))))
  for (const patch of [{ outcome: 'failed' as const }, { outcome: 'unknown' as const },
    { occurredAt: '2026-11-10T08:15:00.000Z' }, { artifact: { ...statement.artifact, sha256: 'b'.repeat(64) } }]) {
    const after = withRecord(detail, { ...statement, ...patch })
    assert.equal(finalizationCandidate(after, id(36)), undefined)
    await assert.rejects(legalFinalizeCommand(after, id(36)))
  }
  const unknown = withRecord(detail, { ...statement, outcome: 'unknown' })
  const resolved = await legalRecordCommand(unknown, statement, source)
  assert.equal(resolved.expectedAttemptRevision, 1)
  await assert.rejects(legalRecordCommand(unknown, { ...statement, recipient: { ...statement.recipient,
    destination: 'different@fixture.invalid' } }, source))
})

test('Czech finalisation remains blocked until both matched responsibility IDs exist', async () => {
  const { detail, statement } = preparation('CZ')
  const after = withRecord(detail, statement)
  assert.equal(finalizationCandidate(after, id(36)), undefined)
  after.state.responsibilities = { status: 'recorded', transactionRecordId: id(75), accountingRecordId: id(76) }
  const command = await legalFinalizeCommand(after, id(36))
  assert.deepEqual(command.responsibilityRecordIds, [id(75), id(76)])
})

test('cumulative correction capacity subtracts exact decimals and refuses negative capacity', () => {
  assert.equal(remainingCreditNet('999999999999999.001', '999999999999998.90'), '0.101')
  assert.equal(remainingCreditNet('8.00', '8.000'), '0.000')
  assert.throws(() => remainingCreditNet('17.37', '19.00'))
})

test('retired pre-v3 artifacts are excluded from finalizationCandidate and FX form fields serialize to strict localTaxFx', () => {
  const { detail, statement, data } = preparation('GB')
  const retiredDetail: NativePreparation = {
    ...detail,
    artifacts: detail.artifacts.map(item => ({ ...item, renderVersion: 'finance-native-document-v2' })),
  }
  const afterRetired = withRecord(retiredDetail, statement)
  assert.equal(finalizationCandidate(afterRetired, id(36)), undefined)

  const buffer = emptyNativeActionBuffer('invoice', data.invoice.ledgerId, id(8))
  const fxFields = {
    ...data.fields,
    fxSourceCurrency: 'EUR',
    fxTargetCurrency: 'GBP',
    fxRate: '0.8550',
    fxRateDate: '2026-11-09',
    fxRateSource: 'UK market selling rate 2026-11-09',
  }
  const marketContext = {
    ...data.invoice,
    issuer: { ...data.invoice.issuer, commercialProfile: { ...data.invoice.issuer.commercialProfile, ukVatFxMethod: 'market_selling' as const } },
  }
  const built = buildNativeActionCommand(marketContext, { ...buffer, fields: fxFields }, id(91))
  assert.equal(built.kind, 'invoice')
  if (built.kind === 'invoice') {
    assert.deepEqual(built.command.facts.localTaxFx, {
      method: 'market_selling',
      sourceCurrency: 'EUR',
      targetCurrency: 'GBP',
      sourceUnits: '1',
      targetUnits: '0.8550',
      effectiveDate: '2026-11-09',
      sourceReference: 'UK market selling rate 2026-11-09',
    })
  }
  // Undeclared or HMRC-period UK issuers must never be silently relabeled as market_selling.
  const hmrcContext = {
    ...data.invoice,
    issuer: { ...data.invoice.issuer, commercialProfile: { ...data.invoice.issuer.commercialProfile, ukVatFxMethod: 'hmrc_period' as const } },
  }
  const builtHmrc = buildNativeActionCommand(hmrcContext, { ...buffer, fields: fxFields }, id(92))
  assert.equal(builtHmrc.kind === 'invoice' ? builtHmrc.command.facts.localTaxFx?.method : null, 'hmrc_period')
  const builtUnset = buildNativeActionCommand(data.invoice, { ...buffer, fields: fxFields }, id(93))
  assert.equal(builtUnset.kind === 'invoice' ? builtUnset.command.facts.localTaxFx?.method : null, 'other')
})
