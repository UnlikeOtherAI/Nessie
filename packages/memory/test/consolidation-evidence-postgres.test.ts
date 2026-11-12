import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { loadLearningCaptureEvidence } from '../src/learning-evidence.js'
import { extractConsolidationCandidates } from '../src/consolidation-candidates.js'
import { decideMemoryMerge } from '../src/consolidation-filing.js'
import { memoryAdmissionFixture } from './live-admission-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('restricted recalled descriptors never enter consolidation alongside a public message tail', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const runId = randomUUID()
    const privateMemory = await f.capture({ content: 'PRIVATE_SENTINEL', audienceType: 'user', audienceId: f.ids.user })
    const safe = await f.capture({ content: 'Public fact' })
    const restricted = await f.capture({ content: 'SECOND_PRIVATE_SENTINEL', privateConversationSources: [
      { sourceChannelId: f.ids.system, sourceAuthorUserId: f.ids.user },
    ] })
    await f.pool.query(`INSERT INTO thought_recalls (id, thought_id, run_id, query_text, rank_position)
      SELECT gen_random_uuid(), id, $1, 'requested private search', 1 FROM thoughts WHERE id = ANY($2::uuid[])`,
    [runId, [privateMemory.id, safe.id, restricted.id]])
    const evidence = await loadLearningCaptureEvidence(f.pool, runId,
      { organizationId: f.ids.organization, teamId: f.ids.team })
    assert.deepEqual(evidence.existing.map(row => row.id), [safe.id])
    const messageId = randomUUID()
    const candidates = await extractConsolidationCandidates({ evidence, classify: true,
      messages: [{ id: messageId, role: 'user', content: 'A public room message.' }],
      extract: async input => {
        assert.doesNotMatch(JSON.stringify(input), /PRIVATE_SENTINEL/)
        return { candidates: [{ content: input.existing![0]!.descriptor, importance: 0.5,
          kind: 'knowledge', sourceMessageIds: [messageId] }] }
      },
    })
    assert.equal(candidates[0]?.content, 'Public fact')
  } finally { await f.cleanup() }
})

databaseTest('a shared consolidation cannot merge into another agent private memory', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const vector = await f.model.embed('same')
    const privateId = randomUUID()
    await f.capture({ content: 'Agent private canary', embedding: vector, privateToAgentId: privateId })
    const merge = await decideMemoryMerge(f.pool, { organizationId: f.ids.organization, teamId: f.ids.team,
      audienceType: 'team', audienceId: f.ids.team, embedding: vector, embeddingModel: f.model.embeddingModel,
      cardSlot: null, kind: 'knowledge', about: null })
    assert.deepEqual(merge, { action: 'insert' })
  } finally { await f.cleanup() }
})
