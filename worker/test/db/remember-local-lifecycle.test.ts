import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { RememberCardEntry, RememberDescriptor } from '@nessie/schemas'
import { memoryAdmissionFixture } from '../../../packages/memory/test/live-admission-fixture.js'
import { placeLearnedRecall } from '../../src/run/execute/learned-placement.js'
import { buildLearnedContext, type LearnedRecall } from '../../src/run/learned-memory.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('remote card and discover successes cannot revive locally retired or quarantined thoughts', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const thought = await f.capture({ audienceType: 'user', audienceId: f.ids.user,
      metadata: { card_slot: 'tone' }, content: 'LOCAL_LIFECYCLE_SENTINEL' })
    const entry: RememberCardEntry = { agentSpecific: false, recordId: `nessie-thought:${thought.id}`,
      revisionId: 'remote-revision', role: 'preference', slot: null,
      sources: [], text: 'LOCAL_LIFECYCLE_SENTINEL' }
    const descriptor: RememberDescriptor = { recordId: entry.recordId, revisionId: entry.revisionId,
      descriptor: entry.text, applicability: 'always', role: 'preference', state: 'active', teamId: f.ids.team,
      cohort: { organizationId: f.ids.organization, teamId: f.ids.team, scope: 'personal', subject: f.ids.user,
        agentId: null } }
    // The remote service keeps returning the same successful revision throughout a forget-only outage.
    const remote: LearnedRecall = { entries: [entry], slots: [{ ...entry, slot: 'tone' }],
      descriptors: [descriptor], scopes: [], unavailable: false }
    const place = () => placeLearnedRecall(f.pool, remote, { admit: () => true, agentId: randomUUID(),
      organizationId: f.ids.organization, teamId: f.ids.team, userId: f.ids.user, requested: true,
      scopes: { audienceTypes: ['user'], audienceIds: [f.ids.user] } })
    assert.equal((await place()).learned.slots.length, 1)
    for (const update of ["deleted_at = now()", "metadata = metadata || '{\"remember_pending_failure\":\"forget\"}'",
      "metadata = metadata || '{\"suppressed\":true}'", "metadata = metadata || '{\"learning\":{\"state\":\"superseded\"}}'"]) {
      await f.pool.query(`UPDATE thoughts SET deleted_at = NULL, metadata = '{"card_slot":"tone"}' WHERE id = $1`,
        [thought.id])
      await f.pool.query(`UPDATE thoughts SET ${update} WHERE id = $1`, [thought.id])
      const placed = await place()
      assert.deepEqual([placed.learned.entries, placed.learned.slots, placed.learned.descriptors], [[], [], []])
      assert.equal(buildLearnedContext(placed.learned), null)
    }
  } finally { await f.cleanup() }
})
