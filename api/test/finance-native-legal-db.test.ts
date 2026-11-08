import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { FileService } from '@nessie/runtime'
import { FinanceNativeInvoicePrepareSchema } from '@nessie/schemas/finance-native-legal'
import { executeFinanceNativeMutation, type FinanceNativeTransaction } from '../src/services/finance-native-core/index.js'
import type { FinanceNativeLegalRecordCommand } from '@nessie/schemas/finance-native-legal'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { recordFinanceNativeLegalEvidence, readFinanceNativeLegalEvidence, persistFinanceNativeLegalPreparation,
  finalizeFinanceNativeLegalDocument, type FinanceNativeLegalFinalizationDependencies,
  type FinanceNativeLegalDependencies } from '../src/services/finance-native-legal/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
/** Synthetic file bytes and a local row-only fence exercise persistence; they do not prove the
 * production source-policy fence, real artifact custody or retention of stored source bytes.
 * Human authority, selected-team policy, transaction kernel and PostgreSQL guards are real.
 */
async function fixture() {
  const f = await createFinanceNativeCoreFixture('CZ')
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const saved = await f.saveDraft()
  const target = { kind: 'draft' as const, draftId: saved.command.draftId,
    revision: saved.command.expectedDraftRevision, contentHash: saved.command.expectedDraftHash }
  const payloads = new Map<string, Buffer>()
  const files = { openStream: async (id: string, organizationId: string) => {
    const attachment = await f.prisma.attachment.findFirst({ where: { id, organizationId } })
    const bytes = payloads.get(id)
    return attachment && bytes ? { attachment, stream: Readable.from([bytes]) } : null
  } } as unknown as FileService
  const dependencies: FinanceNativeLegalDependencies = { files,
    fenceOriginalSource: async (context, source) => {
      await context.tx.$queryRaw`SELECT id FROM attachments WHERE id=${source.attachmentId}::uuid FOR SHARE`
    },
    requireFrozenArtifact: async () => { throw Error('Artifact custody deliberately unavailable in this draft-only fixture') } }
  const command = async (role: 'transaction_responsible' | 'accounting_entry_responsible' = 'transaction_responsible',
    subject?: string) => {
    const statement = { kind: 'responsibility' as const, target, referenceId: f.facts.accountingResponsibilityReference!,
      role, subject: subject ?? f.actor.actionContext.uoaIdentity?.subject ?? f.actor.actor.actorId,
      signature: 'authenticated_application_record' as const,
      declaration: 'accepted' as const, statement: 'Přijímám odpovědnost za přesně uvedenou účetní operaci.' }
    const linked = await f.linkedFile(), bytes = Buffer.from(JSON.stringify(statement))
    const attachment = await f.prisma.attachment.update({ where: { id: linked.attachment.id },
      data: { mime: 'application/json', sizeBytes: BigInt(bytes.length) } })
    payloads.set(attachment.id, bytes)
    const input: FinanceNativeLegalRecordCommand = { contractVersion: 1, key: randomUUID(), ledgerId: f.ledgerId,
      statement, expectedAttemptRevision: 0, evidence: { attachmentId: attachment.id,
        source: { kind: 'message', id: attachment.messageId! }, sha256: createHash('sha256').update(bytes).digest('hex') } }
    return { input, attachment }
  }
  const record = (input: unknown, deps = dependencies) =>
    recordFinanceNativeLegalEvidence(f.prisma, f.actor, input, deps)
  return { ...f, target, record, command, dependencies }
}

dbTest('two authenticated Czech roles retain exact structured evidence; replay survives withdrawn file', async t => {
  const f = await fixture(); t.after(f.close)
  const a = await f.command(), b = await f.command('accounting_entry_responsible')
  const first = await f.record(a.input)
  await f.record(b.input)
  const read = await readFinanceNativeLegalEvidence(f.prisma, f.actor, { ledgerId: f.ledgerId, target: f.target })
  assert.equal(read.records.length, 2)
  assert.equal(read.customerAvailability.status, 'not_evidenced')
  await f.prisma.attachment.update({ where: { id: a.attachment.id }, data: { messageId: null } })
  assert.deepEqual(await f.record(a.input), { receipt: first.receipt, replayed: true })
  await assert.rejects(readFinanceNativeLegalEvidence(f.prisma, f.actor,
    { ledgerId: f.ledgerId, target: f.target }), { code: 'source_unavailable' })
  await assert.rejects(f.record({ ...a.input, statement: { ...a.input.statement, statement: 'Changed exact intent' } }),
    { reason: 'operation_collision' })
})

dbTest('source bytes/hash, own subject, team and missing fence refuse without accepting an operation', async t => {
  const f = await fixture(); t.after(f.close)
  const a = await f.command()
  await assert.rejects(f.record({ ...a.input, evidence: { ...a.input.evidence, sha256: '0'.repeat(64) } }),
    { code: 'evidence_mismatch' })
  await assert.rejects(f.record({ ...a.input, ledgerId: randomUUID() }), { code: 'not_found' })
  const impersonated = await f.command('transaction_responsible', 'some-other-stable-subject')
  await assert.rejects(f.record(impersonated.input), { code: 'unsupported' })
  const missingFence: FinanceNativeLegalDependencies =
    { ...f.dependencies, fenceOriginalSource: undefined } as unknown as FinanceNativeLegalDependencies
  await assert.rejects(f.record(a.input, missingFence), { code: 'source_unavailable' })
  const records = await f.prisma.financeNativeOperation.findMany({ where: { ledgerId: f.ledgerId, key: a.input.key } })
  assert.equal(records.length, 0)
})

dbTest('legal records cannot update, delete or erase linked source metadata', async t => {
  const f = await fixture(); t.after(f.close)
  const a = await f.command(), receipt = await f.record(a.input)
  await assert.rejects(f.prisma.financeNativeLegalRecord.update({ where: { id: receipt.receipt.resultId },
    data: { statement: {} } }))
  await assert.rejects(f.prisma.financeNativeLegalRecord.delete({ where: { id: receipt.receipt.resultId } }))
  await assert.rejects(f.prisma.attachment.delete({ where: { id: a.attachment.id } }))
  assert.equal(await f.prisma.financeNativeLegalRecord.count({ where: { ledgerId: f.ledgerId,
    operationId: receipt.receipt.id } }), 1)
})

dbTest('competing role records serialize once and exact failed key remains unaccepted', async t => {
  const f = await fixture(); t.after(f.close)
  const a = await f.command(), b = await f.command()
  const outcomes = await Promise.allSettled([f.record(a.input), f.record(b.input)])
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(outcomes.filter(r => r.status === 'rejected').length, 1)
  const operations = await f.prisma.financeNativeOperation.findMany({ where: { ledgerId: f.ledgerId,
    key: { in: [a.input.key, b.input.key] } } })
  assert.equal(operations.length, 1)
  const accepted = outcomes.find(r => r.status === 'fulfilled')
  assert.ok(accepted?.status === 'fulfilled')
  const command = accepted.value.receipt.key === a.input.key ? a.input : b.input
  assert.deepEqual(await f.record(command), { receipt: accepted.value.receipt, replayed: true })
})

dbTest('durable preparation owns one document/number; absent finalization custody cannot create issued principal', async t => {
  const f = await fixture(); t.after(f.close)
  const saved = await f.saveDraft()
  const writer = { action: 'invoice.prepare' as const, schema: FinanceNativeInvoicePrepareSchema,
    prepare: async (context: FinanceNativeTransaction,
      command: ReturnType<typeof FinanceNativeInvoicePrepareSchema.parse>) => {
      const effect = await f.writer.prepare(context, command)
      return { resultId: effect.resultId, apply: async () => {
        await effect.apply()
        await persistFinanceNativeLegalPreparation(context, effect.resultId)
      } }
    } }
  const prepare = (input: unknown) => executeFinanceNativeMutation(f.prisma, f.actor, input, writer)
  const accepted = await prepare(saved.command)
  const document = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: {
    ledgerId: f.ledgerId, id: accepted.receipt.resultId } })
  const retained = await f.prisma.financeNativeDocumentPreparation.findUniqueOrThrow({
    where: { documentId: document.id } })
  assert.deepEqual(retained.command, saved.command)
  assert.deepEqual(await prepare(saved.command), { receipt: accepted.receipt, replayed: true })
  await assert.rejects(prepare({ ...saved.command, key: randomUUID() }))
  const selection = { contractVersion: 1, key: randomUUID(), ledgerId: f.ledgerId, documentKind: 'invoice',
    preparedCommand: saved.command, preparation: { target: { kind: 'document', documentKind: 'invoice',
      documentId: document.id, version: 1, evidenceHash: document.evidenceHash },
    operationId: accepted.receipt.id, inputHash: accepted.receipt.inputHash },
    artifact: { id: randomUUID(), version: 1, sha256: 'a'.repeat(64) },
    availabilityRecordIds: [randomUUID()], responsibilityRecordIds: [], expectedLegalSequence: '1' }
  const absentCustody = f.dependencies as unknown as FinanceNativeLegalFinalizationDependencies
  await assert.rejects(finalizeFinanceNativeLegalDocument(f.prisma, f.actor, selection, absentCustody),
    { code: 'retention_unavailable' })
  assert.equal(await f.prisma.financeNativeDocument.count({ where: {
    ledgerId: f.ledgerId, sourceDraftId: saved.command.draftId } }), 1)
  assert.equal(await f.prisma.financeNativeLegalFinalization.count({ where: {
    ledgerId: f.ledgerId, documentId: document.id } }), 0)
  const series = await f.prisma.financeNativeSeries.findFirstOrThrow({ where: {
    ledgerId: f.ledgerId, id: f.series.seriesId } })
  assert.equal(series.nextNumber.toString(), '2')
})
