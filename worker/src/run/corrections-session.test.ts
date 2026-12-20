import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'

import {
  enrichCodingSessionStartTask,
  loadSessionCorrectionsBlock,
  prepareEnrichedCodingSessionStartTask,
} from './execute/session-corrections.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { dispatchCorrectionTool } from './pa-tools/corrections.js'
import { isRetroRunAdmissibleForChannel, summarizeRetroRunTraces } from './pa-tools/retro-traces.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('summarizeRetroRunTraces surfaces tool hotspots, wheel-spinning runs, and before/after inflection metrics', () => {
  const summary = summarizeRetroRunTraces(
    [
      {
        createdAt: '2026-12-10T10:00:00.000Z',
        id: 'run-old-1',
        status: 'failed',
        ticketWorkId: 'tw-1',
        toolCalls: [
          {
            durationMs: 120,
            id: 'tc-1',
            inputSummary: 'dev_t3_readiness',
            outputPreview: 'ticket_run_unsupported',
            startedAt: '2026-12-10T10:00:01.000Z',
            success: false,
            toolName: 'dev_t3_readiness',
          },
          {
            durationMs: 110,
            id: 'tc-2',
            inputSummary: 'dev_t3_readiness',
            outputPreview: 'ticket_run_unsupported',
            startedAt: '2026-12-10T10:00:02.000Z',
            success: false,
            toolName: 'dev_t3_readiness',
          },
        ],
      },
      {
        createdAt: '2026-12-16T10:00:00.000Z',
        id: 'run-new-1',
        status: 'cancelled',
        ticketWorkId: 'tw-2',
        toolCalls: Array.from({ length: 22 }, (_, i) => ({
          durationMs: 90,
          id: `tc-ok-${i}`,
          inputSummary: 'ticket_read',
          outputPreview: 'ok',
          startedAt: `2026-12-16T10:00:${String(i).padStart(2, '0')}.000Z`,
          success: true,
          toolName: 'ticket_read',
        })),
      },
    ],
    '2026-12-15T00:00:00.000Z',
  )

  assert.equal(summary.metrics.runCount, 2)
  assert.equal(summary.metrics.failedRunCount, 1, 'cancelled runs must not inflate failedRunCount')
  assert.equal(summary.toolErrorHotspots.length, 1)
  assert.equal(summary.toolErrorHotspots[0]?.toolName, 'dev_t3_readiness')
  assert.equal(summary.toolErrorHotspots[0]?.sampleRunId, 'run-old-1')
  assert.equal(summary.toolErrorHotspots[0]?.sampleToolCallId, 'tc-1')
  assert.equal(summary.wheelSpinningRuns.length, 1, '22 successful calls must not be flagged as wheel-spinning')
  assert.equal(summary.wheelSpinningRuns[0]?.consecutiveFailCount, 2)
  assert.ok(summary.inflectionComparison)
  assert.equal(summary.inflectionComparison.before.toolErrorRate, 1)
  assert.equal(summary.inflectionComparison.after.toolErrorRate, 0)

  // Positive containment check rejects email, user, team, other project, and DM-sourced trigger messages
  const dest = { channelId: 'ch-1', isSharedProjectChannel: true, projectId: 'proj-1' }
  assert.equal(isRetroRunAdmissibleForChannel({ basisScopes: [{ scopeId: 'proj-1', scopeType: 'project' }] }, dest), true)
  assert.equal(isRetroRunAdmissibleForChannel({ basisScopes: [{ scopeId: 'mb-1', scopeType: 'email' }] }, dest), false)
  assert.equal(isRetroRunAdmissibleForChannel({ basisScopes: [{ scopeId: 'team-1', scopeType: 'team' }] }, dest), false)
  assert.equal(
    isRetroRunAdmissibleForChannel(
      { basisScopes: [], triggerMessage: { basisScopes: [], disclosureSources: [{ sourceChannelId: 'dm-1' }] } },
      { channelId: 'ch-1', isSharedProjectChannel: false, projectId: null },
    ),
    false,
  )
})

runDatabaseTest('correction tools enforce private-channel refusal, strict scope, injection, verify, and retire', async () => {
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
    await pool.query(`UPDATE projects SET team_id = $1 WHERE id = $2`, [ids.team, ids.project])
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

    const makeCtx = (overrides: Partial<{
      dmKey: string | null
      projectId: string | null
      visibility: 'public' | 'private'
      withPrivateSource: boolean
    }> = {}) => {
      const sink = createConsumedSourceSink()
      if (overrides.withPrivateSource) {
        sink.addPrivateConversationSource({ sourceAuthorUserId: ids.user, sourceChannelId: ids.channel })
      }
      return {
        actorContext: { tenant: { organizationId: ids.org, teamId: ids.team } },
        agentId: ids.agent,
        channel: {
          dmKey: overrides.dmKey ?? null,
          id: ids.channel,
          organizationId: ids.org,
          owningTeamId: ids.team,
          projectId: overrides.projectId === undefined ? ids.project : overrides.projectId,
          teamId: ids.team,
        },
        runContext: {
          channel: { visibility: overrides.visibility ?? 'public' },
        },
        consumedSources: sink,
        memoryCaptureConfig: { pool },
        run: {
          id: randomUUID(),
          interactive: true,
          originatingUserId: ids.user,
          threadId: randomUUID(),
        },
      } as unknown as BuiltinToolRuntimeContext
    }

    // Refuses private DM channel
    const dmDenied = await dispatchCorrectionTool(
      'correction_record',
      { rule: 'Never leak DM rules', scope: 'project' },
      makeCtx({ dmKey: `dm:${ids.user}`, visibility: 'private' }),
    )
    assert.equal(dmDenied?.success, false)

    // Refuses run that consumed private conversation sources
    const privateSourceDenied = await dispatchCorrectionTool(
      'correction_record',
      { rule: 'Never launder private sources', scope: 'project' },
      makeCtx({ withPrivateSource: true }),
    )
    assert.equal(privateSourceDenied?.success, false)

    // Refuses scope='project' when channel has no projectId (never silently escalates!)
    const missingProjectDenied = await dispatchCorrectionTool(
      'correction_record',
      { rule: 'Project rule without project', scope: 'project' },
      makeCtx({ projectId: null }),
    )
    assert.equal(missingProjectDenied?.success, false)

    const ctx = makeCtx()

    // 1. Clean shared channel -> saves project correction
    const saved = await dispatchCorrectionTool(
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

    // 2. Next session retrieves automatically
    const sessionStart = await loadSessionCorrectionsBlock(pool, {
      agentId: ids.agent,
      channelId: ids.channel,
      organizationId: ids.org,
      projectId: ids.project,
      requesterUserId: ids.user,
      sessionId: `run-${randomUUID()}`,
      teamId: ids.team,
    })
    assert.equal(sessionStart.corrections.length, 1)
    assert.ok(sessionStart.block)
    assert.match(sessionStart.block, /Playwright screenshots/)

    // 3. coding_session_start enriches task & stamps consumedSources idempotently
    const enrichSink = createConsumedSourceSink()
    const enriched = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        requesterUserId: ids.user,
        sessionId: `coding-${randomUUID()}`,
        teamId: ids.team,
      },
      'Add the skills filter bar to admin/src/pages/admin/SkillsPage.tsx',
      undefined,
      enrichSink,
    )
    assert.match(enriched, /Past corrections to remember/)
    assert.match(enriched, /Playwright screenshots/)
    assert.ok(enrichSink.list().some((s) => s.scopeType === 'project' && s.scopeId === ids.project))

    const enrichedTwice = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        teamId: ids.team,
      },
      enriched,
    )
    assert.equal(enrichedTwice, enriched)

    // 4. Private/DM verify and retire are refused; narrow consumed scopes (email) are refused too
    const dmVerifyDenied = await dispatchCorrectionTool(
      'correction_verify',
      { notes: 'Private DM leak', thoughtId, verdict: 'recurred' },
      makeCtx({ dmKey: `dm:${ids.user}`, visibility: 'private' }),
    )
    assert.equal(dmVerifyDenied?.success, false)
    const dmRetireDenied = await dispatchCorrectionTool(
      'correction_retire',
      { reason: 'Private DM leak', thoughtId },
      makeCtx({ dmKey: `dm:${ids.user}`, visibility: 'private' }),
    )
    assert.equal(dmRetireDenied?.success, false)

    // Tight maxChars budget drops corrections without claiming them delivered
    const tightPrepared = await prepareEnrichedCodingSessionStartTask(
      pool,
      {
        agentId: ids.agent,
        channelId: ids.channel,
        organizationId: ids.org,
        projectId: ids.project,
        teamId: ids.team,
      },
      'x'.repeat(180),
      undefined,
      undefined,
      200,
    )
    assert.equal(tightPrepared.deliveredCorrections.length, 0)

    // Mark recurred -> flags [RECURRED 1x], then retire -> disappears
    const verified = await dispatchCorrectionTool(
      'correction_verify',
      { notes: 'Skipped mobile 390px screenshot in PR #88.', thoughtId, verdict: 'recurred' },
      ctx,
    )
    assert.ok(verified?.success)

    const nextSession = await loadSessionCorrectionsBlock(pool, {
      agentId: ids.agent,
      channelId: ids.channel,
      organizationId: ids.org,
      projectId: ids.project,
      teamId: ids.team,
    })
    assert.match(nextSession.block ?? '', /\[RECURRED 1x\]/)

    const retired = await dispatchCorrectionTool(
      'correction_retire',
      { reason: 'Enforced in Playwright check.', thoughtId },
      ctx,
    )
    assert.ok(retired?.success)

    const afterRetire = await loadSessionCorrectionsBlock(pool, {
      agentId: ids.agent,
      channelId: ids.channel,
      organizationId: ids.org,
      projectId: ids.project,
      teamId: ids.team,
    })
    assert.equal(afterRetire.corrections.length, 0)
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1::uuid', [ids.org])
    await pool.query('DELETE FROM users WHERE id = $1::uuid', [ids.user])
    await pool.end()
  }
})
