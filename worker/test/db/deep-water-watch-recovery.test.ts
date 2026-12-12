import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { McpTransportError } from '@nessie/mcp-client'

import { watchDeepWaterRun } from '../../src/control/deepwater-watch.js'
import { researchId, seedWatchFixture, wireScope } from './deep-water-watch-fixture.js'
import { runDatabaseTest } from './support.js'

for (const origin of ['person', 'agent'] as const) {
  runDatabaseTest(`${origin} planner transcript recovers promptly after the settled-turn follow-up fails`, async (t) => {
    const fixture = await seedWatchFixture()
    t.after(() => fixture.cleanup())
    const run = await fixture.insert(origin)
    const rs = researchId(), turnId = randomUUID()
    await fixture.attach(run.id, {
      id: rs, status: 'drafting', errorCode: null, title: null, brief: null,
      turn: { id: turnId, seq: 1, status: 'pending', authorKind: origin, errorCode: null, retryable: false },
    })
    const settled = { id: turnId, seq: 1, status: 'complete', author_kind: origin }
    fixture.ledger.answer('research_scope_get', (args) => {
      if (args.include_transcript === true) throw new McpTransportError('temporary transcript transport failure')
      return wireScope({ id: rs, turn: settled, revision: 1 })
    })
    await watchDeepWaterRun(fixture.deps, await fixture.read(run.id))
    const waiting = await fixture.read(run.id)
    assert.equal(waiting.scopeState?.turn?.status, 'complete')
    assert.equal(waiting.scopeState?.brief?.messagesRevision, null)
    assert.ok(waiting.reconcileAfter.getTime() <= Date.now() + 30_000, 'the reply must not wait for idle backoff')
    assert.equal(waiting.agentWakeCount, origin === 'agent' ? 1 : 0)

    fixture.ledger.answer('research_scope_get', (args) => {
      assert.equal(args.include_transcript, true)
      return wireScope({ id: rs, turn: settled, revision: 1, withTranscript: true })
    })
    await watchDeepWaterRun(fixture.deps, waiting)
    const recovered = await fixture.read(run.id)
    assert.equal(recovered.scopeState?.brief?.messagesRevision, 1)
    assert.equal(recovered.agentWakeCount, waiting.agentWakeCount, 'transcript recovery never wakes twice')
    assert.ok(fixture.realtime.published.some((event) => event.event === 'integration.run.updated'))
  })

  runDatabaseTest(`${origin} lost launch reads execution stages before delivering its completed research`, async (t) => {
    const fixture = await seedWatchFixture()
    t.after(() => fixture.cleanup())
    const run = await fixture.insert(origin)
    const rs = researchId()
    await fixture.attach(run.id, { id: rs, status: 'drafting', errorCode: null, title: null, brief: null, turn: null })
    fixture.ledger.answer('research_scope_get', wireScope({
      id: rs, status: 'complete', revision: 2, briefState: 'launched', withTranscript: true,
    }))
    const status = {
      id: rs, status: 'complete', output_tier: 'full', summary_ready: true,
      stages: ['setup', 'search', 'research', 'summary', 'final_report'].map((id) => ({ id, state: 'completed' })),
      stages_at: '2026-11-13T10:00:00Z',
    }
    fixture.ledger.answer('research_status', () => { throw new McpTransportError('temporary status transport failure') })
    fixture.ledger.answer('research_report', (args) => ({
      report_markdown: args.kind === 'summary' ? '# Verified summary' : '# Full report', references: [], depth: 'light',
      started_at: '2026-11-13T09:00:00Z', completed_at: '2026-11-13T10:00:00Z',
      truncated: false, title: 'Research', report_kind: args.kind === 'summary' ? 'summary' : 'full',
    }))
    await watchDeepWaterRun(fixture.deps, await fixture.read(run.id))
    const waiting = await fixture.read(run.id)
    assert.equal(waiting.status, 'running', 'a lost status read leaves the research recoverable by the watch')
    assert.equal(waiting.deliveredAt, null)
    assert.equal(waiting.knowledgePageId, null)
    assert.ok(waiting.reconcileAfter.getTime() <= Date.now() + 30_000)
    fixture.ledger.answer('research_status', status)
    await watchDeepWaterRun(fixture.deps, waiting)
    const delivered = await fixture.read(run.id)
    assert.equal(delivered.status, 'completed')
    assert.ok(delivered.cardMessageId)
    assert.ok(delivered.scopeState?.summary?.pageId)
    assert.ok(delivered.knowledgePageId)
    assert.notEqual(delivered.knowledgePageId, delivered.scopeState.summary.pageId)
    assert.deepEqual(fixture.ledger.calls.map((call) => [call.toolName, call.args.kind ?? null]), [
      ['research_scope_get', null], ['research_status', null], ['research_status', null],
      ['research_report', 'summary'], ['research_report', null],
    ])
    const resultId = origin === 'agent' ? delivered.wakeMessageId : delivered.resultMessageId
    assert.ok(resultId)
    const result = await fixture.prisma.message.findUniqueOrThrow({ where: { id: resultId } })
    assert.equal(result.rootMessageId, delivered.cardMessageId)
    await watchDeepWaterRun(fixture.deps, delivered)
    assert.equal(fixture.ledger.calls.length, 5, 'terminal replay reads and delivers nothing twice')
  })
}
