import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { LedgerResearchStatusDtoSchema, type DeepWaterResearchStage } from '@nessie/schemas'

import { applyDeepWaterScopeResult, applyDeepWaterStatusRead } from '../src/deepwater-brief-projection.js'
import { readDeepWaterBriefRun } from '../src/deepwater-brief-run-record.js'
import { recordDeepWaterSummaryFile, recordDeepWaterSummaryPage } from '../src/deepwater-summary-receipt.js'
import { insertBrief, seedBriefFixture, type BriefFixture } from './deepwater-brief-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const stages: DeepWaterResearchStage[] = [
  { id: 'setup', state: 'completed' }, { id: 'search', state: 'completed' }, { id: 'research', state: 'completed' },
  { id: 'summary', state: 'completed' }, { id: 'final_report', state: 'active' },
]
const withFixture = (name: string,
  body: (fixture: BriefFixture, runId: string, researchId: string) => Promise<void>) => {
  databaseTest(name, async (t) => {
    const fixture = await seedBriefFixture()
    t.after(() => fixture.cleanup())
    const { run } = await insertBrief(fixture)
    const researchId = `rs_${randomUUID().replaceAll('-', '')}`
    await fixture.prisma.$transaction((tx) => applyDeepWaterScopeResult(tx, {
      organizationId: fixture.ids.organization, runId: run.id,
      result: { id: researchId, status: 'running', brief: null, turn: null, title: null, errorCode: null },
    }))
    await body(fixture, run.id, researchId)
  })
}

const applyStatus = (fixture: BriefFixture, runId: string, researchId: string, at: string, value = stages) =>
  fixture.prisma.$transaction((tx) => applyDeepWaterStatusRead(tx, {
    organizationId: fixture.ids.organization, runId,
    status: LedgerResearchStatusDtoSchema.parse({ id: researchId, status: 'running',
      stages: value, stages_at: at, output_tier: 'full', summary_ready: true }),
  }))

withFixture('newer independent stage facts survive older reads and scope updates', async (fixture, runId, researchId) => {
  const fresh = '2026-10-08T00:00:02Z'
  await applyStatus(fixture, runId, researchId, fresh)
  await applyStatus(fixture, runId, researchId, '2026-10-08T00:00:01Z', stages.map((stage) => ({ ...stage, state: 'pending' })))
  await fixture.prisma.$transaction((tx) => applyDeepWaterScopeResult(tx, {
    organizationId: fixture.ids.organization, runId,
    result: { id: researchId, status: 'running', brief: null, turn: null, title: 'Title', errorCode: null },
  }))
  const saved = await readDeepWaterBriefRun(fixture.prisma, { organizationId: fixture.ids.organization, runId })
  assert.deepEqual(saved?.scopeState?.stages, stages)
  assert.equal(saved?.scopeState?.stagesAt, fresh)
  assert.equal(saved?.deliveredAt, null)
})

withFixture('summary file/page receipts converge and survive a later cancellation', async (fixture, runId, researchId) => {
  await applyStatus(fixture, runId, researchId, '2026-10-08T00:00:02Z')
  const fileIds = [randomUUID(), randomUUID()]
  const receipts = await Promise.all(fileIds.map((fileId) => fixture.prisma.$transaction((tx) =>
    recordDeepWaterSummaryFile(tx, {
      organizationId: fixture.ids.organization, runId, researchId, fileId, truncated: false,
    }))))
  assert.equal(receipts.filter((receipt) => receipt.stored).length, 1)
  assert.equal(receipts[0].fileId, receipts[1].fileId)
  const winner = receipts[0].fileId
  const pageId = randomUUID(), spaceId = randomUUID()
  const page = (fileId: string) => fixture.prisma.$transaction((tx) => recordDeepWaterSummaryPage(tx, {
    organizationId: fixture.ids.organization, runId, fileId, pageId, spaceId,
  }))
  assert.equal(await page(fileIds.find((id) => id !== winner) as string), false)
  assert.equal(await page(winner), true)
  assert.equal(await page(winner), false)
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { status: 'cancelled' } })
  const saved = await readDeepWaterBriefRun(fixture.prisma, { organizationId: fixture.ids.organization, runId })
  assert.deepEqual(saved?.scopeState?.summary, { fileId: winner, pageId, spaceId, truncated: false })
  assert.equal(saved?.reportFileId, null)
  assert.equal(saved?.deliveredAt, null)
})

withFixture('unknown research and unverified summary cannot acquire a receipt', async (fixture, runId, researchId) => {
  const record = (id: string) => fixture.prisma.$transaction((tx) => recordDeepWaterSummaryFile(tx, {
    organizationId: fixture.ids.organization, runId, researchId: id, fileId: randomUUID(), truncated: false,
  }))
  await assert.rejects(record(`${researchId}_foreign`), /bound research/)
  await assert.rejects(record(researchId), /verified completion/)
  assert.equal((await readDeepWaterBriefRun(fixture.prisma, {
    organizationId: fixture.ids.organization, runId,
  }))?.scopeState?.summary, null)
})

withFixture('cancelled scope consumes execution status without reopening or delivering the run', async (fixture, runId, researchId) => {
  const scope = await fixture.prisma.$transaction(tx => applyDeepWaterScopeResult(tx, {
    organizationId: fixture.ids.organization, runId,
    result: { id: researchId, status: 'cancelled', brief: null, turn: null, title: null, errorCode: null },
  }))
  assert.ok(scope.applied)
  assert.equal(scope.run.cancelledStatusPending, true)
  // A stale active answer is not conclusive and must leave the marker durable.
  const active = await applyStatus(fixture, runId, researchId, '2026-10-08T00:00:02Z')
  assert.ok(active.applied)
  assert.equal(active.run.status, 'cancelled')
  assert.equal(active.run.cancelledStatusPending, true)
  assert.equal(active.ledgerTerminal, null)
  const terminal = await fixture.prisma.$transaction(tx => applyDeepWaterStatusRead(tx, {
    organizationId: fixture.ids.organization, runId,
    status: LedgerResearchStatusDtoSchema.parse({ id: researchId, status: 'complete',
      stages, stages_at: '2026-10-08T00:00:03Z', output_tier: 'full', summary_ready: true }),
  }))
  assert.ok(terminal.applied)
  assert.equal(terminal.run.status, 'cancelled')
  assert.equal(terminal.run.cancelledStatusPending, false)
  assert.deepEqual(terminal.run.scopeState?.stages, stages)
  assert.equal(terminal.launched, false)
  assert.equal(terminal.ledgerTerminal, null)
  assert.equal(terminal.run.deliveredAt, null)
})
