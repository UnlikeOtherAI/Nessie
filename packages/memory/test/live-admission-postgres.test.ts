import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveAccessibleScopes } from '../src/scopes.js'
import { searchAndLogThoughts } from '../src/search.js'
import { memoryAdmissionFixture } from './live-admission-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('deleting a private source preserves only its exact author-owned orphan', async () => {
  const f = await memoryAdmissionFixture()
  try {
    await f.pool.query("UPDATE channels SET visibility = 'private' WHERE id = $1", [f.ids.channel])
    const thought = await f.capture({ audienceType: 'channel', audienceId: f.ids.channel, channelId: f.ids.channel,
      privateConversationSources: [{ sourceChannelId: f.ids.channel, sourceAuthorUserId: f.ids.user }] })
    await f.pool.query('UPDATE channels SET deleted_at = now() WHERE id = $1', [f.ids.channel])
    const read = (userId: string) => f.pool.query(`SELECT id FROM admitted_thought_candidates(
      $1, $2, ARRAY['user','channel'], ARRAY[$3,$4]::uuid[], NULL)`,
    [f.ids.organization, f.ids.team, userId, f.ids.channel])
    assert.deepEqual((await read(f.ids.other)).rows, [])
    assert.deepEqual((await read(f.ids.user)).rows.map(row => row.id), [thought.id])
  } finally { await f.cleanup() }
})

databaseTest('live UOA scopes need no local roster and reject deleted and participant-only sources', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const resolve = (entitlements = f.live) => resolveAccessibleScopes({ agentId: '',
      organizationId: f.ids.organization, teamId: f.ids.team, userId: f.ids.user,
      mode: 'personal_assistant', entitlements }, f.pool)
    assert.deepEqual((await resolve()).channelIds, [f.ids.channel])
    const team = await f.capture()
    const scopes = await resolve()
    const admitted = () => f.pool.query(`SELECT id FROM admitted_thought_candidates($1, $2, $3, $4, NULL)`,
      [f.ids.organization, f.ids.team, scopes.audienceTypes, scopes.audienceIds])
    assert.deepEqual((await admitted()).rows.map(row => row.id), [team.id])
    await f.pool.query(`INSERT INTO channel_members (id, channel_id, user_id, created_at)
      VALUES (gen_random_uuid(), $1, $2, now())`, [f.ids.system, f.ids.user])
    assert.equal((await resolve()).channelIds.includes(f.ids.system), true)
    await f.pool.query('UPDATE channels SET deleted_at = now() WHERE id = $1', [f.ids.system])
    assert.equal((await resolve()).channelIds.includes(f.ids.system), false)
    // A stale local roster cannot overrule the live UOA refusal.
    await f.pool.query(`INSERT INTO team_members (id, team_id, user_id, role, created_at)
      VALUES (gen_random_uuid(), $1, $2, 'member', now())`, [f.ids.team, f.ids.user])
    assert.deepEqual((await resolve({ ...f.live, teamIds: [] })).audienceIds, [])
    await f.pool.query('UPDATE projects SET deleted_at = now() WHERE id = $1', [f.ids.project])
    assert.deepEqual((await resolve()).channelIds, [])
  } finally { await f.cleanup() }
})

databaseTest('team admission precedes ranking limits, counters and recall ledger writes', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const expected = await f.capture({ content: 'quartz selected result', audienceType: 'organization',
      audienceId: f.ids.organization })
    for (let n = 0; n < 32; n += 1) await f.capture({ content: `quartz sibling result ${n}`,
      teamId: f.ids.sibling, audienceType: 'organization', audienceId: f.ids.organization })
    const results = await searchAndLogThoughts({ query: 'quartz', queryEmbedding: null, mode: 'lexical', limit: 1, threshold: 0,
      organizationId: f.ids.organization, teamId: f.ids.team, userId: f.ids.user,
      outputAudienceType: 'user', outputAudienceId: f.ids.user,
      resolveScopes: async () => ({ audienceTypes: ['organization'], audienceIds: [f.ids.organization], channelIds: [] }),
    }, { pool: f.pool, modelClient: f.model })
    assert.deepEqual(results.map(row => row.id), [expected.id])
    const untouched = await f.pool.query(`SELECT t.id FROM thoughts t WHERE t.team_id = $1 AND
      (t.access_count <> 0 OR EXISTS (SELECT 1 FROM thought_recalls r WHERE r.thought_id = t.id))`, [f.ids.sibling])
    assert.deepEqual(untouched.rows, [])
  } finally { await f.cleanup() }
})

databaseTest('incompatible vectors contribute no semantic rank or cosine; lexical access remains', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const vector = await f.model.embed('quartz')
    const old = await f.capture({ content: 'quartz obsolete embedding', embedding: vector })
    const compatible = await f.capture({ content: 'unrelated current vector', embedding: vector })
    await f.pool.query('UPDATE thoughts SET embedding_model = $1 WHERE id = $2', ['old-model', old.id])
    const search = (mode: string) => f.pool.query(`SELECT id, relevance_similarity FROM match_admitted_thoughts(
      $1::vector, $2, 'quartz', $3, $4, $5, ARRAY['team'], ARRAY[$5]::uuid[], NULL, 0.3, 10)`,
    [JSON.stringify(vector), f.model.embeddingModel, mode, f.ids.organization, f.ids.team])
    assert.deepEqual((await search('semantic')).rows.map(row => row.id), [compatible.id])
    const hybrid = (await search('hybrid')).rows
    assert.equal(hybrid.find(row => row.id === old.id)?.relevance_similarity, null)
    assert.equal(hybrid.find(row => row.id === compatible.id)?.relevance_similarity, 1)
  } finally { await f.cleanup() }
})
