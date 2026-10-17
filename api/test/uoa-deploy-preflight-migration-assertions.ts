import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import pg from 'pg'

const preflight = readFileSync(resolve(
  import.meta.dirname,
  '../scripts/uoa-membership-deploy-preflight.sql',
), 'utf8')
const issueQuery = preflight.match(
  /WITH issues AS \([\s\S]*?\nSELECT issue, detail FROM issues ORDER BY issue, detail::text;/,
)?.[0]
assert.ok(issueQuery, 'the pre-deploy preflight has an issue-reporting query')
assert.doesNotMatch(preflight, /organization_principals/,
  'the pre-deploy query works before the attribution migration creates its anchor table')

export const verifyBaselineDeployPreflightRefusals = async (input: {
  client: pg.Client
  organizationId: string
  suffix: string
}): Promise<void> => {
  const { client, organizationId, suffix } = input
  const missingSubjectUserId = randomUUID()
  await client.query(`INSERT INTO users (id, email, display_name, updated_at)
    VALUES ($1, $2, 'Unmapped legacy member', now())`,
  [missingSubjectUserId, `unmapped-${suffix}@example.test`])
  await client.query(`INSERT INTO organization_members
    (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), organizationId, missingSubjectUserId])
  const missingSubject = await client.query(issueQuery)
  assert.ok(missingSubject.rows.some((row) => row.issue === 'bound_member_without_stable_subject'),
    'baseline preflight refuses a bound human without a stable subject')
  await client.query('DELETE FROM organization_members WHERE user_id = $1 AND organization_id = $2',
    [missingSubjectUserId, organizationId])
  await client.query('DELETE FROM users WHERE id = $1', [missingSubjectUserId])

  const mismatchedProjectId = randomUUID()
  const mismatchedTeamId = randomUUID()
  await client.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Mismatched team anchor', $2, now(), now())`, [mismatchedProjectId, organizationId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Legacy team label', $2, $3, $4, now(), now())`,
  [mismatchedTeamId, mismatchedProjectId, `other-uoa-org-${suffix}`, `uoa-team-mismatch-${suffix}`])
  const mismatch = await client.query(issueQuery)
  assert.ok(mismatch.rows.some((row) => row.issue === 'team_organization_binding_mismatch'),
    'baseline preflight refuses a team bound to a different external organization')
  assert.equal((await client.query('SELECT external_team_id FROM teams WHERE id = $1', [mismatchedTeamId])).rows[0]
    .external_team_id, `uoa-team-mismatch-${suffix}`,
  'mismatch refusal does not mutate hierarchy rows')
  await client.query('DELETE FROM teams WHERE id = $1', [mismatchedTeamId])
  await client.query('DELETE FROM projects WHERE id = $1', [mismatchedProjectId])

  const anchorProjectId = randomUUID()
  const anchorTeamId = randomUUID()
  const ownerTeamId = randomUUID()
  const ownerProjectId = randomUUID()
  await client.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Ambiguous anchor', $2, now(), now()),
           ($3, 'Other team project', $2, now(), now())`,
  [anchorProjectId, organizationId, ownerProjectId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Bound team', $2, $3, $4, now(), now()),
           ($5, 'Other team', $6, $3, $7, now(), now())`,
  [anchorTeamId, anchorProjectId, `uoa-org-bound-${suffix}`, `uoa-team-bound-${suffix}`,
    ownerTeamId, ownerProjectId, `uoa-team-owner-${suffix}`])
  await client.query('UPDATE projects SET team_id = $2 WHERE id = $1', [anchorProjectId, ownerTeamId])
  const ambiguous = await client.query(issueQuery)
  assert.ok(ambiguous.rows.some((row) => row.issue === 'bound_team_anchor_owned_by_another_team'),
    'baseline preflight refuses an anchor project assigned to a different team')
  assert.equal((await client.query('SELECT team_id FROM projects WHERE id = $1', [anchorProjectId])).rows[0]
    .team_id, ownerTeamId,
  'ambiguous-anchor refusal does not rewrite the project-to-team association')
  await client.query('UPDATE projects SET team_id = NULL WHERE id = $1', [anchorProjectId])
  await client.query('DELETE FROM teams WHERE id = ANY($1::uuid[])', [[anchorTeamId, ownerTeamId]])
  await client.query('DELETE FROM projects WHERE id = ANY($1::uuid[])', [[anchorProjectId, ownerProjectId]])
}
