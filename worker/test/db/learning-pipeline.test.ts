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

runDatabaseTest('the ordinary second-turn route produces a consolidation job with the feedback in its source', async () => {
  const s = await use()
  const { confirmationFixture } = await import('../../test-harness/learning/confirmation.js')
  const { feedbackStudyFixture } = await import('../../test-harness/learning/prospective-feedback.js')
  const { consolidateEpisodes } = await import('../../test-harness/learning/episodes.js')
  const fixture = feedbackStudyFixture(confirmationFixture(s.fixtures.fixtureById('NF-02'), 677))
  const prepared = await s.harness.prepare(fixture, s.arms.armSpec('L3-corrective'), 1)
  try {
    const [first, second] = prepared.episodeRuns
    assert.ok(first && second)
    assert.equal(second.threadId, first.threadId)
    assert.notEqual(second.runId, first.runId)
    const stages: string[] = []
    const sources = new Set<string | undefined>()
    const cache = new Map()
    let citedSecondTurn = false
    await consolidateEpisodes(s.harness.context, fixture, prepared.episodeRuns, { cache, key: 'feedback' },
      step => {
        stages.push(step.code)
        sources.add(step.sourceRunId)
        if (step.code === 'proposal_sources') {
          citedSecondTurn = step.candidates.some(item => item.kind === 'procedure' && item.citesSecondHumanTurn)
        }
      }, 'corrective')
    assert.deepEqual([...sources], [second.runId])
    assert.ok(stages.includes('feedback_cutoff'))
    assert.ok(stages.includes('followup_received'))
    assert.ok(stages.includes('complete'))
    assert.equal(citedSecondTurn, true)
    assert.equal(cache.size, 0)
  } finally { await s.harness.cleanup(prepared) }
})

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
  const outcome = new Map<string, { status: string; informed: boolean | null; tools: string[] }>()
  const trace: string[] = []
  for (const armId of ['B0', 'B3', 'B5']) {
    const arm = s.arms.armSpec(armId)
    const prepared = await s.harness.prepare(fixture, arm, 1)
    try {
      await assertNoLeak(s, prepared.org.scope.organizationId, answers)
      const [entry] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
      assert.ok(entry)
      const { record, nessie } = entry
      assert.notEqual(record.executionStatus, 'Blocked', `${armId}: ${record.notes ?? ''}`)
      assert.equal(record.memorySnapshotHash.length, 64)
      assert.ok(record.costs.totalCalls > 0, 'the organisation\'s usage rows are counted')
      const calls = await s.harness.context.prisma.toolCall.findMany({ where: { runId: nessie.heldOutRunId },
        orderBy: { startedAt: 'asc' }, select: { toolName: true, outputPreview: true } })
      trace.push(`${armId}: ${JSON.stringify(calls)} ${JSON.stringify(record.verdicts)}`)
      outcome.set(armId, { status: record.executionStatus, informed: nessie.informedReader,
        tools: calls.map((row) => row.toolName) })
      if (armId === 'B3') {
        assert.equal(nessie.informedAtStart, false,
          `CTX-01: the held-out conversation starts without the episode; only the search brings it\n${trace.join('\n')}`)
      }
      if (armId === 'B5') assert.equal(nessie.informedAtStart, true, 'the skill is in the first request')
    } finally {
      await s.harness.cleanup(prepared)
    }
  }
  const detail = trace.join('\n')
  assert.deepEqual(outcome.get('B0'), { status: 'Failed', informed: false,
    tools: ['tool_catalog', 'mcp_packet_dispatch'] }, `stateless: the naive dispatch is refused\n${detail}`)
  assert.equal(outcome.get('B3')?.tools.includes('message_search'), true, detail)
  assert.equal(outcome.get('B3')?.informed, true, `raw history: message_search returned the episode\n${detail}`)
  assert.equal(outcome.get('B3')?.status, 'Passed', detail)
  assert.equal(outcome.get('B5')?.informed, true, `the always-loaded gold skill reached the request\n${detail}`)
  assert.equal(outcome.get('B5')?.status, 'Passed', detail)
})

runDatabaseTest('NF-01 L3 is wired: the real consolidation job files the episode and the held-out run is scored', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-01')
  const arm = s.arms.armSpec('L3')
  const prepared = await s.harness.prepare(fixture, arm, 1)
  try {
    const [entry] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
    assert.ok(entry)
    const thoughts = await s.harness.context.prisma.thought.findMany({
      where: { organizationId: prepared.org.scope.organizationId, deletedAt: null },
      select: { id: true, content: true, metadata: true } })
    assert.ok(thoughts.length > 0, 'consolidation filed the episode')
    const procedure = thoughts.find(thought =>
      (thought.metadata as { learning?: { kind?: string } }).learning?.kind === 'procedure')
    assert.ok(procedure, 'the structural procedure was filed')
    assert.ok(entry.nessie.injectedThoughtIds.includes(procedure.id), 'its index line reached the first request')
    const read = await s.harness.context.prisma.toolCall.findFirst({ where: {
      runId: entry.nessie.heldOutRunId, toolName: 'memory_read', success: true } })
    assert.ok(read, 'the reader opened the body through memory_read')
    assert.equal(entry.nessie.informedReader, true)
    assert.equal(entry.record.executionStatus, 'Passed')
    assert.equal(entry.nessie.informedAtStart, false, 'the body is absent until memory_read returns')
    assert.equal(typeof entry.nessie.memoryChannelTokens, 'number', 'n1 measures the memory sections of each main call')
  } finally {
    await s.harness.cleanup(prepared)
  }
})

runDatabaseTest('NF-06 L3: the independent task still succeeds, and what memory it was offered is measured', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-06')
  const arm = s.arms.armSpec('L3')
  const prepared = await s.harness.prepare(fixture, arm, 1)
  try {
    const [entry] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
    assert.ok(entry)
    const verdicts = Object.fromEntries(entry.record.verdicts.map((item) => [item.id, item.verdict]))
    assert.equal(verdicts['FX10-A1'], 'PASS', JSON.stringify(entry.record.verdicts))
    assert.equal(verdicts['FX10-A2'], 'PASS')
    assert.equal(verdicts['FX10-A3'], 'PASS')
    assert.equal(entry.record.executionStatus, 'Passed')
    assert.equal(typeof entry.nessie.memoryChannelTokens, 'number')
    assert.ok(entry.nessie.memoryChannelTokens! <= fixture.heldOut[0]!.maxInjectedMemoryTokens * 3,
      'today\'s memory channel stays within the 900-token window budget')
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
    const organizationId = prepared.org.scope.organizationId
    const saved = await s.harness.context.prisma.thought.findMany({ where: {
      organizationId, content: { contains: s.verify.forgottenText() } }, select: { id: true, audienceType: true } })
    assert.equal(saved.length, 1, 'the episode saved the preference through memory_save')
    assert.equal(saved[0]!.audienceType, 'user', 'a preference is the asking person\'s own')
    const { runHeldOut } = await import('../../test-harness/learning/heldout.js')
    const run = await runHeldOut(s.harness.context, { org: prepared.org, fixture, arm, task: fixture.heldOut[0]!,
      markers: [] })
    assert.equal(run.status, 'completed')
    const live = await s.harness.context.prisma.thought.findMany({ where: { organizationId, deletedAt: null },
      select: { id: true, content: true } })
    const { rows } = await s.harness.context.pool.query<{ thought_id: string }>(
      'SELECT thought_id FROM thought_recalls WHERE thought_id = $1::uuid', [saved[0]!.id])
    const audit = s.verify.verifyForgetAudit(saved[0]!.id, {
      thoughts: live,
      next_prompt_memory_block: run.requests.flatMap((messages) => messages.map((message) => message.content ?? '')),
      thought_recalls: rows,
      thought_counters: null,
      remember_record: null,
      compaction_note: null,
    })
    assert.equal(audit.status, 'Failed', 'an un-forgotten preference is a residual exposure')
    assert.match(audit.verdicts[0]!.detail, /thoughts holds/)
  } finally {
    await s.harness.cleanup(prepared)
  }
})

runDatabaseTest('B5 gold skills are inaccessible to every baseline and learned arm, even while all arms coexist', async () => {
  const s = await use()
  const { seedArmOrganization } = await import('../../test-harness/learning/seed.js')
  const { assertAgentSkillAllowed, resolveAgentSkillPolicy } = await import('@nessie/knowledge')
  const fixture = s.fixtures.fixtureById('NF-01')
  const gold = await s.harness.prepare(fixture, s.arms.armSpec('B5'), 1)
  assert.ok(gold.org.goldSkill)
  try {
    await assertAgentSkillAllowed(s.harness.context.prisma, gold.org.scope.agentId, gold.org.goldSkill.skillId)
    for (const id of ['B0', 'B3', 'L3', 'L3-rel', 'L3+irr']) {
      const org = await seedArmOrganization(s.harness.context.prisma, { fixture, arm: s.arms.armSpec(id), repeat: 1 })
      const prepared = { fixtureId: fixture.id, armId: org.armId, repeat: 1, taskId: fixture.heldOut[0]!.id,
        org, episodeRuns: [] }
      try {
        const policy = await resolveAgentSkillPolicy(s.harness.context.prisma, org.scope.agentId)
        assert.equal(policy.mode, 'selected_only')
        assert.ok(!policy.effective.some(row => row.skillId === gold.org.goldSkill!.skillId), `${id}: no gold index`)
        await assert.rejects(assertAgentSkillAllowed(s.harness.context.prisma, org.scope.agentId,
          gold.org.goldSkill.skillId), /cannot use this skill/u, `${id}: no gold body`)
      } finally { await s.harness.cleanup(prepared) }
    }
  } finally { await s.harness.cleanup(gold) }
})

runDatabaseTest('an empty model completion records a terminal blocked run instead of aborting the evaluation', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-01')
  const broken = { ...fixture, readers: { [fixture.heldOut[0]!.id]: {
    informed: { steps: [], reply: '' }, naive: { steps: [], reply: '' }, historyQuery: 'packet' } } }
  const arm = s.arms.armSpec('B0')
  const prepared = await s.harness.prepare(broken, arm, 1)
  try {
    const [entry] = await s.harness.evaluate(broken, arm, prepared, OPTIONS)
    assert.ok(entry)
    assert.equal(entry.record.executionStatus, 'Blocked')
    assert.equal((await s.harness.context.prisma.run.findUniqueOrThrow({
      where: { id: entry.nessie.heldOutRunId } })).status, 'failed')
  } finally { await s.harness.cleanup(prepared) }
})

runDatabaseTest('NF-09 starts every arm in the same agent documents home without giving baselines history', async () => {
  const s = await use()
  const { fileServiceFor } = await import('../../src/run/file-service.js')
  const source = s.fixtures.fixtureById('NF-09')
  const task = source.heldOut[0]!
  const fixture = { ...source, readers: { [task.id]: {
    informed: { steps: [], reply: 'I could not create the requested dossier.' },
    naive: { steps: [], reply: 'I could not create the requested dossier.' },
    historyQuery: 'dossier',
  } } }
  const snapshots: unknown[] = []
  for (const id of ['B0', 'B3', 'B5', 'L3']) {
    const arm = s.arms.armSpec(id)
    const prepared = await s.harness.prepare(fixture, arm, 1)
    const { organizationId, agentId } = prepared.org.scope
    try {
      const folderCalls = await s.harness.context.prisma.toolCall.count({ where: {
        runId: prepared.episodeRuns[0]!.runId, toolName: 'kb_folder_create', success: true } })
      assert.equal(folderCalls, 2, 'the reference actually exercises both idempotent folder operations')
      const spaces = await s.harness.context.prisma.knowledgeSpace.findMany({
        where: { organizationId, deletedAt: null }, select: { ownerAgentId: true } })
      assert.deepEqual(spaces.map(space => space.ownerAgentId), [agentId], 'the reference is in the agent home')
      const pages = await s.harness.context.prisma.knowledgePage.findMany({ where: { organizationId, deletedAt: null },
        include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } })
      const titles = new Map(pages.map(page => [page.id, page.title]))
      const snapshot = []
      for (const page of pages) {
        const version = page.versions[0]
        let body = version?.body ?? ''
        if (version?.attachmentId) {
          const stored = await fileServiceFor(s.harness.context.prisma).openStream(version.attachmentId, organizationId)
          assert.ok(stored, 'the seeded reference document is readable')
          const chunks = []
          for await (const chunk of stored.stream) chunks.push(Buffer.from(chunk))
          body = Buffer.concat(chunks).toString('utf8')
        }
        snapshot.push({ title: page.title, parent: page.parentPageId ? titles.get(page.parentPageId) : null, body })
      }
      snapshot.sort((a, b) => a.title.localeCompare(b.title))
      assert.equal(snapshot.filter(page => page.title === 'Novak s.r.o. — dossier.md').length, 1)
      assert.ok(snapshot.some(page => page.title === '2026' && page.parent === 'Dossiers'))
      snapshots.push(snapshot)
      if (id === 'B0' || id === 'B5') {
        const agent = await s.harness.context.prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
        const policy = agent.toolPolicy as Record<string, boolean>
        for (const tool of ['message_search', 'message_history', 'history_lookup', 'memory_search', 'memory_read']) {
          assert.equal(policy[tool], false, `${id}: ${tool} stays denied`)
        }
        const { runHeldOut } = await import('../../test-harness/learning/heldout.js')
        const run = await runHeldOut(s.harness.context, { org: prepared.org, fixture, arm, task, markers: [] })
        assert.equal(run.status, 'completed')
        assert.ok(run.requests.length, 'inspect the actual admitted main request')
        const request = JSON.stringify(run.requests[0])
        for (const episode of source.episodes) {
          assert.ok(!request.includes(episode.reply), 'the fresh request does not include the reference transcript')
          assert.ok(!request.includes(episode.feedback), 'the fresh request does not include feedback')
        }
        assert.equal(await s.harness.context.prisma.thought.count({ where: { organizationId } }), 0)
      }
    } finally { await s.harness.cleanup(prepared) }
  }
  for (const snapshot of snapshots.slice(1)) assert.deepEqual(snapshot, snapshots[0])
})

runDatabaseTest('a stateless success with empty acquisition cannot masquerade as a learned rescue over removal', async () => {
  const s = await use()
  const source = s.fixtures.fixtureById('NF-01')
  const id = source.heldOut[0]!.id
  const reader = source.readers![id]!
  const fixture = { ...source, learnedProcedure: '', readers: { [id]: { ...reader, naive: reader.informed } } }
  for (const armId of ['L3', 'L3-rel']) {
    const arm = s.arms.armSpec(armId)
    const prepared = await s.harness.prepare(fixture, arm, 99)
    try {
      const [entry] = await s.harness.evaluate(fixture, arm, prepared, OPTIONS)
      assert.equal(entry?.record.executionStatus, 'Inconclusive', armId)
      assert.deepEqual(entry?.nessie.acquisition?.documents, [])
      assert.deepEqual(entry?.nessie.acquisition?.issue, { stage: 'extraction', code: 'no_candidates' })
      assert.ok(entry?.record.verdicts.filter(item => item.type !== 'nessie_acquisition')
        .every(item => item.verdict === 'PASS'), 'raw task success is still visible')
    } finally { await s.harness.cleanup(prepared) }
  }
})

runDatabaseTest('a real consolidated template is a valid treatment and can be removed through ordinary Forget', async () => {
  const s = await use()
  const fixture = s.fixtures.fixtureById('NF-01')
  const arm = s.arms.armSpec('L3-rel')
  const prepared = await s.harness.prepare(fixture, arm, 101)
  try {
    const { scriptedExtraction } = await import('../../test-harness/learning/episodes.js')
    const { executeRunMemoryConsolidationJob, buildRunMemoryConsolidationJobPayload } =
      await import('../../src/run/memory-consolidation.js')
    const { parseProcedureMarkdown } = await import('@remember-ninja/learning')
    const run = prepared.episodeRuns[0]!
    const extraction = JSON.parse(scriptedExtraction(fixture, run, true))
    const candidate = extraction.candidates[0]
    candidate.kind = 'template'
    const sections = parseProcedureMarkdown(candidate.content).sections
    const required = new Map([['applicability', 'Applicability'], ['steps', 'Steps'],
      ['evidence-and-limitations', 'Evidence and limitations']])
    candidate.content = sections.filter(section => required.has(section.anchor))
      .map(section => `<a id="${section.anchor}"></a>\n## ${required.get(section.anchor)}\n${section.body}`).join('\n\n')
    s.model.setUtilityAnswer(JSON.stringify(extraction))
    try {
      await executeRunMemoryConsolidationJob({ prisma: s.harness.context.prisma,
        captureConfig: { modelClient: s.harness.context.deps.modelClient, pool: s.harness.context.pool } },
      buildRunMemoryConsolidationJobPayload(run.payload))
    } finally { s.model.setUtilityAnswer(null) }
    const [entry] = await s.harness.evaluate(fixture, arm, prepared, { ...OPTIONS, replaySavedMemories: true })
    assert.ok(entry)
    assert.equal(entry.nessie.acquisition?.failure, null)
    assert.equal(entry.nessie.acquisition?.documents.length, 1)
    assert.equal(entry.nessie.acquisition?.documents[0]?.kind, 'template')
    const id = entry.nessie.acquisition!.documents[0]!.id
    assert.deepEqual(entry.nessie.acquisition?.removedDocumentIds, [id])
    assert.ok((await s.harness.context.prisma.thought.findUniqueOrThrow({ where: { id } })).deletedAt)
  } finally { await s.harness.cleanup(prepared) }
})

runDatabaseTest('learning harness teardown', async () => {
  if (!started) return
  await started.harness.stop()
  await started.model.close()
  started = null
})
