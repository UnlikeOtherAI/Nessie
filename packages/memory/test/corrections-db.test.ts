import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'

import {
  CORRECTION_RULE_MAX_CHARS,
  CorrectionLimitError,
  DEFAULT_SESSION_CORRECTIONS_LIMIT,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionMemoryBlockText,
  formatCorrectionsBlock,
  formatCorrectionsBlockWithDelivered,
  listActiveCorrections,
  logCorrectionRecallsInjected,
  recordCorrection,
  recordCorrectionVerification,
  retireCorrection,
} from '../src/corrections.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('formatCorrectionsBlock returns null for empty input, frames as team-authored data, and enforces compact budget', () => {
  assert.equal(formatCorrectionsBlock([]), null)

  const longItems = Array.from({ length: 16 }, (_, idx) => ({
    accessCount: idx,
    checkedCount: idx,
    cleanStreak: 0,
    createdAt: new Date().toISOString(),
    id: randomUUID(),
    importance: 0.9,
    lastCheckedAt: null,
    lastNotes: null,
    privateLineageAttached: false,
    projectId: randomUUID(),
    reason: null,
    recurrenceCount: idx === 0 ? 2 : 0,
    retiredAt: null,
    rule: `Correction #${idx + 1}: ${'Always run migrations against staging before merging to main. '.repeat(6)}`,
    scope: 'project' as const,
    status: (idx === 0 ? 'regressed' : 'active') as 'regressed' | 'active',
    teamId: randomUUID(),
  }))

  const block = formatCorrectionsBlock(longItems)
  assert.ok(block)
  assert.ok(block.length <= DEFAULT_SESSION_CORRECTIONS_MAX_CHARS, `Too long: ${block.length}`)
  assert.ok(formatCorrectionsBlockWithDelivered(longItems).delivered.length < longItems.length)
  assert.match(block, /never override security, grants, or approvals/i)
  assert.doesNotMatch(block, /verified from team memory/i)
  assert.match(block, /\[RECURRED 2x\]/)

  // A project keeps no more rules than are told in full: as many of the longest as it may hold all fit.
  const full = longItems.slice(0, DEFAULT_SESSION_CORRECTIONS_LIMIT)
    .map((item) => ({ ...item, rule: 'a'.repeat(CORRECTION_RULE_MAX_CHARS) }))
  assert.equal(formatCorrectionsBlockWithDelivered(full).delivered.length, DEFAULT_SESSION_CORRECTIONS_LIMIT)
  for (const item of full) assert.ok(formatCorrectionMemoryBlockText(item).includes(item.rule))
})

runDatabaseTest('corrections enforce two-team isolation, disclosure lineage, eligibility on verify, and retirement', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  const ids = {
    agent: randomUUID(),
    channelA: randomUUID(),
    org: randomUUID(),
    projectA: randomUUID(),
    projectB: randomUUID(),
    session: `run-${randomUUID()}`,
    teamA: randomUUID(),
    teamB: randomUUID(),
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
       VALUES ($1, 'Project A', $3, now(), now()), ($2, 'Project B', $3, now(), now())`,
      [ids.projectA, ids.projectB, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at)
       VALUES ($1, 'Team A', $3, now(), now()), ($2, 'Team B', $4, now(), now())`,
      [ids.teamA, ids.teamB, ids.projectA, ids.projectB],
    )
    await pool.query(
      `UPDATE projects SET team_id = $1 WHERE id = $2`,
      [ids.teamA, ids.projectA],
    )
    await pool.query(
      `UPDATE projects SET team_id = $1 WHERE id = $2`,
      [ids.teamB, ids.projectB],
    )
    await pool.query(
      `INSERT INTO channels (id, label, slug, type, visibility, organization_id, project_id, team_id, created_at, updated_at)
       VALUES ($1, 'corr-a', 'corr-a', 'standard', 'public', $2, $3, $4, now(), now())`,
      [ids.channelA, ids.org, ids.projectA, ids.teamA],
    )
    await pool.query(
      `INSERT INTO agents (id, name, role, organization_id, created_at, updated_at)
       VALUES ($1, 'CTO', 'engineering', $2, now(), now())`,
      [ids.agent, ids.org],
    )

    // 1. Project correction in Team A deduplicates cleanly
    const first = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.projectA,
      reason: 'Unset DATABASE_URL silently skips Postgres suites.',
      rule: 'Always run pnpm test with DATABASE_URL exported before reporting green.',
      scope: 'project',
      teamId: ids.teamA,
    }, pool)
    assert.equal(first.isDuplicate, false)
    assert.equal(first.correction.status, 'active')
    assert.equal(first.correction.teamId, ids.teamA)

    const dup = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.projectA,
      rule: 'Always run pnpm test with DATABASE_URL exported before reporting green.',
      scope: 'project',
      teamId: ids.teamA,
    }, pool)
    assert.equal(dup.isDuplicate, true)
    assert.equal(dup.correction.id, first.correction.id)

    // 2. Team-scoped correction in Team A — must NEVER leak to Team B!
    const teamRule = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      rule: 'Never merge a PR without an independent code review pass.',
      scope: 'team',
      teamId: ids.teamA,
    }, pool)
    assert.equal(teamRule.correction.scope, 'team')

    const teamBList = await listActiveCorrections({
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.projectB,
      teamId: ids.teamB,
    }, pool)
    assert.equal(teamBList.length, 0, 'Team A corrections must never cross into Team B')

    // 3. Seed an ordinary non-correction thought & a DM-tainted thought — verify MUST refuse both!
    const ordinaryThoughtId = randomUUID()
    await pool.query(
      `INSERT INTO thoughts (
         id, content, content_hash, owner_id, owner_type,
         audience_type, audience_id, organization_id, team_id, project_id,
         visibility, sensitivity_tier, memory_type, memory_category,
         importance, metadata, created_at, updated_at
       ) VALUES (
         $1::uuid, 'Ordinary private note', 'ord-hash', $4, 'agent'::"ThoughtOwnerType",
         'project'::"ThoughtAudienceType", $3::uuid, $2::uuid, $5::uuid, $3::uuid,
         'private'::"ThoughtVisibility", 'normal'::"SensitivityTier",
         'procedural'::"ThoughtMemoryType", 'constraint'::"ThoughtMemoryCategory",
         0.99, '{}'::jsonb, now(), now()
       )`,
      [ordinaryThoughtId, ids.org, ids.projectA, ids.agent, ids.teamA],
    )
    await assert.rejects(
      () => recordCorrectionVerification({
        actorId: ids.agent,
        actorType: 'agent',
        agentId: ids.agent,
        organizationId: ids.org,
        projectId: ids.projectA,
        teamId: ids.teamA,
        thoughtId: ordinaryThoughtId,
        verdict: 'recurred',
      }, pool),
      /Active correction not found/,
    )
    // Verify from Team B on Team A's correction must ALSO fail!
    await assert.rejects(
      () => recordCorrectionVerification({
        actorId: ids.agent,
        actorType: 'agent',
        agentId: ids.agent,
        organizationId: ids.org,
        projectId: ids.projectB,
        teamId: ids.teamB,
        thoughtId: teamRule.correction.id,
        verdict: 'recurred',
      }, pool),
      /Active correction not found/,
    )

    // Recording with privateSources attaches disclosure lineage and excludes from shared listActiveCorrections
    const dmTainted = await recordCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      privateSources: [{ sourceAuthorUserId: ids.user, sourceChannelId: ids.channelA }],
      projectId: ids.projectA,
      rule: 'SECRET DM CORRECTION MUST NOT LEAK',
      scope: 'project',
      teamId: ids.teamA,
    }, pool)
    assert.equal(dmTainted.correction.privateLineageAttached, true)

    // 4. Mark teamRule as recurred -> ranks BEFORE project active rule
    const regressed = await recordCorrectionVerification({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      notes: 'Merged PR #42 without review pass.',
      organizationId: ids.org,
      projectId: ids.projectA,
      teamId: ids.teamA,
      thoughtId: teamRule.correction.id,
      verdict: 'recurred',
    }, pool)
    assert.equal(regressed.status, 'regressed')
    assert.equal(regressed.recurrenceCount, 1)

    const recalled = await listActiveCorrections({
      agentId: ids.agent,
      channelId: ids.channelA,
      limit: 5,
      organizationId: ids.org,
      projectId: ids.projectA,
      teamId: ids.teamA,
    }, pool)
    assert.equal(recalled.length, 2, 'DM-tainted and non-correction thoughts must be excluded')
    assert.equal(recalled[0]?.id, teamRule.correction.id, 'Regressed correction must rank first')
    assert.equal(recalled[1]?.id, first.correction.id)

    // Log injection ONLY after prompt assembly
    await logCorrectionRecallsInjected({
      channelId: ids.channelA,
      corrections: recalled,
      outputAudienceId: ids.projectA,
      outputAudienceType: 'project',
      requesterUserId: ids.user,
      sessionId: ids.session,
    }, pool)
    const recallRows = await pool.query<{ was_injected: boolean }>(
      `SELECT was_injected FROM thought_recalls WHERE session_id = $1`,
      [ids.session],
    )
    assert.equal(recallRows.rows.length, 2)
    assert.ok(recallRows.rows.every((r) => r.was_injected === true))

    // 5. Three consecutive kept checks graduate to verified; retiring removes from active list
    for (let i = 1; i <= 3; i++) {
      const check = await recordCorrectionVerification({
        actorId: ids.agent,
        actorType: 'agent',
        agentId: ids.agent,
        organizationId: ids.org,
        projectId: ids.projectA,
        teamId: ids.teamA,
        thoughtId: first.correction.id,
        verdict: 'kept',
      }, pool)
      assert.equal(check.cleanStreak, i)
      assert.equal(check.status, i >= 3 ? 'verified' : 'active')
    }

    const retired = await retireCorrection({
      actorId: ids.agent,
      actorType: 'agent',
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.projectA,
      reason: 'Graduated to CI lint rule.',
      teamId: ids.teamA,
      thoughtId: teamRule.correction.id,
    }, pool)
    assert.equal(retired.status, 'retired')
    assert.ok(retired.retiredAt)

    const afterRetire = await listActiveCorrections({
      agentId: ids.agent,
      organizationId: ids.org,
      projectId: ids.projectA,
      teamId: ids.teamA,
    }, pool)
    assert.equal(afterRetire.length, 1)
    assert.equal(afterRetire[0]?.id, first.correction.id)

    // Two saved at once cannot both take the last place, and the same words said twice are one.
    const at = (rule: string, atMost: number, replaces?: string) => recordCorrection({
      actorId: ids.agent, actorType: 'agent', agentId: ids.agent, atMost, organizationId: ids.org,
      projectId: ids.projectA, replaces, rule, scope: 'project', teamId: ids.teamA,
    }, pool)
    const race = await Promise.allSettled([at('Rule two.', 2), at('Rule three.', 2)])
    assert.deepEqual(race.map(({ status }) => status).sort(), ['fulfilled', 'rejected'])
    const refused = race.find((entry) => entry.status === 'rejected')!
    assert.ok(refused.reason instanceof CorrectionLimitError)
    assert.equal(refused.reason.held.length, 2)
    const twins = await Promise.all([at('Rule four.', 3), at('RULE  four.', 3)])
    assert.deepEqual(twins.map(({ isDuplicate }) => isDuplicate).sort(), [false, true])
    const swapped = await at('Rule five.', 3, twins[0]!.correction.id)
    assert.equal(swapped.replaced?.id, twins[0]!.correction.id)
    assert.equal((await at('Rule five.', 3, first.correction.id)).replaced, null)
    await assert.rejects(at('Rule six.', 3, twins[0]!.correction.id), /not found/)
    const rules = (await listActiveCorrections({ agentId: ids.agent, includeTeamScope: false, organizationId: ids.org,
      projectId: ids.projectA, teamId: ids.teamA }, pool)).map(({ rule }) => rule)
    assert.equal(rules.length, 3)
    assert.ok(rules.includes('Rule five.') && !rules.includes('Rule six.') && !rules.some((rule) => /four/i.test(rule)))

    // Delivery-budget admission: existing long MCP rules can fill the 5,500-char block before count reaches 10.
    const budgetProjectId = randomUUID()
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, team_id, created_at, updated_at)
       VALUES ($1, 'Budget Project', $2, $3, now(), now())`,
      [budgetProjectId, ids.org, ids.teamA],
    )
    const longRuleIds: string[] = []
    for (let i = 0; i < 8; i += 1) {
      const saved = await recordCorrection({
        actorId: ids.agent, actorType: 'agent', agentId: ids.agent, organizationId: ids.org,
        projectId: budgetProjectId, rule: `Long regressed rule #${i + 1}: ${'x'.repeat(575)}`,
        scope: 'project', teamId: ids.teamA,
      }, pool)
      await recordCorrectionVerification({
        actorId: ids.agent, actorType: 'agent', agentId: ids.agent, organizationId: ids.org,
        projectId: budgetProjectId, teamId: ids.teamA, thoughtId: saved.correction.id, verdict: 'recurred',
      }, pool)
      longRuleIds.push(saved.correction.id)
    }
    const shortRule = await recordCorrection({
      actorId: ids.agent, actorType: 'agent', agentId: ids.agent, organizationId: ids.org,
      projectId: budgetProjectId, rule: 'Keep commits focused.', scope: 'project', teamId: ids.teamA,
    }, pool)
    const incomingRule = `New ticket rule: ${'y'.repeat(470)}`
    await assert.rejects(
      () => recordCorrection({
        actorId: ids.agent, actorType: 'agent', agentId: ids.agent,
        atMost: DEFAULT_SESSION_CORRECTIONS_LIMIT, maxBlockChars: DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
        organizationId: ids.org, projectId: budgetProjectId, rule: incomingRule,
        scope: 'project', teamId: ids.teamA,
      }, pool),
      (err: unknown) => err instanceof CorrectionLimitError && err.held.length === 9,
    )
    // Replacing the short rule still overflows 5,500 chars -> refused and rolls back retirement of shortRule.
    await assert.rejects(
      () => recordCorrection({
        actorId: ids.agent, actorType: 'agent', agentId: ids.agent,
        atMost: DEFAULT_SESSION_CORRECTIONS_LIMIT, maxBlockChars: DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
        organizationId: ids.org, projectId: budgetProjectId, replaces: shortRule.correction.id,
        rule: incomingRule, scope: 'project', teamId: ids.teamA,
      }, pool),
      (err: unknown) => err instanceof CorrectionLimitError && err.held.length === 9,
    )
    const afterFailedSwap = await listActiveCorrections({
      agentId: ids.agent, includeTeamScope: false, organizationId: ids.org,
      projectId: budgetProjectId, teamId: ids.teamA,
    }, pool)
    assert.ok(afterFailedSwap.some((item) => item.id === shortRule.correction.id))
    // Replacing one of the 600-char rules frees enough room so all 9 rules fit verbatim in the delivered block.
    const admitted = await recordCorrection({
      actorId: ids.agent, actorType: 'agent', agentId: ids.agent,
      atMost: DEFAULT_SESSION_CORRECTIONS_LIMIT, maxBlockChars: DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
      organizationId: ids.org, projectId: budgetProjectId, replaces: longRuleIds[0],
      rule: incomingRule, scope: 'project', teamId: ids.teamA,
    }, pool)
    assert.equal(admitted.replaced?.id, longRuleIds[0])
    const deliveredSet = await listActiveCorrections({
      agentId: ids.agent, includeTeamScope: false, organizationId: ids.org,
      projectId: budgetProjectId, teamId: ids.teamA,
    }, pool)
    const { delivered } = formatCorrectionsBlockWithDelivered(deliveredSet, DEFAULT_SESSION_CORRECTIONS_MAX_CHARS)
    assert.equal(delivered.length, 9)
    assert.ok(delivered.some((item) => item.id === admitted.correction.id))
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1::uuid', [ids.org])
    await pool.query('DELETE FROM users WHERE id = $1::uuid', [ids.user])
    await pool.end()
  }
})
