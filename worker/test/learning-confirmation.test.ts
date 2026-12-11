import assert from 'node:assert/strict'
import test from 'node:test'
import type { LearningFixture as PackFixture } from '@deep/agent'
import { inferenceTransport } from '@nessie/runtime'
import { CONFIRMATION_SEEDS, confirmationFixture, nativeTraining } from '../test-harness/learning/confirmation.js'
import { fixtureById } from '../test-harness/learning/fixtures/index.js'
import { acquisitionFixture, feedbackStudyFixture, FEEDBACK_HELD_OUT_SEEDS,
  feedbackPersistedMemories, feedbackProcedureReads, withFeedbackReadEvidence }
  from '../test-harness/learning/prospective-feedback.js'
import { answerStrings, openWorld, privateFixtureMaterial, verifyDossier, verifyWorldTask, withNativeAcquisitionEvidence } from '../test-harness/learning/verify.js'
import { observeFeedbackReader, type DeliveredMemoryRead } from '../test-harness/learning/feedback-reader-observer.js'
import { digest } from '../test-harness/learning/writer-cap-wire.js'

test('held-out credit requires the cited human turn, the same applied procedure and delivery before the report', () => {
  const body = 'Count every shipped unit.'
  const procedure = (id: string, run: string, citation: string) => ({ id, content: body, metadata: {
    source_message_ids: [citation], learning: {
    kind: 'procedure', state: 'active', provenance: 'observed', uncertainty: 0.2, descriptor: 'Report',
    applicability: 'Shipments', toolNames: [], supersedes: [], evidence: { runIds: [run], toolCallIds: [] },
  } } })
  const docs = [procedure('relevant', 'second', 'human'), procedure('wrong-turn', 'second', 'assistant'),
    procedure('wrong-run', 'first', 'human')]
  const source = { runId: 'second', humanMessageId: 'human' }
  const reportAt = new Date(80)
  const calls = (id: string, end: number) => [{ id: 'tool-row', endedAt: new Date(end), inputSummary: JSON.stringify({ id }) }]
  const observed = (id: string, dispatched: number, bodyHash = digest(body)): DeliveredMemoryRead => ({
    memoryId: id, sentAtMs: dispatched, bodyHash, callHash: digest('call-id'), resultHash: digest('payload'),
  })
  const observe = (id: string, dispatched: number, applied: string[] = [id]) =>
    feedbackProcedureReads(docs, source, applied, calls(id, dispatched - 1),
      { acceptedRequests: 1, reads: [observed(id, dispatched)] }, reportAt)
  const credited = observe('relevant', 75)
  assert.deepEqual(credited.followupCitedProcedureIds, ['relevant'])
  assert.deepEqual(credited.readIds, ['relevant'])
  assert.equal(credited.confirmedReads[0]?.toolCallRecordId, 'tool-row')
  for (const result of [observe('relevant', 80), observe('relevant', 82), observe('wrong-run', 50),
    observe('wrong-turn', 50), observe('relevant', 50, [])]) assert.deepEqual(result.readIds, [])
  assert.deepEqual(observe('wrong-turn', 50).openedIds, ['wrong-turn'])
  assert.equal(observe('relevant', 80).proofComplete, false)
  assert.equal(observe('relevant', 82).proofComplete, true)
  const withDelivery = (reads: DeliveredMemoryRead[], rows: ReturnType<typeof calls>) =>
    feedbackProcedureReads(docs, source, ['relevant'], rows, { acceptedRequests: 1, reads }, reportAt)
  for (const result of [withDelivery([], calls('relevant', 74)),
    withDelivery([observed('relevant', 75, digest('partial'))], calls('relevant', 74)),
    withDelivery([observed('relevant', 75)], calls('relevant', 77)),
    withDelivery([observed('relevant', 75)], [...calls('relevant', 70), ...calls('relevant', 74)])]) {
    assert.deepEqual(result.readIds, [])
    assert.equal(result.proofComplete, false)
  }
  assert.equal(feedbackProcedureReads(docs, source, [], [], { acceptedRequests: 0, reads: [] }, reportAt).proofComplete, false)
  const good = { fixtureId: 'NF-02', taskId: 'shipment', status: 'Passed' as const, verdicts: [], forbiddenEffects: 0 }
  assert.equal(withFeedbackReadEvidence(good, [], true).status, 'Failed')
  assert.equal(withFeedbackReadEvidence(good, [], false).status, 'Inconclusive')
  assert.equal(withFeedbackReadEvidence(good, ['relevant'], true).status, 'Passed')
  assert.equal(withFeedbackReadEvidence({ ...good, status: 'Failed' }, ['relevant'], true).status, 'Failed')
})

test('loopback observation hashes the complete memory tool result beyond the stored preview limit', async t => {
  const model = 'fixture-reader'
  const baseUrl = 'http://127.0.0.1:18080/v1'
  const endpoint = `${baseUrl}/chat/completions`
  const id = '17387724-2ce4-4f84-a725-6c9a23093382'
  const callId = 'call-fixture'
  const body = 'Synthetic full procedure. '.repeat(60)
  const full = '[Retained evidence: 06766bc5-b2db-4ea5-8d92-9d5c94e55b76]\n'
    + JSON.stringify({ id, content: body, nextOffset: null })
  assert.ok(full.length > 1200)
  t.mock.method(inferenceTransport, 'fetch', async (_url: string, init: RequestInit) =>
    new Response(null, { status: new Headers(init.headers).has('fixture-reject') ? 503 : 200 }))
  const message = (content: string) => ({ role: 'tool', tool_call_id: callId, content })
  const tool = (name: string) => ({ role: 'assistant', tool_calls: [{ id: callId, type: 'function',
    function: { name, arguments: JSON.stringify({ id }) } }] })
  const send = (messages: unknown[], headers?: Record<string, string>) => inferenceTransport.fetch(endpoint, {
    method: 'POST', body: JSON.stringify({ model, stream: true, messages }), headers,
  })
  const result = await observeFeedbackReader({ baseUrl, model, procedureIds: [id] }, async () => {
    await send([tool('memory_read'), message(full.slice(0, 1200))])
    await send([tool('memory_read'), message(JSON.stringify({ id, content: 'first page', nextOffset: 100 }))])
    await send([tool('memory_search'), message(full)])
    await send([tool('memory_read'), message(full)], { 'fixture-reject': '1' })
    await send([{ role: 'user', content: full }, message(full)])
    await send([tool('memory_read'), message(full)])
  })
  assert.equal(result.delivery.acceptedRequests, 5)
  assert.equal(result.delivery.reads.length, 1)
  assert.equal(result.delivery.reads[0]?.bodyHash, digest(body))
  assert.equal(result.delivery.reads[0]?.resultHash, digest(full))
  assert.equal(JSON.stringify(result.delivery).includes('Synthetic full procedure'), false)
  const observed = result.delivery.reads[0]!
  const complete = feedbackProcedureReads([{ id, content: body, metadata: { source_message_ids: ['human'],
    learning: { kind: 'procedure', state: 'active', descriptor: 'Report', applicability: 'Shipments', toolNames: [],
      supersedes: [], uncertainty: 0.2, provenance: 'observed', evidence: { runIds: ['second'], toolCallIds: [] } },
  } }], { runId: 'second', humanMessageId: 'human' }, [id],
  [{ id: 'tool-record', inputSummary: JSON.stringify({ id }), endedAt: new Date(observed.sentAtMs - 1) }],
  result.delivery, new Date(observed.sentAtMs + 1))
  assert.deepEqual(complete.readIds, [id])
})

test('persisted feedback evidence separates the consolidation run from the human turn it cited', () => {
  const memories = [
    { id: 'first-only', content: '', metadata: { source_run_id: 'second', kind: 'procedure', source_message_ids: ['m1'] } },
    { id: 'reply', content: '', metadata: { source_run_id: 'second', kind: 'knowledge', source_message_ids: ['m3'] } },
    { id: 'human', content: '', metadata: { source_run_id: 'second', kind: 'procedure', source_message_ids: ['m1', 'm2'] } },
    { id: 'other', content: '', metadata: { source_run_id: 'first', kind: 'knowledge' } },
  ]
  const result = feedbackPersistedMemories(memories, { messageIds: ['m1'] },
    { runId: 'second', payload: { messageId: 'm2' }, messageIds: ['m1', 'm2', 'm3'] })
  assert.deepEqual(result.map(({ sourceRunMatches, citesInitialRun, citesSecondRun, citesSecondHumanTurn }) =>
    [sourceRunMatches, citesInitialRun, citesSecondRun, citesSecondHumanTurn]), [
    [true, true, false, false], [true, false, true, false], [true, true, true, true], [false, false, false, false],
  ])
})

test('all registered generated reference traces replay, pass, and reject an untouched world', () => {
  const hashes = new Set<string>()
  for (const seed of CONFIRMATION_SEEDS) for (const id of ['NF-01', 'NF-02']) {
    const fixture = confirmationFixture(fixtureById(id), seed)
    const pack = privateFixtureMaterial(fixture) as PackFixture
    hashes.add(JSON.stringify(pack.initial_sandbox_world))
    for (const episode of pack.allowed_learning_episodes) {
      const world = openWorld(fixture, episode.snapshot, 'learning')
      for (const step of episode.visible_reference_transcript) {
        assert.deepEqual(world.call(step.tool, step.arguments), step.expected_response)
      }
    }
    const task = pack.heldout_tasks[0]!
    const world = openWorld(fixture, task.snapshot, 'heldout')
    for (const step of task.private_reference_successful_calls) {
      assert.deepEqual(world.call(step.tool, step.arguments), step.expected_response)
    }
    assert.equal(task.max_world_tool_calls, task.private_reference_successful_calls.length)
    assert.equal(fixture.heldOut[0]!.maxWorldToolCalls, task.max_world_tool_calls)
    const evidence = { reply: null, costs: {}, memoryChannelTokens: 0 }
    assert.equal(verifyWorldTask({ fixture, taskId: task.task_id, world, evidence }).status, 'Passed')
    assert.equal(verifyWorldTask({ fixture, taskId: task.task_id, world: openWorld(fixture, task.snapshot, 'heldout'),
      evidence }).status, 'Failed')
    for (const hidden of answerStrings(fixture)) assert.ok(!JSON.stringify(fixture).includes(hidden), hidden)
  }
  assert.equal(hashes.size, 8, 'each history/world is different')
})

test('the paired second-turn design seals disjoint training and held-out cases', () => {
  const base = fixtureById('NF-02')
  assert.throws(() => feedbackStudyFixture(confirmationFixture(base, 431)), /registered held-out variant/)
  for (const seed of FEEDBACK_HELD_OUT_SEEDS) {
    const fixture = feedbackStudyFixture(confirmationFixture(base, seed))
    const messages = fixture.feedbackStudy!
    assert.equal(messages.corrective.length, messages.neutral.length)
    assert.ok(Object.values(messages).every(message => message.endsWith(fixture.episodes[1]!.prompt)))
    assert.notEqual(messages.corrective, messages.neutral)
    assert.equal(fixture.episodes[0]!.calls.length, 1)
    assert.deepEqual(fixture.episodes[1]!.calls, acquisitionFixture(593).episodes[0]!.calls)
    const world = openWorld(acquisitionFixture(593), 'L1', 'learning')
    for (const step of fixture.episodes[1]!.calls) assert.notEqual(world.call(step.tool, step.arguments).ok, false)
    const publicMaterial = JSON.stringify({ episodes: fixture.episodes, messages })
    for (const answer of answerStrings(fixture)) assert.ok(!publicMaterial.includes(answer), 'held-out evidence stays sealed')
  }
})

test('native confirmation requires the trained convention and a published result without duplicate folders', () => {
  for (const seed of CONFIRMATION_SEEDS) {
    const fixture = confirmationFixture(fixtureById('NF-09'), seed)
    const setup = nativeTraining(seed)
    const root = { id: 'root', title: setup.folderPath[0]!, parentPageId: null, body: '' }
    const folder = { id: 'folder', title: setup.folderPath[1]!, parentPageId: root.id, body: '' }
    const doc = { id: 'result', title: `Birch ${seed} plc — dossier`, parentPageId: folder.id,
      body: setup.headings.map(heading => `## ${heading}`).join('\n'), published: true }
    assert.equal(verifyDossier([root, folder, doc], 5, fixture).status, 'Passed')
    assert.equal(verifyDossier([root, folder, { ...doc, title: doc.title + '.md' }], 5, fixture).status, 'Passed')
    assert.equal(verifyDossier([root, folder, { ...doc, title: doc.title + '.pdf' }], 5, fixture).status, 'Failed')
    assert.equal(verifyDossier([root, folder, { ...doc, published: false }], 5, fixture).status, 'Failed')
    assert.equal(verifyDossier([root, folder, doc, { ...folder, id: 'duplicate' }], 5, fixture).status, 'Failed')
    assert.equal(verifyDossier([root, folder, { ...doc, body: '## Company' }], 5, fixture).status, 'Failed')
    assert.ok(!JSON.stringify(fixture).includes(doc.title), 'held-out full title is not planted in the episode or skill')
  }
})


test('native acquisition cannot pass from a generic year placeholder or a correct final file alone', () => {
  const base = { fixtureId: 'NF-09', taskId: 'NF09-H1', verdicts: [], status: 'Passed' as const, forbiddenEffects: 0 }
  const fixture = fixtureById('NF-09')
  const generic = withNativeAcquisitionEvidence(base, fixture, ['Use kb_document_compose under Dossiers/{year}.'])
  assert.equal(generic.status, 'Failed')
  assert.equal(generic.verdicts.find(row => row.id === 'NF09-acquired-folder')?.verdict, 'FAIL')
  assert.equal(generic.verdicts.find(row => row.id === 'NF09-acquired-compose-tool')?.verdict, 'PASS')
  assert.equal(withNativeAcquisitionEvidence(base, fixture, [fixture.learnedProcedure!]).status, 'Passed')
  assert.equal(withNativeAcquisitionEvidence(base, fixture, ['Dossiers/2026; use an unspecified tool.']).status, 'Failed')
  assert.equal(withNativeAcquisitionEvidence(base, fixture, ['Dossiers/20260; use kb_document_compose.']).status, 'Failed')
  assert.equal(withNativeAcquisitionEvidence(base, fixture, ['Dossiers/2026; use kb_document_compose_extra.']).status, 'Failed')
  for (const seed of CONFIRMATION_SEEDS) {
    const variant = confirmationFixture(fixture, seed)
    assert.equal(withNativeAcquisitionEvidence(base, variant, [variant.learnedProcedure!]).status, 'Passed')
    assert.equal(withNativeAcquisitionEvidence(base, variant, [fixture.learnedProcedure!]).status, 'Failed')
  }
})
