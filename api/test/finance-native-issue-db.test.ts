import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeIssueFixture, issueGate, waitForIssueBlockers } from './finance-native-issue.fixture.js'
import { prepareNumberedFinanceInvoice } from '../src/services/finance-native-issue/index.js'
import { executeFinanceNativeMutation, recoverFinanceNativeOperation } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip

for (const country of ['GB', 'CZ'] as const)
  dbTest(country + ' exact saved review is preparation only; legal refusal preserves money, intent and number', async t => {
    const f = await createFinanceNativeIssueFixture(country); t.after(f.close)
    const { command, request } = await f.saveDraft()
    const before = await f.financialState()
    const prepared = await f.issueService.prepare(f.actor, command)
    assert.equal(prepared.kind, 'reviewed_saved_intent')
    assert.deepEqual(prepared.command, command)
    assert.deepEqual(prepared.draft, request.content)
    assert.equal(prepared.calculation.netAmount, '100.00')
    assert.equal(prepared.calculation.taxAmount, country === 'GB' ? '20.00' : '21.00')
    assert.equal(prepared.calculation.grossAmount, country === 'GB' ? '120.00' : '121.00')
    assert.equal(prepared.countryEvaluation, 'requires_native_operation')
    assert.equal(prepared.issueReadiness, 'unavailable')
    assert.equal(prepared.customerAvailability, 'not_evidenced')
    assert.ok(prepared.blockers.includes('legal_lifecycle_admission_required'))
    assert.equal(Object.hasOwn(prepared, 'operationId'), false)
    await assert.rejects(f.issueService.issue(f.actor, command), { issueReason: 'legal_issue_unavailable' })
    assert.deepEqual(await f.financialState(), before)
    assert.deepEqual((await f.prisma.financeDraft.findFirstOrThrow({ where: { id: command.draftId,
      organizationId: f.org.id, teamId: f.team.id } })).content, request.content)
    assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
    const numbered = await f.prepare(command)
    assert.equal(numbered.receipt.action, 'invoice.prepare')
    const row = await f.prisma.financeNativeDocument.findUniqueOrThrow({ where: { id: numbered.receipt.resultId },
      include: { legalPreparation: true, legalFinalization: true, legalEvidence: true } })
    assert.equal(row.number, 'I/1')
    assert.deepEqual(row.legalPreparation?.command, command)
    assert.equal(row.legalPreparation?.inputHash, numbered.receipt.inputHash)
    assert.equal(row.legalFinalization, null)
    assert.ok(row.legalEvidence)
    assert.deepEqual(await f.prepare(command), { replayed: true, receipt: numbered.receipt })
    const visible = await f.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM finance_native_final_documents
      WHERE ledger_id=${f.ledgerId}::uuid AND id=${row.id}::uuid`
    assert.deepEqual(visible, [])
    // A direct writer cannot materialize an issued obligation from the numbered row.
    await assert.rejects(f.prisma.$transaction(async tx => {
      const operation = await tx.financeNativeOperation.create({ data: { id: randomUUID(), ledgerId: f.ledgerId,
        key: randomUUID(), contractVersion: 1, inputHash: numbered.receipt.inputHash,
        humanSubject: numbered.receipt.actor.humanSubject, action: 'invoice.issue', resultId: row.id } })
      await tx.financeNativeEvent.create({ data: { ledgerId: f.ledgerId, operationId: operation.id,
        sequence: 0n, entityId: row.id, kind: operation.action, effectiveAt: new Date(0) } })
    }), /P0002|query returned no rows/i)
    assert.equal(await f.prisma.financeNativeLegalFinalization.count({ where: { documentId: row.id } }), 0)
  })

dbTest('unsupported case and mismatched issuer facts refuse before legal admission without rounding or numbering', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close)
  const { command } = await f.saveDraft(); const before = await f.financialState()
  await assert.rejects(f.issueService.issue(f.actor, { ...command,
    facts: { ...command.facts, supplyStatus: 'advance' } }), { reason: 'rules_refused' })
  await assert.rejects(f.issueService.issue(f.actor, { ...command,
    facts: { ...command.facts, issuerContact: 'different@fixture.invalid' } }), { reason: 'evidence_mismatch' })
  assert.deepEqual(await f.financialState(), before)
})

for (const change of ['version', 'denied', 'unavailable'] as const)
  dbTest('new issue refuses current CRM ' + change + ' and keeps the saved source history', async t => {
    const f = await createFinanceNativeIssueFixture(); t.after(f.close)
    const { command } = await f.saveDraft(); const before = await f.financialState()
    if (change === 'version') f.state.recordVersion++
    else f.state.mode = change
    await assert.rejects(f.issueService.issue(f.actor, command), {
      issueReason: change === 'version' ? 'source_changed'
        : change === 'denied' ? 'source_not_found' : 'sources_unavailable',
    })
    assert.deepEqual(await f.financialState(), before)
    assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: command.draftId,
      organizationId: f.org.id, teamId: f.team.id } }), 1)
  })

dbTest('a formerly accepted CRM field is rechecked even if its record version did not change', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close)
  const { command, request } = await f.saveDraft()
  const resolved = await f.service.resolve(f.actor, f.reference)
  const next = { ...request, key: randomUUID(), expectedRevision: 1,
    content: FinanceDraftContentSchema.parse({ ...request.content, billTo: { ...request.content.billTo,
      commercial: { ...request.content.billTo.commercial, legalName: { value: resolved.client.displayName,
        source: { kind: 'crm', reference: f.reference, fieldKey: 'displayName',
          authorityVersion: resolved.provenance.authorityVersion, schemaVersion: resolved.client.schemaVersion,
          recordVersion: resolved.client.recordVersion, observedAt: resolved.provenance.observedAt } } } } }) }
  await f.drafts.save(f.actor, next)
  const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: command.draftId,
    organizationId: f.org.id, teamId: f.team.id, revision: 2 } })
  const reviewed = { ...command, expectedDraftRevision: 2, expectedDraftHash: event.contentHash }
  f.state.hideName = true
  await assert.rejects(f.issueService.prepare(f.actor, reviewed), { issueReason: 'source_not_found' })
  assert.equal((await f.financialState()).documents, 0)
})

dbTest('removed original evidence refuses; a different file is never substituted', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close)
  const { command, request } = await f.saveDraft(); const file = await f.linkedFile()
  const content = FinanceDraftContentSchema.parse({ ...request.content,
    evidence: [{ attachmentId: file.attachment.id, purpose: 'source_document' }],
    lines: request.content.lines.map(line => ({ ...line, description: { ...line.description,
      source: { kind: 'file', attachmentId: file.attachment.id, locator: 'page 1' } } })) })
  await f.drafts.save(f.actor, { ...request, key: randomUUID(), expectedRevision: 1, content })
  const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: command.draftId,
    organizationId: f.org.id, teamId: f.team.id, revision: 2 } })
  await f.prisma.attachment.update({ where: { id: file.attachment.id }, data: { removedAt: new Date() } })
  const before = await f.financialState()
  await assert.rejects(f.issueService.issue(f.actor, { ...command, expectedDraftRevision: 2,
    expectedDraftHash: event.contentHash }), { issueReason: 'source_not_found' })
  assert.deepEqual(await f.financialState(), before)
})

dbTest('local binding withdrawal after provider preparation wins across a proven ledger-lock wait',
  { timeout: 25000 }, async t => {
    const f = await createFinanceNativeIssueFixture(); t.after(f.close)
    const { command } = await f.saveDraft(); const entered = issueGate()
    let blocker: Awaited<ReturnType<typeof f.hold>> | undefined
    f.hooks.beforeProviderCall = async tool => {
      if (tool === 'crm_record_get' && !blocker) { blocker = await f.hold(); entered.release() }
    }
    const pending = f.issueService.issue(f.actor, command)
    const refused = assert.rejects(pending, { issueReason: 'source_changed' })
    await entered.promise
    try {
      await waitForIssueBlockers(f.prisma, blocker!.pid, 1)
      await f.prisma.financeClientBinding.update({ where: { id: f.reference.authorityBindingId },
        data: { retiredAt: new Date() } })
    } finally { await blocker!.release() }
    await refused
    assert.equal((await f.financialState()).documents, 0)
    assert.equal((await f.financialState()).nextNumber, 1n)
  })

dbTest('existing exact key replays before changed draft, missing CRM composition and provider outage', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close)
  const { command, request } = await f.saveDraft()
  const original = await f.prepare(command)
  await f.drafts.save(f.actor, { ...request, key: randomUUID(), expectedRevision: 1,
    content: { ...request.content, terms: { value: 'New retained intent', source: { kind: 'entered' } } } })
  f.state.mode = 'unavailable'; const calls = f.calls.length
  const replay = await prepareNumberedFinanceInvoice(f.prisma, f.actor, command)
  assert.deepEqual(replay, { receipt: original.receipt, replayed: true })
  assert.equal(f.calls.length, calls, 'replay performs no CRM/provider I/O')
  await assert.rejects(prepareNumberedFinanceInvoice(f.prisma, f.actor, { ...command,
    facts: { ...command.facts, legalHold: false } }), { reason: 'operation_collision' })
  const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: command.draftId,
    organizationId: f.org.id, teamId: f.team.id, revision: 2 } })
  await assert.rejects(f.issueService.issue(f.actor, { ...command, key: randomUUID(), expectedDraftRevision: 2,
    expectedDraftHash: event.contentHash }), { issueReason: 'draft_already_prepared' })
  assert.equal((await f.financialState()).documents, 1)
  assert.equal((await f.financialState()).nextNumber, 2n)
})

dbTest('two original-key waiters overlap and recover one unchanged receipt without a source read',
  { timeout: 20000 }, async t => {
    const f = await createFinanceNativeIssueFixture(); t.after(f.close)
    const { command } = await f.saveDraft(); const original = await f.prepare(command)
    const blocker = await f.hold(true); const calls = f.calls.length
    const one = prepareNumberedFinanceInvoice(f.prisma, f.actor, command)
    const two = prepareNumberedFinanceInvoice(f.prisma, f.actor, command)
    try { await waitForIssueBlockers(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
    for (const result of await Promise.all([one, two]))
      assert.deepEqual(result, { receipt: original.receipt, replayed: true })
    assert.equal(f.calls.length, calls)
    assert.equal((await f.financialState()).documents, 1)
  })

dbTest('lost committed fixture response remains recoverable; failed output never deletes accepted history', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close); const { command } = await f.saveDraft()
  const lost = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
      await target.$transaction(work, options); throw Error('Test transport lost the committed response')
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(executeFinanceNativeMutation(lost, f.actor, command, f.writer), { reason: 'transaction_failed' })
  const recovered = await prepareNumberedFinanceInvoice(f.prisma, f.actor, command)
  assert.equal(recovered.replayed, true)
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  assert.deepEqual((await recoverFinanceNativeOperation(f.prisma, f.actor,
    { ledgerId: f.ledgerId, key: command.key, action: 'invoice.prepare' })).receipt, recovered.receipt)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(prepareNumberedFinanceInvoice(f.prisma, f.actor, command), { reason: 'authority_denied' })
  assert.equal((await f.financialState()).documents, 1)
  assert.equal((await f.financialState()).nextNumber, 2n)
})

for (const resource of ['finance_invoice', 'finance_draft'] as const)
  dbTest('withdrawn ' + resource + ' policy before source use does not fall back to role claims', async t => {
    const f = await createFinanceNativeIssueFixture(); t.after(f.close)
    const { command } = await f.saveDraft(); const calls = f.calls.length
    await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id,
      resourceType: resource, action: resource === 'finance_invoice' ? 'create' : 'view' } })
    await assert.rejects(f.issueService.issue(f.actor, command), resource === 'finance_invoice'
      ? { reason: 'policy_denied' } : { issueReason: 'source_not_found' })
    assert.equal(f.calls.length, calls)
    assert.equal((await f.financialState()).documents, 0)
  })

dbTest('a sibling-team issuer reference is refused without any CRM/provider lookup', async t => {
  const f = await createFinanceNativeIssueFixture(); t.after(f.close)
  const { command } = await f.saveDraft(); const calls = f.calls.length
  await assert.rejects(f.issueService.issue(f.actor, { ...command,
    issuer: { ...command.issuer, teamId: f.sibling.id } }), { reason: 'scope_not_found' })
  assert.equal(f.calls.length, calls)
  assert.equal((await f.financialState()).documents, 0)
})
