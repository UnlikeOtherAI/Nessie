import assert from 'node:assert/strict'
import { applyDeepWaterScopeResult, claimDueDeepWaterWatchRuns } from '@nessie/runtime'
import { LedgerScopeResultSchema } from '@nessie/schemas'
import { watchDeepWaterRun } from '../../src/control/deepwater-watch.js'
import { researchId, seedWatchFixture, wireScope } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'

const stages = [
  { id: 'setup', state: 'completed' }, { id: 'search', state: 'completed' },
  { id: 'research', state: 'completed' }, { id: 'summary', state: 'completed' },
  { id: 'final_report', state: 'stopped' },
]
for (const origin of ['person', 'agent'] as const) {
  for (const crash of [false, true]) {
    runDatabaseTest(`${origin} lost launch then cancelled scope recovers summary after ${crash ? 'restart' : 'status outage'}`, async t => {
      const f = await seedWatchFixture()
      t.after(() => f.cleanup())
      const run = await f.insert(origin), id = researchId()
      await f.attach(run.id, LedgerScopeResultSchema.parse(wireScope({ id, revision: 1 })))
      const cancelled = wireScope({ id, revision: 2, status: 'cancelled', briefState: 'cancelled' })
      f.ledger.answer('research_scope_get', cancelled)
      f.ledger.answer('research_status', { error: 'upstream_unavailable', status_code: 503 }, false)
      if (crash) {
        // Commit the scope projection, then lose the process before follow-up.
        await f.prisma.$transaction(tx => applyDeepWaterScopeResult(tx, {
          organizationId: run.organizationId, runId: run.id, result: LedgerScopeResultSchema.parse(cancelled),
        }))
      } else await watchDeepWaterRun(f.deps, await f.read(run.id))
      const held = await f.read(run.id)
      assert.equal(held.status, 'cancelled')
      assert.equal(held.launchedAt, null, 'lost launch proof is not invented')
      assert.equal(held.cancelledStatusPending, true)
      assert.equal(held.scopeState?.stages, null)
      const claim = async () => {
        await f.prisma.productIntegrationRun.update({ where: { id: run.id },
          data: { reconcileAfter: new Date(Date.now() - 1_000) } })
        return f.prisma.$transaction(tx => claimDueDeepWaterWatchRuns(tx, { limit: 100 }))
      }
      assert.ok((await claim()).some(c => c.runId === run.id))
      f.ledger.answer('research_status', { id, status: 'cancelled', stages,
        stages_at: '2026-11-12T00:00:00Z', output_tier: 'full', summary_ready: true })
      f.ledger.answer('research_report', args => {
        assert.equal(args.kind, 'summary')
        return { report_markdown: '# Saved summary', report_kind: 'summary', title: 'Summary',
          references: [], depth: 'light', started_at: '2026-11-11T22:00:00Z',
          completed_at: '2026-11-11T23:00:00Z', truncated: false }
      })
      await watchDeepWaterRun(f.deps, await f.read(run.id))
      const saved = await f.read(run.id)
      assert.equal(saved.cancelledStatusPending, false)
      assert.equal(saved.status, 'cancelled')
      assert.ok(saved.scopeState?.summary?.pageId)
      assert.equal(saved.knowledgePageId, null)
      assert.equal(saved.deliveredAt, null)
      assert.equal(saved.resultMessageId, null)
      assert.equal(saved.wakeMessageId, null)
      assert.equal(saved.agentWakeCount, 0)
      const calls = f.ledger.calls.length
      await watchDeepWaterRun(f.deps, await f.read(run.id))
      assert.equal(f.ledger.calls.length, calls)
      assert.equal(f.ledger.calls.filter(c => c.toolName === 'research_report').length, 1)
      assert.equal(f.ledger.calls.some(c => c.toolName === 'research_scope_launch'), false)
      assert.equal(await f.prisma.knowledgePage.count({ where: { organizationId: run.organizationId } }), 1)
      assert.equal((await claim()).some(c => c.runId === run.id), false)
    })
  }
}

runDatabaseTest('cancelled scope stops reconciliation after a conclusive status without a summary', async t => {
  const f = await seedWatchFixture()
  t.after(() => f.cleanup())
  const run = await f.insert('person'), id = researchId()
  await f.attach(run.id, LedgerScopeResultSchema.parse(wireScope({ id, revision: 1 })))
  f.ledger.answer('research_scope_get', wireScope({ id, status: 'cancelled', revision: 2, briefState: 'cancelled' }))
  f.ledger.answer('research_status', { id, status: 'cancelled', output_tier: 'full', summary_ready: false })
  await watchDeepWaterRun(f.deps, await f.read(run.id))
  assert.equal((await f.read(run.id)).cancelledStatusPending, false)
  await f.prisma.productIntegrationRun.update({ where: { id: run.id }, data: { reconcileAfter: new Date(0) } })
  const claims = await f.prisma.$transaction(tx => claimDueDeepWaterWatchRuns(tx, { limit: 100 }))
  assert.equal(claims.some(c => c.runId === run.id), false)
  assert.equal(f.ledger.calls.filter(c => c.toolName === 'research_status').length, 1)
  assert.equal(f.ledger.calls.some(c => c.toolName === 'research_report'), false)
})
