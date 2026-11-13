import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { clearDeepWaterDeliveryBlock, toDeepWaterResearchRunView } from '@nessie/runtime'
import { DeepWaterNoticeMessageMetadataSchema, LedgerResearchStatusDtoSchema } from '@nessie/schemas'

import { Readable } from 'node:stream'

import { saveDeepWaterSummary } from '../../src/control/deepwater-summary.js'
import { watchDeepWaterRun } from '../../src/control/deepwater-watch.js'
import { launchedBrief, researchId, seedWatchFixture, type WatchFixture } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'

const stages = [
  { id: 'setup', state: 'completed' }, { id: 'search', state: 'completed' }, { id: 'research', state: 'completed' },
  { id: 'summary', state: 'completed' }, { id: 'final_report', state: 'active' },
]
const report = {
  report_markdown: '# Verified summary\n\nA **useful** [result](https://example.com).\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```report-visual\n{"type":"unknown"}\n```\n\n<script>alert(1)</script>', references: [], depth: 'light',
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
  assert.match(version.body, /<table>/u)
  assert.match(version.body, /<strong>useful<\/strong>/u)
  assert.match(version.body, /href="https:\/\/example.com"/u)
  assert.match(version.body, /language-report-visual/u)
  assert.doesNotMatch(version.body, /<script>/u)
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
    ...stages.slice(0, 4), { id: 'final_report', state: 'failed' },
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
  await fixture.prisma.$transaction((tx) => clearDeepWaterDeliveryBlock(tx, {
    organizationId: fixture.ids.organization, runId,
  }))
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId },
    data: { sourceScopes: [{ scopeType: 'user', scopeId: randomUUID() }] } })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal((await fixture.read(runId)).scopeState?.summary, null)
  assert.equal(await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } }), 0)
})

withFixture('summary-only terminal delivery imports one document and records it as its saved summary', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'complete', stages: [
    ...stages.slice(0, 4), { id: 'final_report', state: 'skipped' },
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

withFixture('a delayed verified summary is retried before final failure is delivered', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'failed', error_code: 'final_failed', stages: [
    ...stages.slice(0, 4), { id: 'final_report', state: 'failed' },
  ], stages_at: '2026-10-08T00:00:03Z', output_tier: 'full', summary_ready: true })
  fixture.ledger.answer('research_report', { error: 'not_ready', status_code: 409 }, false)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const held = await fixture.read(runId)
  assert.equal(held.status, 'running')
  assert.equal(held.deliveredAt, null)
  assert.equal(held.scopeState?.summary, null)
  fixture.ledger.answer('research_report', report)
  await watchDeepWaterRun(fixture.deps, held)
  const ended = await fixture.read(runId)
  assert.ok(ended.scopeState?.summary?.pageId)
  assert.equal(ended.status, 'failed')
})

withFixture('an older terminal status cannot bypass the stored verified-summary proof', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_report', { error: 'not_ready', status_code: 409 }, false)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const waiting = await fixture.read(runId)
  assert.equal(waiting.scopeState?.summary, null)
  assert.equal(waiting.scopeState?.stages?.find((stage) => stage.id === 'summary')?.state, 'completed')

  fixture.ledger.answer('research_status', {
    id: rs, status: 'failed', error_code: 'final_failed', output_tier: 'full', summary_ready: false,
    stages: stages.map((stage) => stage.id === 'summary' ? { ...stage, state: 'active' } : stage),
    stages_at: '2026-10-08T00:00:01Z',
  })
  fixture.ledger.answer('research_report', (args) => {
    assert.equal(args.kind, 'summary')
    return report
  })
  await watchDeepWaterRun(fixture.deps, waiting)
  const delivered = await fixture.read(runId)
  assert.equal(delivered.status, 'failed')
  assert.ok(delivered.scopeState?.summary?.pageId, 'terminal delivery keeps the already-verified summary')
  assert.ok(delivered.deliveredAt)
})

withFixture('a locally cancelled run remains claimable solely to save its verified summary', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'cancelled', stages: [
    ...stages.slice(0, 4), { id: 'final_report', state: 'stopped' },
  ], stages_at: '2026-10-08T00:00:03Z', output_tier: 'full', summary_ready: true })
  fixture.ledger.answer('research_report', { error: 'not_ready', status_code: 409 }, false)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const held = await fixture.read(runId)
  assert.equal(held.status, 'cancelled')
  assert.equal(held.deliveredAt, null)
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { reconcileAfter: new Date(0) } })
  const { claimDueDeepWaterWatchRuns } = await import('@nessie/runtime')
  const claims = await fixture.prisma.$transaction((tx) => claimDueDeepWaterWatchRuns(tx, { limit: 20 }))
  assert.ok(claims.some((claim) => claim.runId === runId))
  fixture.ledger.answer('research_report', report)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const saved = await fixture.read(runId)
  assert.equal(saved.status, 'cancelled')
  assert.ok(saved.scopeState?.summary?.pageId)
  assert.equal(saved.deliveredAt, null)
  await watchDeepWaterRun(fixture.deps, saved)
  assert.equal(fixture.ledger.calls.filter((call) => call.toolName === 'research_status').length, 1)
})

withFixture('a definitive malformed summary suppresses only capture while final delivery remains reachable', async (fixture, runId) => {
  fixture.ledger.answer('research_report', { report_markdown: null })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const held = await fixture.read(runId)
  assert.equal(held.status, 'running')
  assert.equal(held.deliveredAt, null)
  assert.equal(held.deliveryBlockedReason, null)
  const row = await fixture.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: runId } })
  assert.equal((row.result as { summaryCaptureFailure: string }).summaryCaptureFailure, 'report_malformed')
  const before = fixture.ledger.calls.filter((call) => call.args.kind === 'summary').length
  const rs = held.externalRunId
  fixture.ledger.answer('research_status', { id: rs, status: 'complete', stages: stages.map((stage) => ({
    ...stage, state: 'completed',
  })), stages_at: '2026-10-08T00:00:04Z', output_tier: 'full', summary_ready: true })
  fixture.ledger.answer('research_report', { ...report, report_kind: 'full' })
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const final = await fixture.read(runId)
  assert.equal(final.status, 'completed')
  assert.ok(final.knowledgePageId)
  assert.ok(final.deliveredAt)
  assert.equal(fixture.ledger.calls.filter((call) => call.args.kind === 'summary').length, before)
})

withFixture('summary catch-up then final completion delivers each artifact exactly once', async (fixture, runId, rs) => {
  fixture.ledger.answer('research_status', { id: rs, status: 'complete', stages: stages.map((stage) => ({
    ...stage, state: 'completed',
  })), stages_at: '2026-10-08T00:00:04Z', output_tier: 'full', summary_ready: true })
  fixture.ledger.answer('research_report', { error: 'not_ready', status_code: 409 }, false)
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  assert.equal((await fixture.read(runId)).status, 'running')
  fixture.ledger.answer('research_report', (args) => ({ ...report, report_kind: args.kind === 'summary' ? 'summary' : 'full' }))
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const delivered = await fixture.read(runId)
  assert.equal(delivered.status, 'completed')
  assert.ok(delivered.deliveredAt)
  assert.ok(delivered.knowledgePageId)
  assert.ok(delivered.scopeState?.summary?.pageId)
  const pageCount = await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } })
  assert.equal(pageCount, 2)
  const callCount = fixture.ledger.calls.length
  await watchDeepWaterRun(fixture.deps, delivered)
  assert.equal(fixture.ledger.calls.length, callCount)
  const savedCount = await fixture.prisma.knowledgePage.count({ where: { organizationId: fixture.ids.organization } })
  assert.equal(savedCount, pageCount)
})

withFixture('summary page uses the exact winning stored bytes when a later read differs', async (fixture, runId) => {
  const { applyDeepWaterStatusRead, recordDeepWaterSummaryFile } = await import('@nessie/runtime')
  const run = await fixture.read(runId)
  await fixture.prisma.$transaction((tx) => applyDeepWaterStatusRead(tx, {
    organizationId: fixture.ids.organization, runId, status: LedgerResearchStatusDtoSchema.parse({
      id: run.externalRunId!, status: 'running', stages,
      stages_at: '2026-10-08T00:00:02Z', output_tier: 'full', summary_ready: true,
    }),
  }))
  const { attachment } = await fixture.deps.fileService.store({
    organizationId: run.organizationId, uploaderId: null, filename: 'winning.md', mime: 'text/markdown',
    body: Readable.from('# Winning summary\n\nExact saved bytes.'),
    scope: { projectId: fixture.ids.project, teamId: fixture.ids.team },
  })
  await fixture.prisma.$transaction((tx) => recordDeepWaterSummaryFile(tx, {
    organizationId: run.organizationId, runId, researchId: run.externalRunId!, fileId: attachment.id, truncated: false,
  }))
  fixture.ledger.answer('research_report', { ...report, report_markdown: '# Different later read' })
  assert.equal(await saveDeepWaterSummary(fixture.deps, await fixture.read(runId)), 'ready')
  const saved = await fixture.read(runId)
  assert.equal(saved.scopeState?.summary?.fileId, attachment.id)
  const version = await fixture.prisma.knowledgePageVersion.findFirstOrThrow({
    where: { pageId: saved.scopeState?.summary?.pageId! },
  })
  assert.match(version.body, /Winning summary/u)
  assert.doesNotMatch(version.body, /Different later read/u)
})

withFixture('acknowledged cancellation fences a stale final delivery while retaining the saved summary', async (fixture, runId, rs) => {
  await watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  const summary = (await fixture.read(runId)).scopeState?.summary
  fixture.ledger.answer('research_status', { id: rs, status: 'complete', stages: stages.map((stage) => ({
    ...stage, state: 'completed',
  })), stages_at: '2026-10-08T00:00:04Z', output_tier: 'full', summary_ready: true })
  fixture.ledger.answer('research_report', { ...report, report_kind: 'full' })
  let entered!: () => void, release!: () => void
  const waiting = new Promise<void>((resolve) => { entered = resolve })
  const barrier = new Promise<void>((resolve) => { release = resolve })
  const original = fixture.deps.fileService.openStream
  fixture.deps.fileService.openStream = async (...args) => {
    entered()
    await barrier
    return original(...args)
  }
  const delivery = watchDeepWaterRun(fixture.deps, await fixture.read(runId))
  try {
    await waiting
    const { applyDeepWaterStatusRead } = await import('@nessie/runtime')
    await fixture.prisma.$transaction((tx) => applyDeepWaterStatusRead(tx, {
      organizationId: fixture.ids.organization, runId,
      status: LedgerResearchStatusDtoSchema.parse({ id: rs, status: 'cancelled', stages: [
        ...stages.slice(0, 4), { id: 'final_report', state: 'stopped' },
      ], stages_at: '2026-10-08T00:00:05Z', output_tier: 'full', summary_ready: true }),
    }))
  } finally {
    release()
    await delivery
    fixture.deps.fileService.openStream = original
  }
  const ended = await fixture.read(runId)
  assert.equal(ended.status, 'cancelled')
  assert.equal(ended.deliveredAt, null)
  assert.equal(ended.resultMessageId, null)
  assert.equal(ended.wakeMessageId, null)
  assert.deepEqual(ended.scopeState?.summary, summary)
})
