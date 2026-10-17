import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type pg from 'pg'

export type LegacySystemHome = {
  anchorProjectId: string
  ownerTeamId: string
  projectId: string
  teamId: string
}

export type MalformedTeamFixtures = {
  projectIds: string[]
  teamIds: string[]
}

export const insertLegacyBoundSystemHome = async (
  client: pg.Client,
  input: { organizationId: string; suffix: string },
): Promise<LegacySystemHome> => {
  const ownerProjectId = randomUUID()
  const ownerTeamId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  await client.query(`INSERT INTO projects
    (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Legacy UOA team anchor', $2, now(), now()),
           ($3, 'Standalone channels', $2, now(), now())`,
  [ownerProjectId, input.organizationId, projectId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Legacy UOA team label', $2, $3, $4, now(), now())`,
  [ownerTeamId, ownerProjectId, `uoa-org-bound-${input.suffix}`, `uoa-team-${input.suffix}`])
  await client.query('UPDATE projects SET team_id = $2 WHERE id = $1', [ownerProjectId, ownerTeamId])
  await client.query(`UPDATE projects SET channel_root = TRUE, team_id = $2 WHERE id = $1`,
    [projectId, ownerTeamId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, system_managed, created_at, updated_at)
    VALUES ($1, 'Standalone channels', $2, TRUE, now(), now())`, [teamId, projectId])
  return { anchorProjectId: ownerProjectId, ownerTeamId, projectId, teamId }
}

export const insertMalformedTeamFixtures = async (
  client: pg.Client,
  input: { organizationId: string; issueQuery: string },
): Promise<MalformedTeamFixtures> => {
  const partialProjectId = randomUUID()
  const partialTeamId = randomUUID()
  const systemProjectId = randomUUID()
  const systemTeamId = randomUUID()
  await client.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Legacy partial-binding fixture', $3, now(), now()),
           ($2, 'Malformed system team fixture', $3, now(), now())`,
  [partialProjectId, systemProjectId, input.organizationId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Legacy partial team label', $2, 'orphan-uoa-org', NULL, now(), now())`,
  [partialTeamId, partialProjectId])
  await client.query(`INSERT INTO teams
    (id, name, project_id, system_managed, created_at, updated_at)
    VALUES ($1, 'Malformed system team', $2, TRUE, now(), now())`,
  [systemTeamId, systemProjectId])
  const issues = await client.query(input.issueQuery)
  assert.ok(issues.rows.some((row) => row.issue === 'team_organization_binding_mismatch'
    && row.detail.teamId === partialTeamId),
  'the read-only preflight identifies a partially bound team')
  assert.ok(issues.rows.some((row) => row.issue === 'team_organization_binding_mismatch'
    && row.detail.teamId === systemTeamId),
  'the read-only preflight refuses a system team outside its channel-root structure')
  return { projectIds: [partialProjectId, systemProjectId], teamIds: [partialTeamId, systemTeamId] }
}

export const verifyBoundSystemTeamWrites = async (
  client: pg.Client,
  input: {
    ownerTeamId: string
    ownerAnchorProjectId: string
    boundOrganizationId: string
    otherOrganizationId: string
    rootProjectId: string
    systemTeamId: string
    productProjectId: string
  },
): Promise<void> => {
  const home = await client.query(`
    SELECT project.name AS project_name, team.name AS team_name
    FROM projects AS project JOIN teams AS team ON team.id = $2
    WHERE project.id = $1`, [input.rootProjectId, input.systemTeamId])
  assert.deepEqual(home.rows[0], {
    project_name: 'Standalone channels',
    team_name: 'Standalone channels',
  }, 'the hierarchy migration preserves existing product system-home labels')
  const replacementAnchorProjectId = randomUUID()
  await client.query(`INSERT INTO projects (id, organization_id, created_at, updated_at)
    VALUES ($1, $2, now(), now())`, [replacementAnchorProjectId, input.boundOrganizationId])
  const createdId = randomUUID()
  await client.query(`INSERT INTO teams
    (id, name, project_id, system_managed, created_at, updated_at)
    VALUES ($1, 'Personal Assistant', $2, TRUE, now(), now())`, [createdId, input.rootProjectId])
  assert.equal((await client.query('SELECT name FROM teams WHERE id = $1', [createdId])).rows[0].name,
    'Personal Assistant', 'a product system team can be created below a valid bound channel root')
  await assert.rejects(
    client.query('UPDATE teams SET external_team_id = $2 WHERE id = $1',
      [input.ownerTeamId, 'replacement-uoa-team-id']),
    /UOA team identity and anchor are immutable/i,
    'a bound user team cannot be rebound to another UOA identity',
  )
  await assert.rejects(
    client.query('UPDATE teams SET system_managed = TRUE WHERE id = $1', [input.ownerTeamId]),
    /UOA team identity and anchor are immutable/i,
    'a bound user team cannot become a product system team',
  )
  await assert.rejects(
    client.query('UPDATE teams SET project_id = $2 WHERE id = $1',
      [input.ownerTeamId, replacementAnchorProjectId]),
    /UOA team identity and anchor are immutable/i,
    'a bound user team cannot change its anchor project',
  )
  await assert.rejects(
    client.query('UPDATE teams SET external_org_id = $2 WHERE id = $1',
      [input.ownerTeamId, 'replacement-uoa-organization-id']),
    /UOA team identity and anchor are immutable/i,
    'a bound user team cannot be moved to another UOA organization',
  )
  await assert.rejects(
    client.query('UPDATE projects SET organization_id = $2 WHERE id = $1',
      [input.ownerAnchorProjectId, input.otherOrganizationId]),
    /a bound team anchor cannot be moved or detached from its organization/i,
    'a bound team anchor cannot be moved to another organization',
  )
  await assert.rejects(
    client.query('UPDATE projects SET channel_root = FALSE WHERE id = $1', [input.rootProjectId]),
    /a bound system team must remain under its owning channel root/i,
    'a bound channel root cannot stop being the parent of its hidden system team',
  )
  await assert.rejects(
    client.query('UPDATE teams SET project_id = $2 WHERE id = $1', [input.systemTeamId, input.productProjectId]),
    /a bound system team cannot leave its channel root/i,
    'a bound hidden system team cannot move to another project',
  )
  await assert.rejects(
    client.query('UPDATE projects SET team_id = NULL WHERE id = $1', [input.rootProjectId]),
    /a bound channel root cannot change its owning team/i,
    'a bound channel root cannot lose its owning team',
  )
  await assert.rejects(
    client.query('UPDATE projects SET team_id = NULL WHERE id = $1', [input.ownerAnchorProjectId]),
    /a bound UOA team anchor cannot be detached from its owning team/i,
    'an established UOA team anchor cannot lose its owning team',
  )
  await assert.rejects(
    client.query(`INSERT INTO teams
      (id, name, project_id, system_managed, created_at, updated_at)
      VALUES ($1, 'Malformed Personal Assistant', $2, TRUE, now(), now())`,
    [randomUUID(), input.productProjectId]),
    (error: { code?: string; message?: string }) => error.code === '23514'
      && /every team in a UOA-bound organization requires its stable UOA team reference/i.test(error.message ?? ''),
    'systemManaged alone cannot bypass the bound system-team structural requirement',
  )
}
