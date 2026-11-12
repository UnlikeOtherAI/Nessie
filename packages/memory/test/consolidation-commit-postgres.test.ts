import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Pool } from 'pg'
import { commitConsolidatedMemory } from '../src/consolidation-commit.js'
import { memoryAdmissionFixture } from './live-admission-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('replacement rolls back after successor insertion and retries every predecessor idempotently', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const predecessors = await Promise.all([f.capture(), f.capture()])
    const input: Parameters<typeof commitConsolidatedMemory>[1] = {
      runId: randomUUID(), capture: { content: 'The corrected answer',
        organizationId: f.ids.organization, teamId: f.ids.team, audienceType: 'team', audienceId: f.ids.team,
        ownerId: f.ids.user, ownerType: 'user', embedding: null, skipExtraction: true },
      merge: { organizationId: f.ids.organization, teamId: f.ids.team, audienceType: 'team', audienceId: f.ids.team,
        about: null, cardSlot: null, embedding: null, embeddingModel: f.model.embeddingModel,
        kind: 'knowledge', supersedes: predecessors.map(row => row.id) },
    }
    let inserted = false
    const failingPool = { connect: async () => {
      const client = await f.pool.connect()
      return { release: () => client.release(), query: async (sql: string, values?: unknown[]) => {
        if (sql.includes('INSERT INTO thought_audit_logs')) throw new Error('injected after successor insertion')
        const result = await client.query(sql, values)
        if (sql.includes('INSERT INTO thoughts')) inserted = true
        return result
      } }
    } } as unknown as Pool
    await assert.rejects(commitConsolidatedMemory({ pool: failingPool, modelClient: f.model }, input), /injected/)
    assert.equal(inserted, true)
    const active = () => f.pool.query(`SELECT id FROM thoughts WHERE organization_id = $1 AND deleted_at IS NULL`,
      [f.ids.organization])
    assert.equal((await active()).rows.length, 2, 'the failed transaction did not publish the successor')
    const committed = await commitConsolidatedMemory({ pool: f.pool, modelClient: f.model }, input)
    assert.equal(committed.superseded, 2)
    assert.deepEqual((await active()).rows.map(row => row.id), [committed.thought!.id])
    const history = await f.pool.query(`SELECT metadata->>'superseded_by' AS successor FROM thoughts
      WHERE id = ANY($1::uuid[])`, [predecessors.map(row => row.id)])
    assert.deepEqual(history.rows.map(row => row.successor), [committed.thought!.id, committed.thought!.id])
    const retry = await commitConsolidatedMemory({ pool: f.pool, modelClient: f.model }, input)
    assert.equal(retry.superseded, 0)
    assert.equal((await active()).rows.length, 1)
  } finally { await f.cleanup() }
})

databaseTest('an existing successor still retires predecessors and concurrent slot corrections serialize', async () => {
  const f = await memoryAdmissionFixture()
  try {
    const old = await f.capture({ audienceType: 'user', audienceId: f.ids.user,
      metadata: { card_slot: 'form_of_address' } })
    const existing = await f.capture({ audienceType: 'user', audienceId: f.ids.user, content: 'Already inserted',
      metadata: { card_slot: 'form_of_address' } })
    const write = (content: string, supersedes: string[] = []) => commitConsolidatedMemory(
      { pool: f.pool, modelClient: f.model }, { runId: randomUUID(),
        capture: { content, organizationId: f.ids.organization, teamId: f.ids.team, ownerId: f.ids.user,
          ownerType: 'user', audienceType: 'user', audienceId: f.ids.user, embedding: null, skipExtraction: true,
          metadata: { card_slot: 'form_of_address' } },
        merge: { organizationId: f.ids.organization, teamId: f.ids.team, audienceType: 'user', audienceId: f.ids.user,
          about: null, cardSlot: 'form_of_address', embedding: null, embeddingModel: f.model.embeddingModel,
          kind: 'preference', supersedes },
      })
    const duplicate = await write('Already inserted', [old.id])
    assert.equal(duplicate.thought?.id, existing.id)
    assert.equal(duplicate.thought?.isDuplicate, true)
    assert.equal(duplicate.superseded, 1)
    await Promise.all([write('First correction', [existing.id]), write('Second correction', [existing.id])])
    const active = await f.pool.query(`SELECT id FROM thoughts WHERE organization_id = $1 AND deleted_at IS NULL`,
      [f.ids.organization])
    assert.equal(active.rows.length, 1)
  } finally { await f.cleanup() }
})
