import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createFinanceNativeIssueFixture } from './finance-native-issue.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { prepareNumberedFinanceInvoice } from '../src/services/finance-native-issue/index.js'
import { isRelinkableAttachment, canAccessAttachment } from '@nessie/dashboard'
import { finalizeFixtureInvoice, ticketStatement } from './finance-native-custody.fixture.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('prepared invoice records original bytes, finalizes once, and denies access after ticket withdrawal', async t => {
  const f = await createFinanceNativeIssueFixture()
  t.after(f.close)
  const { files, lifecycle } = f
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const saved = await f.saveDraft()
  const prepared = await prepareNumberedFinanceInvoice(f.prisma, f.actor, saved.command, { crm: f.serviceDeps, files })
  const documentId = prepared.receipt.resultId, query = { ledgerId: f.ledgerId, documentId, kind: 'invoice' as const }
  const raised = await finalizeFixtureInvoice({ lifecycle, files, prisma: f.prisma, actor: f.actor,
    ledgerId: f.ledgerId, documentId, beforeFinalize: async command => {
      await assert.rejects(lifecycle.finalize(f.actor, { ...command, key:randomUUID(),
        availabilityRecordIds:[randomUUID()] }), {code:'not_finalizable'})
      assert.equal(await f.prisma.financeNativeLegalFinalization.count({where:{documentId}}),0)
    } })
  assert.equal((await lifecycle.readPreparation(f.actor, query)).state.lifecycle, 'issued')
  assert.deepEqual(await lifecycle.finalize(f.actor, raised.command), { receipt: raised.receipt, replayed: true })
  const attempt = raised.availability.input
  if (attempt.statement.kind !== 'availability') assert.fail('availability required')
  for (const artifact of [{ ...attempt.statement.artifact, id: randomUUID() }, { ...attempt.statement.artifact, sha256: 'f'.repeat(64) }]) {
    const statement = { ...attempt.statement, artifact, attemptId: randomUUID() }
    const evidence = await ticketStatement(f.prisma, files, f.actor, raised.ticketId, statement)
    await assert.rejects(lifecycle.record(f.actor, { ...attempt, key: randomUUID(), statement, evidence }), { code: 'artifact_unavailable' })
  }
  const output = await f.prisma.financeNativeArtifactOutput.findFirstOrThrow({
    where: { artifactId: raised.artifact.artifactId },
    include: { attachment: true }
  })
  assert.equal(await isRelinkableAttachment(f.prisma, output.attachment), false)
  assert.equal(await canAccessAttachment(f.prisma, output.attachment, {
    organizationId: f.org.id, teamId: f.team.id,
    userId: f.actor.actor.actorId
  }), false)
  const retained = await f.prisma.$queryRaw<Array<{ sha: string; matches: boolean }>>`SELECT r.sha256 AS sha,
    encode(sha256(r.bytes),'hex')=r.sha256 AS matches FROM finance_retained_files r WHERE
    r.holder_id=${raised.artifact.artifactId}::uuid OR r.attachment_id=${attempt.evidence.attachmentId}::uuid`
  assert.deepEqual(retained.map(r => r.sha).sort(), [attempt.evidence.sha256, raised.artifact.sha256].sort())
  assert.ok(retained.every(r => r.matches))
  await assert.rejects(f.prisma.$executeRaw`DELETE FROM finance_retained_files WHERE attachment_id=${attempt.evidence.attachmentId}::uuid`)
  await f.prisma.attachment.update({ where: { id: attempt.evidence.attachmentId }, data: { removedAt: new Date() } })
  await assert.rejects(lifecycle.readPreparation(f.actor, query))
  await assert.rejects(lifecycle.artifacts.open(f.actor, { ...query, artifactId: raised.artifact.artifactId, format: 'html' }))
})
