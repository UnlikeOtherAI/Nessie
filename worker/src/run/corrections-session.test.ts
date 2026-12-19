import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'

import {
  enrichCodingSessionStartTask,
  loadSessionCorrectionsBlock,
} from './execute/session-corrections.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { dispatchSkillOrCorrectionTool } from './pa-tools/skills.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('corrections saved via builtin tool persist in memory and are injected on session start and coding_session_start', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  const ids = {
    agent: randomUUID(),
    channel: randomUUID(),
    org: randomUUID(),
    project: randomUUID(),
    team: randomUUID(),
    user: randomUUID(),
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, display_name, created_at, updated_at)
       VALUES ($1, $2, 'CTO User', now(), now())`,
      [ids.user, `sess-corr-${suffix}@example.test`],
    )
    await pool.query(
      `INSERT INTO organizations (id, name, created_at, updated_at)
       VALUES ($1, $2, now(), now())`,
      [ids.org, `sess-corr-org-${suffix}`],
    )
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, created_at, updated_at)
       VALUES ($1, 'Session Corr Project', $2, now(), now())`,
      [ids.project, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at)
       VALUES ($1, 'Session Corr Team', $2, now(), now())`,
      [ids.team, ids.project],
    )
    await pool.query(
      `INSERT INTO channels (id, label, slug, type, visibility, organization_id, project_id, team_id, created_at, updated_at)
       VALUES ($1, 'dev', 'dev', 'standard', 'public', $2, $3, $4, now(), now())`,
      [ids.channel, ids.org, ids.project, ids.team],
    )
    await pool.query(
      `INSERT INTO agents (id, name, role, organization_id, created_at, updated_at)
       VALUES ($1, 'CTO', 'engineering', $2, now(), now())`,
      [ids.agent, ids.org],
    )

    const ctx = {
      agentId: ids.agent,
      channel: {
        id: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        teamId: ids.team,
      },
      memoryCaptureConfig: { pool },
      run: {
        id: randomUUID(),
        interactive: true,
        originatingUserId: ids.user,
        threadId: randomUUID(),
      },
    } as unknown as BuiltinToolRuntimeContext

    // 1. Developer corrects the agent -> saved via correction_record
    const saved = await dispatchSkillOrCorrectionTool(
      'correction_record',
      {
        reason: 'We forgot to run headless Playwright before opening the PR.',
        rule: 'Always capture desktop and mobile Playwright screenshots for admin UI edits.',
        scope: 'project',
      },
      ctx,
    )
    assert.ok(saved?.success)
    const savedData = JSON.parse(saved.output) as { correction: { id: string } }
    const thoughtId = savedData.correction.id

    // 2. Next session starts (e.g. unattended ticket.work or fresh chat) -> retrieved automatically
    const sessionStart = await loadSessionCorrectionsBlock(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        requesterUserId: ids.user,
        sessionId: `run-${randomUUID()}`,
      },
      'implement admin skills page',
    )
    assert.equal(sessionStart.corrections.length, 1)
    assert.ok(sessionStart.block)
    assert.match(sessionStart.block, /Playwright screenshots/)

    // 3. coding_session_start enriches the coding task with the remembered correction
    const enriched = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        requesterUserId: ids.user,
        sessionId: `coding-${randomUUID()}`,
      },
      'Add the skills filter bar to admin/src/pages/admin/SkillsPage.tsx',
    )
    assert.match(enriched, /Add the skills filter bar/)
    assert.match(enriched, /Past corrections to remember/)
    assert.match(enriched, /Playwright screenshots/)

    // Calling enrichCodingSessionStartTask a second time is idempotent (no double-injection)
    const enrichedTwice = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
      },
      enriched,
    )
    assert.equal(enrichedTwice, enriched)

    // 4. Mark as recurred via correction_verify -> next session flags [RECURRED 1x]
    const verified = await dispatchSkillOrCorrectionTool(
      'correction_verify',
      {
        notes: 'Skipped mobile 390px screenshot in PR #88.',
        thoughtId,
        verdict: 'recurred',
      },
      ctx,
    )
    assert.ok(verified?.success)

    const nextSession = await loadSessionCorrectionsBlock(pool, {
      agentId: ids.agent,
      channelId: ids.channel,
      organizationId: ids.org,
      projectId: ids.project,
    })
    assert.ok(nextSession.block)
    assert.match(nextSession.block, /\[RECURRED 1x\]/)
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1::uuid', [ids.org])
    await pool.query('DELETE FROM users WHERE id = $1::uuid', [ids.user])
    await pool.end()
  }
})
