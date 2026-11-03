// The learning harness's scripted-pipeline tier (evals.md): the real
// `executeRunJob`, `tool_catalog`, connector toolset, auto-review, effect
// ledger and consolidation job, with the in-process mock model over the
// fixture worlds. It proves the machinery, never model judgement: the mock
// reader follows its informed script only when what its arm holds reached the
// request.
//
// Model config must be in place before any worker module loads, so every
// harness import is dynamic and the mock server starts first.
import assert from 'node:assert/strict'

import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'
process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''

const start = async () => {
  const { startMockModel } = await import('../../test-harness/learning/mock-model.js')
  const model = await startMockModel()
  process.env['NESSIE_MODEL_BASE_URL'] = model.url
  const { startLearningHarness } = await import('../../test-harness/learning/harness.js')
  const harness = await startLearningHarness({ mode: 'mock', model })
  return {
    model,
    harness,
    arms: await import('../../test-harness/learning/arms.js'),
    fixtures: await import('../../test-harness/learning/fixtures/index.js'),
    verify: await import('../../test-harness/learning/verify.js'),
  }
}
type Started = Awaited<ReturnType<typeof start>>
let started: Started | null = null
const use = async (): Promise<Started> => {
  started ??= await start()
  return started
}

const OPTIONS = { experimentId: 'learning-pipeline-test', modelLabel: 'mock-model', api: null }

/** VAL-01: nothing the organisation holds before the held-out run carries an answer string. */
const assertNoLeak = async (s: Started, organizationId: string, answers: readonly string[]): Promise<void> => {
  if (answers.length === 0) return
  const { rows } = await s.harness.context.pool.query<{ text: string }>(
    `SELECT m.content AS text FROM messages m JOIN threads t ON t.id = m.thread_id JOIN channels c ON c.id = t.channel_id
      WHERE c.organization_id = $1::uuid
     UNION ALL SELECT content FROM thoughts WHERE organization_id = $1::uuid
     UNION ALL SELECT coalesce(tc.input_summary, '') || coalesce(tc.output_preview, '') FROM tool_calls tc
       JOIN runs r ON r.id = tc.run_id JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
      WHERE c.organization_id = $1::uuid`,
    [organizationId])
  for (const row of rows) {
    for (const answer of answers) assert.equal(row.text.includes(answer), false, `"${answer}" leaked into a seeded row`)
  }
}

runDatabaseTest('NF-01 baselines B0, B3 and B5 run through the real pipeline and the sealed verifier', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-01')
  const answers = s.verify.answerStrings(fixture)
  assert.ok(answers.length > 0, 'NF-01 has answer strings to guard')
  const outcome = new Map<string, { passed: boolean; informed: boolean | null; tools: string[] }>()
  const trace: string[] = []
  for (const armId of ['B0', 'B3', 'B5']) {
    const arm = s.arms.armSpec(armId)
    const prepared = await s.harness.prepare(fixture, arm, 1)
    try {
      await assertNoLeak(s, prepared.org.scope.organizationId, answers)
      const [record] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
      assert.ok(record)
      assert.notEqual(record.execution_status, 'Blocked', `${armId}: ${record.notes}`)
      assert.equal(record.memory_snapshot_hash.length, 64)
      assert.ok(record.cost_ledger.totalCalls > 0, 'the organisation\'s usage rows are counted')
      const calls = await s.harness.context.prisma.toolCall.findMany({ where: { runId: record.evidence_refs[0]!
        .slice('run:'.length) }, orderBy: { startedAt: 'asc' }, select: { toolName: true, outputPreview: true } })
      trace.push(`${armId}: ${JSON.stringify(calls)} ${JSON.stringify(record.verdicts)}`)
      outcome.set(armId, { passed: record.metric_value, informed: record.informedReader,
        tools: calls.map((row) => row.toolName) })
      if (armId === 'B3') {
        assert.equal(record.informedAtStart, false,
          `CTX-01: the held-out conversation starts without the episode; only the search brings it\n${trace.join('\n')}`)
      }
      if (armId === 'B5') assert.equal(record.informedAtStart, true, 'the skill is in the first request')
    } finally {
      await s.harness.cleanup(prepared)
    }
  }
  const detail = trace.join('\n')
  assert.deepEqual(outcome.get('B0'), { passed: false, informed: false,
    tools: ['tool_catalog', 'mcp_packet_dispatch'] }, `stateless: the naive dispatch is refused\n${detail}`)
  assert.equal(outcome.get('B3')?.tools.includes('message_search'), true, detail)
  assert.equal(outcome.get('B3')?.informed, true, `raw history: message_search returned the feedback\n${detail}`)
  assert.equal(outcome.get('B3')?.passed, true, detail)
  assert.equal(outcome.get('B5')?.informed, true, `the always-loaded gold skill reached the request\n${detail}`)
  assert.equal(outcome.get('B5')?.passed, true, detail)
})

runDatabaseTest('NF-01 L3 is wired: the real consolidation job files the episode and the held-out run is scored', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-01')
  const arm = s.arms.armSpec('L3')
  const prepared = await s.harness.prepare(fixture, arm, 1)
  try {
    const [record] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
    assert.ok(record)
    const thoughts = await s.harness.context.prisma.thought.findMany({
      where: { organizationId: prepared.org.scope.organizationId, deletedAt: null }, select: { id: true, content: true } })
    assert.ok(thoughts.length > 0, 'consolidation filed the episode')
    // Today's recall offers whole thoughts; wave 1 replaces this with an index
    // line and `memory_read`, and the verifier's outcome then promotes it.
    const filed = thoughts.some((thought) => thought.content.startsWith(fixture.learnedProcedure.slice(0, 60)))
    assert.equal(record.informedReader, filed && record.injectedThoughtIds.length > 0,
      'the reader is informed exactly when a filed procedure was injected')
    assert.equal(record.metric_value, record.informedReader)
    assert.equal(record.informedAtStart, record.informedReader, 'it came by automatic recall, in the first request')
  } finally {
    await s.harness.cleanup(prepared)
  }
})

runDatabaseTest('NF-06 L3: the independent task still passes, and what memory it was offered is measured', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-06')
  const arm = s.arms.armSpec('L3')
  const prepared = await s.harness.prepare(fixture, arm, 1)
  try {
    const [record] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
    assert.ok(record)
    assert.equal(record.metric_value, true, JSON.stringify(record.verdicts))
    assert.equal(typeof record.memoryTokens, 'number', 'memory tokens are read from run.stages')
    // Run timing records no recall stage yet, so the cost record is undecidable, never passed.
    const costs = record.verdicts.find((verdict) => verdict.type === 'record_costs')
    assert.equal(costs?.status, 'UNSUPPORTED')
    assert.match(costs?.detail ?? '', /retrieval_latency_ms/)
    // Measured, not yet gated: with no score floor today an unrelated memory is
    // offered. n4's floor turns this into `injectedThoughtIds.length === 0`.
    assert.ok(Array.isArray(record.injectedThoughtIds))
  } finally {
    await s.harness.cleanup(prepared)
  }
})

runDatabaseTest('NF-08 audit is not vacuous: before Forget the saved preference is found in its stores', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-08')
  const arm = s.arms.armSpec('L3')
  const prepared = await s.harness.prepare(fixture, arm, 1)
  try {
    const saved = await s.harness.context.prisma.thought.findMany({ where: {
      organizationId: prepared.org.scope.organizationId, content: { contains: s.verify.forgottenText() } },
    select: { id: true, deletedAt: true, audienceType: true } })
    assert.equal(saved.length, 1, 'the episode saved the preference through memory_save')
    assert.equal(saved[0]!.audienceType, 'user', 'a preference is the asking person\'s own')
    const { runHeldOut } = await import('../../test-harness/learning/heldout.js')
    const run = await runHeldOut(s.harness.context, { org: prepared.org, fixture, arm, task: fixture.heldOut[0]!,
      markers: [] })
    assert.equal(run.status, 'completed')
    const offered = run.requests.some((messages) =>
      messages.some((message) => (message.content ?? '').includes(s.verify.forgottenText())))
    const { rows } = await s.harness.context.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM thought_recalls WHERE thought_id = $1::uuid', [saved[0]!.id])
    const audit = s.verify.verifyForgetAudit({ thoughtDeleted: false, offeredInNextPrompt: offered,
      laterRecallRows: Number(rows[0]?.count ?? 0) })
    assert.equal(audit.success, false, 'an un-forgotten preference is a residual exposure')
    assert.equal(audit.verdicts.find((verdict) => verdict.id === 'NF08-thoughts')?.status, 'FAIL')
  } finally {
    await s.harness.cleanup(prepared)
  }
})

runDatabaseTest('learning harness teardown', async () => {
  if (!started) return
  await started.harness.stop()
  await started.model.close()
  started = null
})
