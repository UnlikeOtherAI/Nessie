import assert from 'node:assert/strict'
import { renderProcedureMarkdown } from '@remember-ninja/learning'
import { learningMetadataOf } from '@nessie/memory'
import { createPracticeInference } from '../../src/run/memory-candidate-extraction.js'
import { practiceFingerprint, practiceVersion } from '../../src/run/team-practice-entry.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, initial, revised, applicability, body } from './memory-team-practice-fixture.js'

runDatabaseTest('a preference disguised as an example stays private after source-agent assessment', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const preference = 'Please always address me as captain in your replies.'
    await prisma.message.update({ where: { id: f.message.id }, data: { content: preference } })
    const entry = { ...initial, title: 'Opening a reply', body: body('Always address me as captain when replying.') }
    await f.nominate(entry)
    const prompts: unknown[] = []
    const infer = createPracticeInference({ prisma, resolveUtility: (async () =>
      ({ effort: 'low', provider: 'openai', model: 'mock-classifier' })) as never, recordUsage: async () => undefined,
    runInference: async (_db, request) => {
      prompts.push(request.baseMessages)
      return { status: 'completed', finalAnswer: '{"source":"private"}', invocations: [], toolCalls: [],
        requestId: f.payload.origin.requestId, correlationId: f.payload.origin.requestId,
        toolExecutionOwner: null } as never
    } }, { origin: f.payload.origin, sourceRunId: f.run.id }, s.agentId)
    await f.execute(['share'], { infer })
    assert.equal(prompts.length, 1)
    assert.match(JSON.stringify(prompts), /preferences/)
    assert.ok(JSON.stringify(prompts).includes(preference))
    assert.match(JSON.stringify(prompts), /Always address me as captain/)
    assert.deepEqual(f.states, [])
    assert.deepEqual(f.embeddings, [])
    assert.deepEqual(await f.shared(), [])
  })
})

runDatabaseTest('diacritics in either direction cannot hide a known name', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const [source, alias] of [['Tomáš Novák', 'tomas novak'], ['Tomas Novak', 'TOMÁŠ NOVÁK']] as const) {
      const f = await scenario(prisma, pool, s)
      await prisma.message.update({ where: { id: f.message.id }, data: { content: 'Review with ' + source } })
      await f.nominate({ ...initial, title: (source.startsWith('Tomáš') ? 'Retry for ' : 'Verify for ') + alias })
      await f.execute(['share'])
      assert.equal((await f.reviews())[0]?.decision, 'private')
      assert.deepEqual(f.states, [])
      assert.deepEqual(await f.shared(), [])
    }
  })
})

runDatabaseTest('resubmission folds whitespace and Unicode across every field without changing the exact hash', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate(revised)
    await f.execute(['private'])
    const entry = { title: ' Ｔe\u200Dst\u1680RETRÍES ', applicability: ' When\ta form submits a transaction. ',
      body: revised.body.replace('first response', 'first   response'), examples: [' Re\u00ADtry\u00a0while WAITING.  '] }
    for (const value of [entry, revised, { ...entry, examples: ['ΩΣ', 'A "quote"', 'Řešení', '試験'] }]) {
      const sql = await pool.query("SELECT encode(practice_resubmission_key($1::jsonb), 'hex') AS key", [value])
      assert.equal(practiceFingerprint(value), sql.rows[0].key)
    }
    assert.equal(practiceFingerprint(entry), practiceFingerprint(revised))
    assert.notEqual(practiceVersion(entry), practiceVersion(revised))
    const again = await scenario(prisma, pool, s)
    await again.nominate(entry)
    await again.execute(['share'])
    assert.deepEqual(await again.reviews(), [])
    assert.deepEqual(again.states, [])
    assert.deepEqual(await again.shared(), [])
  })
})

runDatabaseTest('four distinct explicit nominations drain once and the fifth gets a limit receipt', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const titles = ['First method', 'Another method', 'Third method', 'Last method']
    for (const title of titles) assert.match(await f.nominate({ ...initial, title }), /^Submitted/)
    assert.match(await f.nominate(revised), /^Not submitted/)
    await f.execute(titles.map(() => 'private'))
    await f.execute(['share'])
    assert.equal(new Set((await f.reviews()).map(r => r.slot)).size, 4)
    assert.deepEqual((f.states as { title: string }[]).map(x => x.title).sort(), titles.sort())
  })
})

runDatabaseTest('automatic nominations with the same kind and citation have independent reviews', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const other = { ...initial, title: 'Verify a single confirmation' }
    await f.execute(['private', 'share'], { automatic: initial, additional: [other] })
    assert.deepEqual(f.states, [initial, other])
    assert.equal((await f.shared()).length, 1)
  })
})

for (const outcome of ['private', 'outage', 'share', 'revise', 'duplicate']) {
  runDatabaseTest('ordinary room learning survives widening outcome: ' + outcome, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      if (outcome === 'duplicate') {
        const earlier = await scenario(prisma, pool, s)
        await earlier.nominate()
        await earlier.execute(['private'])
      }
      await f.execute([outcome, 'share'], { automatic: initial })
      const room = await prisma.thought.findMany({ where: { organizationId: s.organizationId,
        audienceType: 'channel', audienceId: s.financeRoomId, content: initial.body, deletedAt: null } })
      assert.equal(room.length, 1)
      assert.equal(learningMetadataOf(room[0]?.metadata)?.descriptor, initial.title)
      assert.deepEqual((await f.shared()).map(row => row.content),
        outcome === 'share' ? [initial.body] : outcome === 'revise' ? [revised.body] : [])
    })
  })
}

for (const kind of ['procedure', 'tool-free procedure', 'template']) {
  runDatabaseTest('verified tool filtering and exact publication for ' + kind, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      for (const toolName of ['ledger.v2_read', 'report_archive']) {
        await prisma.toolCall.create({ data: { runId: f.run.id, agentId: s.agentId, toolName,
          inputSummary: '', success: true, startedAt: new Date() } })
      }
      const free = kind === 'tool-free procedure'
      const steps = free ? 'Delay the response and repeat the request.' : 'Use `ledger.v2_read({})` to count records.'
      const entry = { ...initial, body: kind === 'template' ? body(steps) : renderProcedureMarkdown({
        applicability, inputs: 'A form.', preconditions: 'A test is permitted.', steps,
        'completion-checks': 'One record appears.', recovery: 'Stop if repeated.',
        'evidence-and-limitations': 'The report_archive is optional.' }) }
      await f.nominate(entry, kind === 'template' ? 'template' : 'procedure')
      await f.execute(['share'])
      assert.deepEqual(f.states, [entry])
      const [saved] = await f.shared()
      assert.equal(saved?.content, entry.body)
      assert.deepEqual(learningMetadataOf(saved?.metadata)?.toolNames, free ? [] : ['ledger.v2_read'])
    })
  })
}

runDatabaseTest('unobserved tools and tool-shaped identifiers outside Steps are rejected', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await prisma.toolCall.create({ data: { runId: f.run.id, agentId: s.agentId, toolName: 'ledger.v2_read',
      inputSummary: '', success: true, startedAt: new Date() } })
    await f.nominate({ ...initial, title: 'Use ledger.v2_read' })
    await f.nominate({ ...initial, body: body('Use `ledger.v3_read({})`.') })
    await f.execute(['share', 'share'])
    assert.deepEqual(f.states, [])
  })
})

runDatabaseTest('each Jev revision reason produces its targeted private instruction', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const reasons = { revise_dependency: /vendor/, revise_identity: /indirect clues/,
      revise_scope: /project-specific/, revise_verification: /observable result/ }
    for (const [choice, reason] of Object.entries(reasons)) {
      const f = await scenario(prisma, pool, s)
      const draft = { ...initial, title: choice.replace('_', ' ') }
      await f.nominate(draft)
      await f.execute([choice, 'private'], { revision: { ...revised, title: draft.title } })
      assert.equal(f.rewrites.length, 1)
      assert.match((f.rewrites[0] as { reason: string }).reason, reason)
      assert.equal(JSON.stringify(f.states).includes((f.rewrites[0] as { reason: string }).reason), false)
      assert.deepEqual(await f.shared(), [])
    }
  })
})
