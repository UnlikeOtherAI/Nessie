import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { FinanceNativeDocumentSchema } from '@nessie/schemas'
import { FinanceNativeDocumentEvidenceSchema } from '@nessie/schemas/finance-native-operations'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { executeFinanceNativeMutation, financeNativeLegalRenderSource,
  verifyFinanceNativeDocumentEvidence } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const retained = (row: Prisma.FinanceNativeDocumentEvidenceGetPayload<Record<string, never>>) =>
  FinanceNativeDocumentEvidenceSchema.parse({ documentId: row.documentId, operationId: row.operationId,
    rules: row.rules, evidenceHash: row.evidenceHash,
      minimumRetainThrough: row.minimumRetainThrough.toISOString().slice(0, 10),
    legalHold: row.legalHold, preparation: row.preparation })

for (const country of ['GB', 'CZ'] as const) dbTest(country + ' full original legal facts and hold reach a typed render source', async t => {
  const f = await createFinanceNativeCoreFixture(country); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const draft = await f.saveDraft(); const issued = await f.prepare(draft.command)
  assert.equal(issued.replayed, false, 'no independent invoice view grant is required for create receipt')
  await assert.rejects(f.prepare({ ...draft.command, facts: { ...draft.command.facts, legalHold: false } }),
    { reason: 'operation_collision' })
  const document = await f.prisma.financeNativeDocument.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, id: issued.receipt.resultId },
      include: { legalEvidence: true, associations: true } })
  assert.ok(document.legalEvidence)
  const evidence = retained(document.legalEvidence)
  assert.deepEqual(verifyFinanceNativeDocumentEvidence(evidence), evidence)
  assert.equal(evidence.legalHold, true)
  assert.equal(evidence.minimumRetainThrough, country === 'GB' ? '2032-12-31' : '2036-11-30')
  assert.equal(evidence.preparation.customerAvailability, 'not_evidenced')
  const association = document.associations[0]!
  const dto = FinanceNativeDocumentSchema.parse({ id: document.id, kind: 'invoice',
    authority: { issuer: f.configuration.reference, ledger: { kind: 'native', ledgerId: f.ledgerId,
      organizationId: f.org.id, teamId: f.team.id } },
        issuerConfiguration: f.configuration,
    economicDebtor: document.economicDebtor, seriesId: document.seriesId,
      seriesNumber: document.seriesNumber.toString(),
    number: document.number, issueDate: '2026-11-08', content: document.content, calculation: document.calculation,
    policies: document.policies, evidenceHash: document.evidenceHash, operationId: document.operationId,
    association: { id: association.id, documentId: document.id, revision: 1, client: association.client,
      reason: association.reason, operationId: association.operationId }, sourceDraftId: document.sourceDraftId,
    sourceDraftRevision: document.sourceDraftRevision })
  const source = financeNativeLegalRenderSource(dto, evidence)
  assert.equal(source.issuerCommercial.issuerContact, f.facts.issuerContact)
  assert.equal(source.issuerCommercial.czechRegisterEntry, f.facts.czechRegisterEntry)
  assert.equal(source.customerAvailability, 'not_asserted')
  assert.throws(() => financeNativeLegalRenderSource(dto, { ...evidence, legalHold: false }), { reason: 'evidence_mismatch' })
  for (const sql of ['UPDATE finance_native_document_evidence SET legal_hold=false WHERE document_id=$1',
    'DELETE FROM finance_native_document_evidence WHERE document_id=$1'])
    await assert.rejects(f.prisma.$executeRawUnsafe(sql, document.id))
  await assert.rejects(f.prisma.$executeRawUnsafe('UPDATE finance_native_issuer_versions '
    + "SET commercial_profile='{}'::jsonb WHERE ledger_id=$1::uuid", f.ledgerId))
  const replay = await f.prepare(draft.command)
  assert.deepEqual(replay.receipt, issued.receipt); assert.equal(replay.replayed, true)
  const changed = { ...draft.request, key: randomUUID(), expectedRevision: 1,
    content: { ...draft.request.content, terms: { value: 'Changed later', source: { kind: 'entered' as const } } } }
  await f.drafts.save(f.actor, changed)
  const later = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: draft.command.draftId,
    organizationId: f.org.id, teamId: f.team.id, revision: 2 } })
  await assert.rejects(f.prepare({ ...draft.command, key: randomUUID(), expectedDraftRevision: 2,
    expectedDraftHash: later.contentHash }), { issueReason: 'draft_already_prepared' })
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 1)
  assert.deepEqual((await f.prepare(draft.command)).receipt, issued.receipt, 'replay precedes current draft revision')
  assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({ where: { ledgerId: f.ledgerId,
    id: f.series.seriesId } })).nextNumber, 2n)
})

for (const fault of ['missing', 'short_retention', 'drop_hold', 'false_availability'] as const)
  dbTest('candidate refuses ' + fault + ' legal evidence atomically without consuming a number', async t => {
    const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
    await f.grant({ resourceType: 'finance_invoice', action: 'create' })
    const draft = await f.saveDraft()
    const writer = { ...f.writer, prepare: async (context: Parameters<typeof f.writer.prepare>[0],
      command: Parameters<typeof f.writer.prepare>[1]) => {
      const tx = new Proxy(context.tx, { get(target, key) {
        if (key === 'financeNativeDocumentEvidence') return { create: async (args: {
          data: Prisma.FinanceNativeDocumentEvidenceUncheckedCreateInput }) => {
          if (fault === 'missing') return undefined
          const data = { ...args.data,
            ...(fault === 'short_retention' ? { minimumRetainThrough: new Date('2026-11-08T00:00:00Z') } : {}),
            ...(fault === 'drop_hold' ? { legalHold: false } : {}),
            ...(fault === 'false_availability' ? { preparation: {
              kind: 'accepted_commercial_content', customerAvailability: 'delivered_to_customer' } } : {}) }
          return target.financeNativeDocumentEvidence.create({ data })
        } }
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      } })
      return f.writer.prepare({ ...context, tx }, command)
    } }
    await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, draft.command, writer), { reason: 'transaction_failed' })
    assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
      where: { ledgerId: f.ledgerId, id: f.series.seriesId } })).nextNumber, 1n)
    assert.equal((await f.prepare(draft.command)).replayed, false, 'a supported retry recovers without deleting failed work')
  })

for (const phase of ['before_effect', 'before_commit'] as const)
  dbTest('original expiry ' + phase + ' rolls back every new effect and permits a fresh exact attempt', async t => {
    const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
    await f.grant({ resourceType: 'finance_invoice', action: 'create' }); const draft = await f.saveDraft()
    const writer = { ...f.writer, prepare: async (context: Parameters<typeof f.writer.prepare>[0],
      command: Parameters<typeof f.writer.prepare>[1]) => {
      const effect = await f.writer.prepare(context, command)
      if (phase === 'before_effect') f.human.state.now = Date.now() + 120000
      return { resultId: effect.resultId, apply: async () => {
        await effect.apply()
        if (phase === 'before_commit') f.human.state.now = Date.now() + 120000
      } }
    } }
    await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, draft.command, writer),
      { reason: 'authority_unavailable' })
    assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
      key: draft.command.key } }), 0)
    f.human.state.now = null
    assert.equal((await f.prepare(draft.command)).replayed, false)
  })

dbTest('dated issuer facts cannot be silently replaced by current input or a copied human profile', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' }); const draft = await f.saveDraft()
  const changed = { ...draft.command, facts: { ...draft.command.facts, issuerContact: 'different@fixture.invalid' } }
  await assert.rejects(f.prepare(changed), { reason: 'evidence_mismatch' })
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal((await f.prisma.financeNativeIssuerVersion.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, issuerId: f.issuerId } })).commercialProfile !== null, true)
})
