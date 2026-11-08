import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { executeFinanceNativeMutation } from '../src/services/finance-native-core/index.js'
import { createFinanceNativeArtifactService, persistFinanceNativeArtifactSources } from '../src/services/finance-native-artifacts/index.js'
import { financeNativeArtifactRange, financeNativeArtifactFilename, readFrozenArtifactBytes,
  artifactSha256 } from '../src/services/finance-native-artifacts/bytes.js'

test('single bounded byte ranges and named downloads reject ambiguous or hostile syntax', () => {
  assert.deepEqual(financeNativeArtifactRange('bytes=2-4', 10), { start: 2, end: 4 })
  assert.deepEqual(financeNativeArtifactRange('bytes=-3', 10), { start: 7, end: 9 })
  assert.deepEqual(financeNativeArtifactRange('bytes=8-', 10), { start: 8, end: 9 })
  assert.deepEqual(financeNativeArtifactRange('bytes=0-999', 10), { start: 0, end: 9 })
  for (const value of ['bytes=20-', 'bytes=-0', 'bytes=2-1', 'bytes=0-1,4-5', 'bytes=1e2-', 'bytes=-', 'items=1-2', 'bytes=0-1\n'])
    assert.throws(() => financeNativeArtifactRange(value, 10), { code: 'range_not_satisfiable' })
  const named = financeNativeArtifactFilename('Číslo/1\r\nInjected: value', 'pdf')
  assert.doesNotMatch(named.disposition, /[\r\n]/)
  assert.ok(named.disposition.includes("filename*=UTF-8''"))
})
test('a changed stored object never releases even a valid requested prefix', async () => {
  const bytes = Buffer.from('original frozen bytes')
  const row = { artifactId: 'artifact', attachmentId: 'file', format: 'pdf' as const,
    sha256: artifactSha256(bytes), byteLength: bytes.length, pageCount: 1 }
  const files = { openStream: async () => ({ attachment: { sizeBytes: BigInt(bytes.length), mime: 'application/pdf' },
    stream: Readable.from([Buffer.from('changed frozen bytes!')]) }) } as unknown as FileService
  await assert.rejects(readFrozenArtifactBytes(files, 'org', row), { code: 'integrity_failed' })
})
const dbTest = financeNamespaceDbAvailable ? test : test.skip
async function fixture(withFile = false) {
  const f = await createFinanceNativeCoreFixture('GB')
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const draft = await f.saveDraft()
  const linked = withFile ? await f.linkedFile() : null
  if (linked) {
    const next = { ...draft.request, key: randomUUID(), expectedRevision: 1,
      content: { ...draft.request.content, evidence: [{ attachmentId: linked.attachment.id, purpose: 'supporting' as const }] } }
    await f.drafts.save(f.actor, next)
    const event = await f.prisma.financeDraftEvent.findFirstOrThrow({
      where: { draftId: draft.command.draftId, revision: 2 } })
    draft.command.expectedDraftRevision = 2
    draft.command.expectedDraftHash = event.contentHash
  }
  const issued = await executeFinanceNativeMutation(f.prisma, f.actor, draft.command, {
    ...f.writer, prepare: async (context, command) => {
      const effect = await f.writer.prepare(context, command)
      return { ...effect, apply: async () => {
        await effect.apply()
        await persistFinanceNativeArtifactSources(f.prisma, context, effect.resultId)
      } }
    } })
  const directory = await mkdtemp(join(tmpdir(), 'nessie-native-artifact-'))
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), maxUploadBytes: 16 * 1024 * 1024 })
  const service = createFinanceNativeArtifactService({ prisma: f.prisma, fileService: files, clients: f.service })
  const query = { ledgerId: f.ledgerId, documentId: issued.receipt.resultId,
    kind: 'invoice' as const, locale: 'en-GB' as const, format: 'html' as const }
  return { ...f, files, artifacts: service, query, issued, directory, linked }
}
dbTest('frozen HTML reopens exact bytes, named preview and ranges; download asserts no customer availability', async t => {
  const f = await fixture(); t.after(f.close); t.diagnostic('Retained file fixture: ' + f.directory)
  const saved = await f.artifacts.prepare(f.actor, f.query)
  const open = { ledgerId: f.ledgerId, documentId: f.query.documentId, artifactId: saved.artifactId,
    kind: 'invoice' as const, format: 'html' as const }
  const full = await f.artifacts.open(f.actor, open)
  const chunks: Buffer[] = []
  for await (const chunk of full.stream) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  assert.equal(artifactSha256(bytes), saved.sha256)
  assert.equal(full.customerAvailability, 'not_asserted')
  assert.equal(full.headers['Cache-Control'], 'private, no-store')
  const ranged = await f.artifacts.open(f.actor, { ...open, disposition: 'preview' }, { range: 'bytes=0-9' })
  const parts: Buffer[] = []
  for await (const part of ranged.stream) parts.push(part)
  assert.deepEqual(Buffer.concat(parts), bytes.subarray(0, 10))
  assert.equal(ranged.statusCode, 206)
  assert.match(ranged.headers['Content-Disposition']!, /^inline;/)
  assert.match(ranged.headers['Content-Security-Policy']!, /^sandbox;/)
  assert.deepEqual(await f.artifacts.prepare(f.actor, f.query), saved)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 1)
  for (const sql of ['UPDATE finance_native_artifact_outputs SET sha256=repeat(\'a\',64) WHERE artifact_id=$1::uuid',
    'DELETE FROM finance_native_artifacts WHERE id=$1::uuid'])
    await assert.rejects(f.prisma.$executeRawUnsafe(sql, saved.artifactId))
  const [counts] = await f.prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    'SELECT count(*) FROM finance_native_artifact_outputs WHERE artifact_id=$1::uuid', saved.artifactId)
  assert.equal(counts?.count, 1n)
})
dbTest('failed storage and lost accepted response recover the same artifact without another invoice', async t => {
  const f = await fixture(); t.after(f.close); t.diagnostic('Retained file fixture: ' + f.directory)
  let failure = true
  const wrapped: FileService = { ...f.files, store: async input => {
    if (failure) { failure = false; throw Error('synthetic storage failure') }
    return f.files.store(input)
  } }
  const recovering = createFinanceNativeArtifactService({ prisma: f.prisma, fileService: wrapped, clients: f.service })
  await assert.rejects(recovering.prepare(f.actor, f.query), { code: 'storage_unavailable' })
  const saved = await recovering.prepare(f.actor, f.query)
  const events = await f.prisma.$queryRawUnsafe<Array<{ outcome: string }>>(
    'SELECT outcome FROM finance_native_artifact_render_events WHERE artifact_id=$1::uuid', saved.artifactId)
  assert.ok(events.some(event => event.outcome === 'failed'))
  assert.ok(events.some(event => event.outcome === 'stored'))
  const lost: FileService = { ...f.files, store: async input => {
    await f.files.store(input); throw Error('synthetic lost response')
  } }
  const pdfQuery = { ...f.query, format: 'pdf' as const }
  const responseLoss = createFinanceNativeArtifactService({ prisma: f.prisma, fileService: lost, clients: f.service })
  const accepted = await responseLoss.prepare(f.actor, pdfQuery)
  assert.equal(accepted.artifactId, saved.artifactId)
  assert.deepEqual(await f.artifacts.prepare(f.actor, pdfQuery), accepted)
  assert.deepEqual((await f.prisma.financeNativeOperation.findFirstOrThrow({
    where: { id: f.issued.receipt.id } })).resultId, f.issued.receipt.resultId)
})
dbTest('foreign team, missing view and permission revoked after open release no bytes', async t => {
  const f = await fixture(); t.after(f.close)
  const saved = await f.artifacts.prepare(f.actor, f.query)
  const read = { ledgerId: f.ledgerId, documentId: f.query.documentId, artifactId: saved.artifactId,
    kind: 'invoice' as const, format: 'html' as const }
  await assert.rejects(f.artifacts.open({ ...f.actor, actionContext: { ...f.actor.actionContext,
    toolId: 'finance_native_artifact_read' } }, read), { reason: 'disclosure_unrepresentable' })
  const opened = await f.artifacts.open(f.actor, read)
  await f.prisma.policyRule.updateMany({ where: { organizationId: f.org.id, scopeId: f.team.id,
    resourceType: 'finance_invoice', action: 'view' }, data: { effect: 'deny' } })
  await assert.rejects(async () => { for await (const chunk of opened.stream) assert.fail('revoked byte released: ' + chunk.length) })
  await assert.rejects(f.artifacts.open(f.actor, read))
  const foreign = { ...f.actor, tenant: { ...f.actor.tenant, teamId: '99999999-0000-4000-8000-000000000001' } }
  await assert.rejects(f.artifacts.open(foreign, read))
})

dbTest('original file ACL withdrawal closes retained preview and retry without replacing the source', async t => {
  const f = await fixture(true); t.after(f.close)
  const saved = await f.artifacts.prepare(f.actor, f.query)
  const input = { ledgerId: f.ledgerId, documentId: f.query.documentId, artifactId: saved.artifactId,
    kind: 'invoice' as const, format: 'html' as const }
  assert.ok(f.linked)
  await f.prisma.channel.update({ where: { id: f.linked.channel.id }, data: { deletedAt: new Date() } })
  await assert.rejects(f.artifacts.open(f.actor, input))
  await assert.rejects(f.artifacts.prepare(f.actor, f.query))
  const [row] = await f.prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    'SELECT count(*) FROM finance_native_artifact_outputs WHERE artifact_id=$1::uuid', saved.artifactId)
  assert.equal(row?.count, 1n, 'accepted bytes survive denied delivery')
})
dbTest('overlapping storage admits one exact format and both calls recover its receipt', async t => {
  const f = await fixture(); t.after(f.close)
  let arrivals = 0
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const files: FileService = { ...f.files, store: async input => {
    arrivals++
    if (arrivals === 2) release()
    await gate
    return f.files.store(input)
  } }
  const racing = createFinanceNativeArtifactService({ prisma: f.prisma, fileService: files, clients: f.service })
  const [one, two] = await Promise.all([racing.prepare(f.actor, f.query), racing.prepare(f.actor, f.query)])
  assert.equal(arrivals, 2, 'both calls reached storage before either could commit its output')
  assert.deepEqual(one, two)
  const [row] = await f.prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    'SELECT count(*) FROM finance_native_artifact_outputs WHERE artifact_id=$1::uuid', one.artifactId)
  assert.equal(row?.count, 1n)
})
