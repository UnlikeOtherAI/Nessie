import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { toDeepWaterResearchRunView } from '@nessie/runtime'
import { DeepWaterNoticeMessageMetadataSchema } from '@nessie/schemas'

import { watchDeepWaterRun } from '../../src/control/deepwater-watch.js'
import { launchedBrief, researchId, seedWatchFixture, type WatchFixture } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'

const stages = [
  { id: 'setup', state: 'completed' }, { id: 'search', state: 'completed' }, { id: 'research', state: 'completed' },
  { id: 'summary', state: 'completed' }, { id: 'final_report', state: 'active' },
]
const report = {
  report_markdown: '# Verified summary\n\nA useful result.', references: [], depth: 'light',
  started_at: '2026-10-07T22:43:26Z', completed_at: '2026-10-07T22:51:39Z',
  truncated: false, title: 'Verified summary', report_kind: 'summary',
}
const withFixture = (name: string, body: (fixture: WatchFixture, runId: string, rs: string) => Promise<void>) => {
  runDatabaseTest(name, async (t) => {
    const fixture = await seedWatchFixture()
    t.after(() => fixture.cleanup())
    const run = await fixture.insert('person'), rs = researchId()
    await fixture.attach(run.id, { id: rs, status: 'running', errorCode: null, title: 'Summary', brief: launchedBrief(),
      turn: { id: randomUUID(), seq: 1, status: 'complete', authorKind: 'person', errorCode: null, retryable: false } })
    fixture.ledger.answer('research_status', { id: rs, status: 'running', stages,
      stages_at: '2026-10-08T00:00:02Z', output_tier: 'full', summary_ready: true })
    fixture.ledger.answer('research_report', (args) => {
      assert.equal(args.kind, 'summary')
      return report
    })
    await body(fixture, run.id, rs)
  })
}

withFixture('watch saves one verified summary while final compilation remains active, without a completion notice', async (fixture, runId) => {
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const saved = await fixture.read(runId)
  assert.equal(saved.status, 'running')
  assert.equal(saved.deliveredAt, null)
  assert.equal(saved.knowledgePageId, null)
  assert.ok(saved.scopeState?.summary?.pageId)
  const page = await fixture.prisma.knowledgePage.findUniqueOrThrow({ where: { id: saved.scopeState.summary.pageId } })
  assert.equal(page.teamId, fixture.ids.team)
  const version = await fixture.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: page.id } })
  assert.match(version.body, /<h1>Verified summary<\/h1>/u)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal(fixture.ledger.calls.filter((call) => call.args.kind === 'summary').length, 1)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 1)
  const notices = await fixture.prisma.message.findMany({ where: { threadId: fixture.ids.thread } })
  assert.equal(notices.filter((row) => DeepWaterNoticeMessageMetadataSchema.safeParse(row.metadata).success).length, 0)
})

withFixture('saved summary remains visible after the final run fails', async (fixture, runId, rs) => {
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const original = (await fixture.read(runId)).scopeState?.summary
  fixture.ledger.answer('research_status', { id: rs, status: 'failed', error_code: 'final_failed', stages: [
    ...stages.slice(0, 3), { id: 'final_report', state: 'failed' },
  ], stages_at: '2026-10-08T00:00:03Z', output_tier: 'full', summary_ready: true })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const ended = await fixture.read(runId)
  assert.equal(ended.status, 'failed')
  assert.deepEqual(ended.scopeState?.summary, original)
  assert.deepEqual(toDeepWaterResearchRunView(ended, {
    viewer: { userId: fixture.ids.requester, canChangeTeam: false }, reportSpaceId: null, now: new Date(),
  }).summary, { pageId: original?.pageId, spaceId: original?.spaceId })
})

withFixture('unverified summary facts never fetch summary bytes or create a document', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'running', output_tier: 'full', summary_ready: true,
    stages: stages.map((stage) => stage.id === 'summary' ? { ...stage, state: 'active' } : stage),
    stages_at: '2026-10-08T00:00:02Z' })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal(fixture.ledger.calls.filter((call) => call.toolName === 'research_report').length, 0)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 0)
})

withFixture('revoked requester and foreign private source cannot import a summary', async (fixture, runId) => {
  await fixture.prisma.organizationMember.deleteMany({ where: {
    organizationId: fixture.ids.organization, userId: fixture.ids.requester,
  } })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal((await fixture.read(runId)).scopeState?.summary, null)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 0)
  await fixture.prisma.organizationMember.create({ data: {
    organizationId: fixture.ids.organization, userId: fixture.ids.requester, role: 'member',
  } })
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId },
    data: { sourceScopes: [{ scopeType: 'user', scopeId: randomUUID() }] } })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal((await fixture.read(runId)).scopeState?.summary, null)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 0)
})

withFixture('summary-only terminal delivery imports one document and records it as its saved summary', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'complete', stages: [
    ...stages.slice(0, 3), { id: 'final_report', state: 'skipped' },
  ], stages_at: '2026-10-08T00:00:02Z', output_tier: 'summary', summary_ready: true })
  fixture.ledger.answer('research_report', (args) => { assert.equal(args.kind, undefined); return report })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const saved = await fixture.read(runId)
  assert.equal(saved.status, 'completed')
  assert.equal(saved.scopeState?.summary?.pageId, saved.knowledgePageId)
  assert.equal(saved.scopeState?.summary?.fileId, saved.reportFileId)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 1)
  assert.equal(fixture.ledger.calls.filter((call) => call.args.kind === 'summary').length, 0)
})
