import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type pg from 'pg'

export type LegacySystemHome = {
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
  return { projectId, teamId }
}

export const assertBoundSystemHomePreserved = async (
  client: pg.Client,
  home: LegacySystemHome,
): Promise<void> => {
  const project = await client.query('SELECT name FROM projects WHERE id = $1', [home.projectId])
  const team = await client.query('SELECT name FROM teams WHERE id = $1', [home.teamId])
  assert.equal(project.rows[0].name, 'Standalone channels',
    'the hierarchy migration preserves the product-owned channel-root name')
  assert.equal(team.rows[0].name, 'Standalone channels',
    'the hierarchy migration preserves the product-owned system-team name')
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
  input: { rootProjectId: string; productProjectId: string },
): Promise<void> => {
  const createdId = randomUUID()
  await client.query(`INSERT INTO teams
    (id, name, project_id, system_managed, created_at, updated_at)
    VALUES ($1, 'Personal Assistant', $2, TRUE, now(), now())`, [createdId, input.rootProjectId])
  assert.equal((await client.query('SELECT name FROM teams WHERE id = $1', [createdId])).rows[0].name,
    'Personal Assistant', 'a product system team can be created below a valid bound channel root')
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
