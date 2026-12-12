import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createEmptyWorkbook, createNativeKnowledgeProvider, exportXlsxBytes } from '@nessie/knowledge'
import { attributionFromActorContext, createFileService, getStorage } from '@nessie/runtime'
import { runKbWorkbookReadTool } from '../../src/run/pa-tools/knowledge-workbook.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { MAX_TOOL_RESULT_CHARS, wrapTool } from '../../src/run/tool-util.js'
import { seedSpreadsheetRun, answerOf } from './spreadsheet-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('original workbook reads require explicit columns and pin exact team-authorized version disclosure', async t => {
  const f = await seedSpreadsheetRun('workbook-read')
  t.after(f.cleanup)
  const directory = await mkdtemp(join(tmpdir(), 'nessie-workbook-tool-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), maxUploadBytes: 1_000_000 })
  const workbook = createEmptyWorkbook()
  for (const [index, value] of ['sharpgrid_id', 'name', 'ocl_link'].entries()) {
    workbook.model.setUserInput(0, 1, index + 1, value)
  }
  for (const [index, value] of ['source-00123', 'Original business', 'private-cell-must-not-reach-default-result'].entries()) {
    workbook.model.setUserInput(0, 2, index + 1, value)
  }
  const store = () => files.store({ organizationId: f.organizationId, uploaderId: f.userId,
    filename: 'source.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    body: Readable.from(exportXlsxBytes(workbook)), attribution: attributionFromActorContext(f.context.actorContext),
    scope: { projectId: f.projectId, teamId: f.teamId, spaceId: f.spaceId } })
  const stored = await store()
  const provider = createNativeKnowledgeProvider(f.prisma)
  const page = await provider.createPage({ organizationId: f.organizationId, projectId: f.projectId,
    spaceId: f.spaceId, title: 'source.xlsx', kind: 'file', attachmentId: stored.attachment.id,
    authorId: f.agentId, authorType: 'agent', createdBy: f.agentId })
  const context = { ...f.context, consumedSources: createConsumedSourceSink() }
  let reads = 0
  const dependencies = { files: { openStream: async (...args: Parameters<typeof files.openStream>) => {
    reads++
    return files.openStream(...args)
  } } }
  const input = { pageId: page.id, worksheet: 'Sheet1' }
  await assert.rejects(runKbWorkbookReadTool({ ...context, consumedSources: undefined }, input, dependencies),
    /provenance sink/)
  assert.equal(reads, 0, 'a missing provenance sink refuses the read before opening original bytes')
  const discovery = await runKbWorkbookReadTool(context, input, dependencies)
  const first = answerOf<{ versionId: string; rows: unknown[]; columns: { index: number; name: string }[] }>(discovery)
  assert.equal(first.versionId, page.latestVersion!.id)
  assert.deepEqual(first.rows, [])
  assert.equal(first.columns[0]?.name, 'sharpgrid_id')
  assert.doesNotMatch(discovery.outputPreview, /private-cell-must-not-reach-default-result/)
  const selected = await runKbWorkbookReadTool(context, { ...input, versionId: first.versionId,
    firstRow: 2, limit: 1, columns: ['sharpgrid_id', 2] }, dependencies)
  assert.deepEqual(answerOf<{ rows: unknown[] }>(selected).rows,
    [{ number: 2, cells: ['source-00123', 'Original business'] }])
  assert.doesNotMatch(selected.outputPreview, /private-cell-must-not-reach-default-result/)
  assert.ok(context.consumedSources.list().some(scope => scope.scopeType === 'project' && scope.scopeId === f.projectId))
  assert.ok(context.consumedSources.admittedVersions?.().some(version => version.id === first.versionId))
  workbook.model.setUserInput(0, 2, 1, 'x'.repeat(18_000))
  workbook.model.setUserInput(0, 2, 2, 'y'.repeat(18_000))
  const newerBytes = await store()
  await f.prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 2,
    attachmentId: newerBytes.attachment.id, authorId: f.agentId, authorType: 'agent' } })
  const pinned = await runKbWorkbookReadTool(context, { ...input, versionId: first.versionId,
    firstRow: 2, limit: 1, columns: ['name'] }, dependencies)
  assert.deepEqual(answerOf<{ rows: unknown[] }>(pinned).rows, [{ number: 2, cells: ['Original business'] }])
  const oversized = await wrapTool('bounded selected range', () => runKbWorkbookReadTool(context,
    { ...input, firstRow: 2, limit: 1, columns: [1, 2] }, dependencies))
  assert.match(answerOf<{ error: string }>(oversized).error, /fewer rows or columns/)
  assert.ok(oversized.output.length < MAX_TOOL_RESULT_CHARS)
  assert.doesNotMatch(oversized.output, /truncated|x{20}|y{20}/)
  const before = reads
  const denied = await f.prisma.knowledgePageVersionBasisScope.create({ data: {
    organizationId: f.organizationId, versionId: first.versionId, scopeType: 'user', scopeId: randomUUID(),
  } })
  const privateVersion = await runKbWorkbookReadTool(context, { ...input, versionId: first.versionId }, dependencies)
  assert.match(privateVersion.outputPreview, /access/)
  assert.equal(reads, before, 'private version refusal happens before any bytes open')
  await f.prisma.knowledgePageVersionBasisScope.delete({ where: { id: denied.id } })
  const wrongTeam = { ...context, actorContext: { ...context.actorContext,
    tenant: { ...context.actorContext.tenant, teamId: randomUUID() as typeof context.actorContext.tenant.teamId } } }
  const otherTeam = await runKbWorkbookReadTool(wrongTeam, input, dependencies)
  assert.match(otherTeam.outputPreview, /access/)
  assert.equal(reads, before, 'wrong selected team refusal happens before any bytes open')
  await assert.rejects(runKbWorkbookReadTool(context, { ...input, limit: 26 }, dependencies))
  assert.equal(reads, before)
})
