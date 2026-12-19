import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'

import {
  formatCorrectionsBlock,
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
} from '../src/corrections.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('formatCorrectionsBlock returns null for empty input and enforces compact budget', () => {
  assert.equal(formatCorrectionsBlock([]), null)

  const longItems = Array.from({ length: 8 }, (_, idx) => ({
    checkedCount: idx,
    cleanStreak: 0,
    createdAt: new Date().toISOString(),
    id: randomUUID(),
    importance: 0.9,
    lastNotes: null,
    reason: null,
    recurrenceCount: idx === 0 ? 2 : 0,
    rule: `Correction #${idx + 1}: ${'Always run migrations against staging before merging to main. '.repeat(6)}`,
    scope: 'project' as const,
    status: (idx === 0 ? 'regressed' : 'active') as 'regressed' | 'active',
  }))

  const block = formatCorrectionsBlock(longItems)
  assert.ok(block)
  assert.ok(block.length <= 1200, `Expected <= 1200 chars, got ${block.length}`)
  assert.match(block, /\[RECURRED 2x\]/)
})

runDatabaseTest('corrections persist, deduplicate, exclude DM-tainted thoughts, rank regressed first, and verify', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  const ids = {
    agent: randomUUID(),
    channel: randomUUID(),
    org: randomUUID(),
    project: randomUUID(),
    session: `run-${randomUUID()}`,
    team: randomUUID(),
    user: randomUUID(),
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, display_name, created_at, updated_at)
       VALUES ($1, $2, 'Dev', now(), now())`,
      [ids.user, `corr-${suffix}@example.test`],
    )
    await pool.query(
      `INSERT INTO organizations (id, name, created_at, updated_at)
       VALUES ($1, $2, now(), now())`,
      [ids.org, `corr-org-${suffix}`],
    )
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, created_at, updated_at)
       VALUES ($1, 'Corr Project', $2, now(), now())`,
      [ids.project, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at)
       VALUES ($1, 'Corr Team', $2, now(), now())`,
      [ids.team, ids.project],
    )
    await pool.query(
      `INSERT INTO channels (id, label, slug, type, visibility, organization_id, project_id, team_id, created_at, updated_at)
       VALUES ($1, 'corr-private', 'corr-private', 'standard', 'private', $2, $3, $4, now(), now())`,
      [ids.channel, ids.org, ids.project, ids.team],
    )
    await pool.query(
      `INSERT INTO agents (id, name, role, organization_id, created_at, updated_at)
       VALUES ($1, 'CTO', 'engineering', $2, now(), now())`,
      [ids.agent, ids.org],
    )

    // 1. Record a project correction and verify deduplication
    const first = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.project,
      reason: 'Unset DATABASE_URL silently skips Postgres suites.',
      rule: 'Always run pnpm test with DATABASE_URL exported before reporting green.',
      scope: 'project',
    }, pool)
    assert.equal(first.isDuplicate, false)
    assert.equal(first.correction.status, 'active')

    const dup = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.project,
      rule: 'Always run pnpm test with DATABASE_URL exported before reporting green.',
      scope: 'project',
    }, pool)
    assert.equal(dup.isDuplicate, true)
    assert.equal(dup.correction.id, first.correction.id)

    // 2. Record a second org-wide correction
    const second = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      rule: 'Never merge a PR without an independent code review pass.',
      scope: 'organization',
    }, pool)

    // 3. Seed a DM-tainted correction thought with thought_disclosure_sources — MUST NEVER leak!
    const taintedId = randomUUID()
    await pool.query(
      `INSERT INTO thoughts (
         id, content, content_hash, owner_id, owner_type,
         audience_type, audience_id, organization_id, project_id,
         visibility, sensitivity_tier, memory_type, memory_category,
         importance, metadata, created_at, updated_at
       ) VALUES (
         $1::uuid, 'SECRET DM CORRECTION THAT MUST NOT LEAK', 'tainted-hash', $4, 'agent'::"ThoughtOwnerType",
         'project'::"ThoughtAudienceType", $3::uuid, $2::uuid, $3::uuid,
         'project'::"ThoughtVisibility", 'normal'::"SensitivityTier",
         'procedural'::"ThoughtMemoryType", 'constraint'::"ThoughtMemoryCategory",
         0.99, '{"correction": true, "status": "active"}'::jsonb, now(), now()
       )`,
      [taintedId, ids.org, ids.project, ids.agent],
    )
    await pool.query(
      `INSERT INTO thought_disclosure_sources (id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, now())`,
      [randomUUID(), taintedId, ids.org, ids.channel, ids.user],
    )

    // 4. Mark second correction as recurred -> must rank BEFORE first!
    const regressed = await recordCorrectionVerification({
      actorId: ids.agent,
      actorType: 'agent',
      notes: 'CTO merged PR #42 without review pass.',
      organizationId: ids.org,
      thoughtId: second.correction.id,
      verdict: 'recurred',
    }, pool)
    assert.equal(regressed.status, 'regressed')
    assert.equal(regressed.recurrenceCount, 1)
    assert.equal(regressed.cleanStreak, 0)

    // 5. Retrieve active corrections at session start and log recalls
    const recalled = await listActiveCorrections({
      agentId: ids.agent,
      channelId: ids.channel,
      limit: 5,
      logRecall: {
        outputAudienceId: ids.project,
        outputAudienceType: 'project',
        requesterUserId: ids.user,
        sessionId: ids.session,
      },
      organizationId: ids.org,
      projectId: ids.project,
    }, pool)

    assert.equal(recalled.length, 2, 'DM-tainted correction must be excluded')
    assert.equal(recalled[0]?.id, second.correction.id, 'Regressed correction must rank first')
    assert.equal(recalled[0]?.status, 'regressed')
    assert.equal(recalled[1]?.id, first.correction.id)

    // Verify ThoughtRecall was written with was_injected = true
    const recallRows = await pool.query<{ was_injected: boolean }>(
      `SELECT was_injected FROM thought_recalls WHERE session_id = $1`,
      [ids.session],
    )
    assert.equal(recallRows.rows.length, 2)
    assert.ok(recallRows.rows.every((r) => r.was_injected === true))

    // 6. Verify 3 consecutive `kept` checks graduate a correction to `verified`
    for (let i = 1; i <= 3; i++) {
      const check = await recordCorrectionVerification({
        actorId: ids.agent,
        actorType: 'agent',
        organizationId: ids.org,
        thoughtId: first.correction.id,
        verdict: 'kept',
      }, pool)
      assert.equal(check.cleanStreak, i)
      assert.equal(check.status, i >= 3 ? 'verified' : 'active')
    }

    const reasoningOutcome = await pool.query<{ outcome: string | null }>(
      `SELECT outcome::text FROM thought_reasonings
       WHERE thought_id = $1::uuid AND reasoning_type = 'correction'`,
      [first.correction.id],
    )
    assert.equal(reasoningOutcome.rows[0]?.outcome, 'successful')
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1::uuid', [ids.org])
    await pool.query('DELETE FROM users WHERE id = $1::uuid', [ids.user])
    await pool.end()
  }
})
