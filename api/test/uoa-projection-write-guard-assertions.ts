import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type pg from 'pg'

export const verifyProjectionWriteGuards = async (input: {
  client: pg.Client
  boundOrganizationId: string
  boundTeamId: string
  boundProjectId: string
  boundUserId: string
  localOrganizationId: string
  localTeamId: string
  localUserId: string
  productProjectId: string
}): Promise<void> => {
  const { client, boundOrganizationId, boundTeamId, boundProjectId, boundUserId,
    localOrganizationId, localTeamId, localUserId, productProjectId } = input
  await assert.rejects(
    client.query(`INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), boundOrganizationId, boundUserId]),
    (error: { code?: string }) => error.code === '23514',
    'bound OrganizationMember projection inserts are blocked after cutover',
  )
  await assert.rejects(
    client.query(`UPDATE organization_members SET organization_id = $1
      WHERE organization_id = $2 AND user_id = $3`, [boundOrganizationId, localOrganizationId, localUserId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a local membership into a bound tenant is blocked',
  )
  await assert.rejects(
    client.query(`INSERT INTO team_members (id, team_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), boundTeamId, boundUserId]),
    (error: { code?: string }) => error.code === '23514',
    'bound TeamMember projection inserts are blocked after cutover',
  )
  await assert.rejects(
    client.query(`UPDATE team_members SET team_id = $1 WHERE team_id = $2 AND user_id = $3`,
      [boundTeamId, localTeamId, localUserId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a local team membership into a bound team is blocked',
  )
  await assert.rejects(
    client.query(`INSERT INTO project_members (id, project_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), boundProjectId, boundUserId]),
    (error: { code?: string }) => error.code === '23514',
    'UOA anchor project membership projection inserts are blocked after cutover',
  )
  await assert.rejects(
    client.query(`UPDATE project_members SET project_id = $1
      WHERE project_id = $2 AND user_id = $3`, [boundProjectId, productProjectId, boundUserId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a real project grant to the UOA anchor is blocked',
  )
  await assert.rejects(
    client.query(`UPDATE projects SET team_id = $1 WHERE id = $2`, [localTeamId, boundProjectId]),
    (error: { code?: string }) => error.code === '23514',
    'a bound team anchor cannot be reassigned to a different team after cutover',
  )
  await client.query(`UPDATE organization_members SET role = 'member'
    WHERE organization_id = $1 AND user_id = $2`, [localOrganizationId, localUserId])
  await client.query(`UPDATE team_members SET role = 'member'
    WHERE team_id = $1 AND user_id = $2`, [localTeamId, localUserId])
  await client.query(`UPDATE project_members SET role = 'member'
    WHERE project_id = $1 AND user_id = $2`, [productProjectId, boundUserId])
  await assert.rejects(
    client.query(`UPDATE projects SET name = 'copied again' WHERE id = $1`, [boundProjectId]),
    (error: { code?: string }) => error.code === '23514',
    'the actual upgrade installs the bound anchor project name guard',
  )
  await client.query(`UPDATE projects SET name = 'Product rename' WHERE id = $1`, [productProjectId])
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [productProjectId])).rows[0].name,
    'Product rename', 'the actual upgrade keeps names writable on genuine same-team projects')
  await assert.rejects(
    client.query(`UPDATE users SET display_name = 'copied again' WHERE id = $1`, [boundUserId]),
    (error: { code?: string }) => error.code === '23514',
    'the actual upgrade prevents bound UOA profiles from being copied back into User',
  )
  await client.query(`UPDATE users SET display_name = 'Local profile remains editable' WHERE id = $1`, [localUserId])
  const localProfile = await client.query('SELECT display_name FROM users WHERE id = $1', [localUserId])
  assert.equal(localProfile.rows[0].display_name,
    'Local profile remains editable', 'unbound local profiles remain product-owned')
}
