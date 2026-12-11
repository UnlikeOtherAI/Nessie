import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { retrieveRunRecall } from '../../src/run/execute/memory.js'
import { askerPayload, devRoom, roomRun, vector, withSeed } from './memory-gating-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Run setup stamps the run's sources only with the memories its block holds
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §5; evals
 * DC-H5). The search takes five memories about the question, each too long
 * for a small block to hold them all; the ones the budget leaves out never
 * reach the model, so they are no provenance of the run.
 */
runDatabaseTest('recall stamps the run with the memories its block keeps, and no others', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    for (let index = 0; index < 6; index += 1) {
      const id = randomUUID()
      await pool.query(
        `INSERT INTO thoughts (
           id, content, content_hash, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
           project_id, team_id, visibility, sensitivity_tier, importance, metadata, embedding_model, dims,
           created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4::vector, $5, 'agent'::"ThoughtOwnerType", 'channel'::"ThoughtAudienceType", $6, $7, $8,
           $9, 'channel'::"ThoughtVisibility", 'normal', 0.6, '{"kind":"knowledge"}'::jsonb, 'test-embedding', $10,
           now(), now()
         )`,
        [id, `Spend note ${index}: ${'detail '.repeat(120)}`, `hash-${id}`, `[${vector().join(',')}]`, s.agentId,
          s.devRoomId, s.organizationId, s.projectId, s.teamId, EMBEDDING_DIMENSIONS],
      )
    }
    const sink = createConsumedSourceSink()
    const context = roomRun(s, devRoom(s), sink)
    const recalled = await retrieveRunRecall(
      { prisma, searchConfig: { modelClient: { embed: async () => vector(), embeddingModel: 'test-embedding' },
        pool } } as never,
      { ...context, run: { ...context.run, modelContextWindowTokens: 16_000 } } as never,
      await askerPayload(prisma, s, s.devId) as never,
      'spend',
      { kind: 'local', organizationId: s.organizationId, userId: s.devId },
    )
    const kept = recalled.memories.map((memory) => memory.id)
    // The block held some of what the search took (the seed's own memories about spend included), not all of it.
    assert.ok(kept.length > 0, 'the matched allow: a small block still holds a memory')
    assert.ok(kept.length < 5, `the budget must leave some out to test anything (kept ${kept.length})`)
    const stamped = (sink.admittedVersions?.() ?? []).filter((source) => source.kind === 'thought')
      .map((source) => source.id)
    assert.deepEqual([...stamped].sort(), [...kept].sort())
  })
})
