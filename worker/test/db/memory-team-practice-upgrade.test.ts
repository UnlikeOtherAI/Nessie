import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { runDatabaseTest } from './support.js'

const migration = (name: string) => readFile(
  new URL(`../../../api/prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8')

runDatabaseTest('the ownership migration preserves colliding receipts and closes unverified work', async () => {
  // Run the three real migrations in a private namespace. Neither migrations
  // nor fixture queries can resolve any tables or functions in public.
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  const schema = 'practice_' + randomUUID().replaceAll('-', '')
  await db.connect()
  try {
    await db.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`)
    await db.query(`CREATE TABLE runs (id uuid PRIMARY KEY);
      CREATE TABLE queue_jobs (topic text, status text, idempotency_key text)`)
    await db.query(await migration('20261216010000_team_practice_review'))
    await db.query(await migration('20261216020000_team_practice_recovery'))
    const [run, waiting, done] = [randomUUID(), randomUUID(), randomUUID()] as const
    const team = randomUUID()
    const other = randomUUID()
    await db.query('INSERT INTO runs VALUES ($1), ($2), ($3)', [run, waiting, done])
    await db.query(`INSERT INTO queue_jobs VALUES ('memory.run.consolidate','done',$1)`,
      ['memory-run-consolidate:' + done])
    const add = (title: string, decision: string, teamId = team, runId: string = run,
      slot = 'automatic:' + randomUUID()) => db.query(`INSERT INTO team_practice_reviews
      (id, run_id, team_id, agent_id, requester_id, slot, attempt, kind, draft, evidence, version, decision,
       thought_id, claimed_at, approved_binding, reason)
      VALUES (gen_random_uuid(),$1,$2,gen_random_uuid(),gen_random_uuid(),$3,0,'example',
        jsonb_build_object('title',$4::text,'applicability','Forms','body','Confirm.','examples','[]'::jsonb),
        jsonb_build_object('message',$3::text),$3,$5,
        CASE WHEN $5 = 'share' THEN gen_random_uuid() END,
        CASE WHEN $5 IN ('checking','revise') THEN now() END,
        CASE WHEN $5 = 'approved' THEN 'old binding' END,
        CASE WHEN $5 = 'private' THEN 'declined' END)`, [runId, teamId, slot, title, decision])
    await add('Retry', 'private')
    await add('retry\u200B', 'private')
    await add('Retry', 'private', other)
    await add('Verify', 'share')
    await add('VERIFY\u200D', 'share')
    await add('verify', 'private')
    await add('In progress', 'checking')
    await add('Approved', 'approved')
    await add('Interrupted', 'revise')
    await add('Unassessed', 'pending', team, waiting, 'explicit:waiting')
    const receipts = () => db.query(`SELECT id, run_id, team_id, agent_id, requester_id, slot, attempt, kind,
      draft, version, evidence, thought_id, decision, reason FROM team_practice_reviews
      WHERE decision IN ('private','share') AND reason IS DISTINCT FROM 'legacy_source_unverified' ORDER BY id`)
    const original = (await receipts()).rows
    assert.equal(original.length, 6)
    await db.query(await migration('20261216030000_team_practice_review_ownership'))
    assert.deepEqual((await receipts()).rows, original)
    assert.equal((await db.query('SELECT practice_normal($1) AS folded', ['A\u1680B'])).rows[0].folded, 'a b')
    const groups = await db.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE legacy_duplicate_of IS NULL)::int AS holders,
      count(thought_id) FILTER (WHERE legacy_duplicate_of IS NULL)::int AS published
      FROM team_practice_reviews WHERE decision IN ('private','share')
        AND reason IS DISTINCT FROM 'legacy_source_unverified'
      GROUP BY team_id, practice_resubmission_key(draft) ORDER BY total`)
    assert.deepEqual(groups.rows, [
      { total: 1, holders: 1, published: 0 },
      { total: 2, holders: 1, published: 0 },
      { total: 3, holders: 1, published: 1 },
    ])
    const retired = await db.query(`SELECT id FROM team_practice_reviews WHERE decision = 'private'
      AND reason = 'legacy_source_unverified' AND claimed_at IS NULL AND claim_owner IS NULL`)
    assert.equal(retired.rowCount, 3)
    const claimed = await db.query('SELECT id FROM runs WHERE memory_consolidation_started_at IS NOT NULL')
    assert.deepEqual(claimed.rows.map(row => row.id).sort(), [run, done].sort())
    assert.equal((await db.query(`SELECT id FROM team_practice_reviews WHERE decision = 'pending'
      AND expires_at = created_at + interval '24 hours'`)).rowCount, 1)
    await assert.rejects(add('RETRY', 'pending'), { code: '23505', constraint: 'team_practice_resubmission' })
    await assert.rejects(add('verify\u2060', 'pending'), { code: '23505', constraint: 'team_practice_resubmission' })
    await add('Another method', 'pending')
    await assert.rejects(db.query(`UPDATE team_practice_reviews SET legacy_duplicate_of = gen_random_uuid()
      WHERE decision = 'pending'`), { code: '23514', constraint: 'team_practice_legacy_duplicate' })
    await assert.rejects(db.query(`UPDATE team_practice_reviews SET claimed_at = now()
      WHERE decision = 'pending'`), { code: '23514', constraint: 'team_practice_claim' })
  } finally {
    try {
      await db.query('ROLLBACK')
      await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    } finally { await db.end() }
  }
})
