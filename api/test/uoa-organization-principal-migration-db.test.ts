import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const ANCHOR_MIGRATION = '20261016100000_organization_principal_attribution'
const prismaDir = resolve(import.meta.dirname, '../prisma')
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const anchorMigrationSql = readFileSync(join(prismaDir, 'migrations', ANCHOR_MIGRATION, 'migration.sql'), 'utf8')
const anchorPreflightSql = anchorMigrationSql.match(/DO \$\$[\s\S]*?END \$\$;/)?.[0]
assert.ok(anchorPreflightSql, 'the anchor migration has a preflight assertion block')
const foreignKeyMigrationSql = readFileSync(
  join(prismaDir, 'migrations', '20261016110000_organization_principal_product_foreign_keys', 'migration.sql'), 'utf8')
const hierarchyMigrationSql = readFileSync(
  join(prismaDir, 'migrations', '20261016120000_remove_uoa_hierarchy_name_copies', 'migration.sql'), 'utf8')
const projectionPreflightSql = readFileSync(
  resolve(import.meta.dirname, '../scripts/uoa-membership-projection-preflight.sql'), 'utf8')
const projectionIssueQuery = projectionPreflightSql.match(
  /WITH issues AS \([\s\S]*?\nSELECT issue, detail FROM issues ORDER BY issue, detail::text;/)?.[0]
assert.ok(projectionIssueQuery, 'the read-only operator preflight has an issue-reporting query')

const migrationUrl = (schema: string): string => {
  const url = new URL(DATABASE_URL!)
  url.searchParams.set('schema', schema)
  return url.toString()
}

const migrateDeploy = (schemaPath: string, schema: string) => spawnSync(
  process.execPath,
  [prismaCli, 'migrate', 'deploy', '--schema', schemaPath],
  { env: { ...process.env, DATABASE_URL: migrationUrl(schema) }, encoding: 'utf8' },
)

const migrateResolveRolledBack = (schemaPath: string, schema: string, migration: string) => spawnSync(
  process.execPath,
  [prismaCli, 'migrate', 'resolve', '--rolled-back', migration, '--schema', schemaPath],
  { env: { ...process.env, DATABASE_URL: migrationUrl(schema) }, encoding: 'utf8' },
)

const prepareMigrations = (schema: string, includeAnchor: boolean): string => {
  const temporary = mkdtempSync(join(tmpdir(), `uoa-principal-${schema}-`))
  cpSync(join(prismaDir, 'schema.prisma'), join(temporary, 'schema.prisma'))
  for (const name of readdirSync(join(prismaDir, 'migrations'))) {
    if (!/^\d{14}_/.test(name) || name > ANCHOR_MIGRATION || (!includeAnchor && name === ANCHOR_MIGRATION)) continue
    cpSync(join(prismaDir, 'migrations', name), join(temporary, 'migrations', name), { recursive: true })
  }
  return temporary
}

const createSchema = async (name: string): Promise<pg.Client> => {
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`CREATE SCHEMA "${name}"`)
  await client.query(`SET search_path TO "${name}"`)
  return client
}

const connectSchema = async (schema: string): Promise<pg.Client> => {
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`SET search_path TO "${schema}"`)
  return client
}

const insertOrgAndUser = async (
  client: pg.Client,
  input: { bound: boolean; organizationName?: string | null; subject: string | null; suffix: string },
) => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  const email = `${input.suffix}@example.test`
  await client.query(`
    INSERT INTO organizations (id, name, external_org_id, updated_at)
    VALUES ($1, $2, $3, now())`,
  [organizationId, input.organizationName === undefined ? `Org ${input.suffix}` : input.organizationName,
    input.bound ? `uoa-org-${input.suffix}` : null])
  await client.query(`
    INSERT INTO users
      (id, email, display_name, uoa_sub, avatar_url, pronouns, password_hash, updated_at)
    VALUES ($1, $2, 'Copied profile', $3, 'https://avatar.example.test/a.png', 'they/them', 'local-hash', now())`,
  [userId, email, input.subject])
  return { email, organizationId, userId }
}

emptyDbTest('backfills bound identity anchors, preserves local principals, and fails on ambiguous bound humans', async (t) => {
  const suffix = randomUUID().replaceAll('-', '')
  const successSchema = `uoa_anchor_ok_${suffix}`
  const successClient = await createSchema(successSchema)
  t.after(async () => {
    await successClient.query('ROLLBACK').catch(() => undefined)
    try {
      await successClient.query(`DROP SCHEMA "${successSchema}" CASCADE`)
    } finally {
      await successClient.end()
    }
  })
  const before = prepareMigrations(successSchema, false)
  try {
    const baseline = migrateDeploy(join(before, 'schema.prisma'), successSchema)
    assert.equal(baseline.status, 0, `baseline migration failed:\n${baseline.stdout}\n${baseline.stderr}`)
  } finally {
    rmSync(before, { recursive: true, force: true })
  }

  // UOA-bound organization members are human identities and must have a stable
  // UOA subject. System-managed agents are not User/OrganizationMember rows;
  // local-only human principals remain valid in an unbound tenant.
  const bound = await insertOrgAndUser(successClient, {
    bound: true,
    subject: `subject-${suffix}`,
    suffix: `bound-${suffix}`,
  })
  const local = await insertOrgAndUser(successClient, {
    bound: false,
    subject: null,
    suffix: `local-${suffix}`,
  })
  await successClient.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, deactivated_at, created_at)
    VALUES ($1, $2, $3, 'owner', now(), now()), ($4, $5, $6, 'admin', null, now())`,
  [randomUUID(), bound.organizationId, bound.userId, randomUUID(), local.organizationId, local.userId])
  const settingOwnerId = randomUUID()
  const settingOwnerSubject = `setting-owner-${suffix}`
  await successClient.query(`
    INSERT INTO users (id, email, display_name, uoa_sub, updated_at)
    VALUES ($1, $2, 'Legacy scoped-setting owner', $3, now())`,
  [settingOwnerId, `setting-owner-${suffix}@example.test`, settingOwnerSubject])
  await successClient.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), bound.organizationId, settingOwnerId])
  const agentId = randomUUID()
  await successClient.query(`
    INSERT INTO agents (id, name, organization_id, owner_user_id, updated_at)
    VALUES ($1, 'Migration rollback fixture', $2, $3, now())`, [agentId, bound.organizationId, bound.userId])
  const settingId = randomUUID()
  await successClient.query(`
    INSERT INTO scoped_settings
      (id, organization_id, scope, user_id, key, updated_by_user_id, created_at, updated_at)
    VALUES ($1, $2, 'user', $3, 'migration.rollback', $3, now(), now())`,
  [settingId, bound.organizationId, settingOwnerId])

  const throughAnchor = prepareMigrations(successSchema, true)
  try {
    const deployed = migrateDeploy(join(throughAnchor, 'schema.prisma'), successSchema)
    assert.equal(deployed.status, 0, `attribution migration failed:\n${deployed.stdout}\n${deployed.stderr}`)
  } finally {
    rmSync(throughAnchor, { recursive: true, force: true })
  }

  const users = await successClient.query(`
    SELECT id, email, display_name, avatar_url, pronouns, password_hash
    FROM users WHERE id = ANY($1::uuid[])`, [[bound.userId, local.userId]])
  const byId = new Map(users.rows.map((row) => [row.id, row]))
  assert.deepEqual(
    [byId.get(bound.userId)?.email, byId.get(bound.userId)?.display_name,
      byId.get(bound.userId)?.avatar_url, byId.get(bound.userId)?.pronouns,
      byId.get(bound.userId)?.password_hash],
    [null, null, null, null, null],
    'bound user data copied from UOA is erased only after nullable columns are established',
  )
  assert.equal(byId.get(local.userId)?.email, local.email)
  assert.equal(byId.get(local.userId)?.display_name, 'Copied profile')

  const anchors = await successClient.query(`
    SELECT id, organization_id, user_id, uoa_sub
    FROM organization_principals WHERE organization_id = ANY($1::uuid[])`,
  [[bound.organizationId, local.organizationId]])
  assert.equal(anchors.rows.length, 3)
  const boundAnchor = anchors.rows.find((row) => row.user_id === bound.userId)
  const localAnchor = anchors.rows.find((row) => row.user_id === local.userId)
  assert.deepEqual(
    [boundAnchor?.organization_id, boundAnchor?.uoa_sub],
    [bound.organizationId, `subject-${suffix}`],
  )
  assert.deepEqual([localAnchor?.organization_id, localAnchor?.uoa_sub], [local.organizationId, null])
  const anchorIds = new Map(anchors.rows.map((row) => [row.user_id, row.id]))

  const ambiguous = await insertOrgAndUser(successClient, {
    bound: true,
    organizationName: 'Legacy ambiguous organization',
    subject: null,
    suffix: `ambiguous-${suffix}`,
  })
  await successClient.query(`ALTER TABLE organization_members
    DISABLE TRIGGER organization_members_create_attribution_anchor`)
  await successClient.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), ambiguous.organizationId, ambiguous.userId])
  await successClient.query(`ALTER TABLE organization_members
    ENABLE TRIGGER organization_members_create_attribution_anchor`)
  await assert.rejects(
    successClient.query(anchorPreflightSql),
    /a UOA-bound member has no stable UOA subject/i,
    'the attribution migration preflight rejects a bound human without a stable subject',
  )
  const ambiguousState = await successClient.query(`
    SELECT person.email, person.display_name, principal.id AS principal_id
    FROM users person
    LEFT JOIN organization_principals principal
      ON principal.organization_id = $1 AND principal.user_id = person.id
    WHERE person.id = $2`, [ambiguous.organizationId, ambiguous.userId])
  assert.deepEqual(ambiguousState.rows[0], {
    email: ambiguous.email,
    display_name: 'Copied profile',
    principal_id: null,
  }, 'failed preflight preserves copied data and creates no partial attribution anchor')
  await successClient.query(`DELETE FROM organization_members WHERE organization_id = $1`, [ambiguous.organizationId])
  await successClient.query(`DELETE FROM organizations WHERE id = $1`, [ambiguous.organizationId])
  await successClient.query(`DELETE FROM users WHERE id = $1`, [ambiguous.userId])

  const preservedMembership = await successClient.query(`
    SELECT role, deactivated_at FROM organization_members WHERE organization_id = $1`, [bound.organizationId])
  assert.ok(preservedMembership.rows.some((row) => row.role === 'owner' && row.deactivated_at),
    'the deactivated owner projection remains intact for the dependent cutover')
  assert.ok(preservedMembership.rows.some((row) => row.role === 'member' && !row.deactivated_at),
    'the active product-row owner projection remains intact for the dependent cutover')

  await successClient.query(`DELETE FROM organization_principals WHERE organization_id = $1 AND user_id = $2`,
    [bound.organizationId, settingOwnerId])
  await assert.rejects(
    successClient.query(foreignKeyMigrationSql),
    (error: unknown) => error instanceof Error
      && 'code' in error && error.code === '23503'
      && 'constraint' in error && error.constraint === 'scoped_settings_owner_fkey',
    'the later ScopedSetting FK must fail with its concrete integrity violation',
  )
  await successClient.query('ROLLBACK')
  const restoredForeignKeys = await successClient.query(`
    SELECT constraint_row.conname, referenced.relname AS referenced_table
    FROM pg_constraint constraint_row
    JOIN pg_class referenced ON referenced.oid = constraint_row.confrelid
    WHERE constraint_row.conname IN (
      'agents_organization_id_owner_user_id_fkey', 'scoped_settings_owner_fkey')
    ORDER BY constraint_row.conname`)
  assert.deepEqual(restoredForeignKeys.rows.map((row) => [row.conname, row.referenced_table]), [
    ['agents_organization_id_owner_user_id_fkey', 'organization_members'],
    ['scoped_settings_owner_fkey', 'organization_members'],
  ], 'transaction rollback restores the earlier Agent FK after a later ScopedSetting FK fails')
  assert.equal((await successClient.query('SELECT id FROM agents WHERE id = $1', [agentId])).rows.length, 1)
  assert.equal((await successClient.query('SELECT id FROM scoped_settings WHERE id = $1', [settingId])).rows.length, 1)
  const settingAnchorId = anchorIds.get(settingOwnerId)
  assert.ok(settingAnchorId, 'the setting owner has a stable anchor before retrying the cutover')
  await successClient.query(`
    INSERT INTO organization_principals (id, organization_id, user_id, uoa_sub)
    VALUES ($1, $2, $3, $4)`, [settingAnchorId, bound.organizationId, settingOwnerId, settingOwnerSubject])

  // Populate actual pre-cutover Prisma Organization/Project/Team rows in the
  // full baseline schema. The UOA anchor project is created by the historical
  // team materializer; a second project in that same team is a genuine product
  // project and must retain its own name.
  const boundProjectId = randomUUID()
  const boundTeamId = randomUUID()
  const productProjectId = randomUUID()
  const localProjectId = randomUUID()
  const localTeamId = randomUUID()
  await successClient.query(`
    INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'UOA Team Label', $2, now(), now()),
           ($3, 'Genuine same-team product project', $2, now(), now()),
           ($4, 'Local Project Name', $5, now(), now())`,
  [boundProjectId, bound.organizationId, productProjectId, localProjectId, local.organizationId])
  await successClient.query(`
    INSERT INTO teams
      (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'UOA Team Label', $2, $3, $4, now(), now()),
           ($5, 'Local Team Name', $6, NULL, NULL, now(), now())`,
  [boundTeamId, boundProjectId, `uoa-org-bound-${suffix}`, `uoa-team-${suffix}`, localTeamId, localProjectId])
  await successClient.query('UPDATE projects SET team_id = $2 WHERE id = $1', [boundProjectId, boundTeamId])
  await successClient.query('UPDATE projects SET team_id = $2 WHERE id = $1', [productProjectId, boundTeamId])
  await successClient.query('UPDATE projects SET team_id = $2 WHERE id = $1', [localProjectId, localTeamId])
  await successClient.query(`
    INSERT INTO team_members (id, team_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'owner', now()), ($4, $5, $6, 'admin', now())`,
  [randomUUID(), boundTeamId, bound.userId, randomUUID(), localTeamId, local.userId])
  await successClient.query(`
    INSERT INTO project_members (id, project_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'owner', now()), ($4, $5, $3, 'member', now()),
           ($6, $7, $8, 'admin', now())`,
  [randomUUID(), boundProjectId, bound.userId, randomUUID(), productProjectId,
    randomUUID(), localProjectId, local.userId])
  await successClient.query(`UPDATE projects SET team_id = $2 WHERE id = $1`, [boundProjectId, localTeamId])
  await assert.rejects(
    successClient.query(hierarchyMigrationSql),
    /resolve ambiguous anchor ownership before retrying/i,
    'hierarchy migration refuses a bound team whose anchor project is assigned to another team',
  )
  await successClient.query('ROLLBACK')
  const rejectedUpgradeState = await successClient.query(`
    SELECT project.name, column_info.is_nullable
    FROM projects AS project
    CROSS JOIN information_schema.columns AS column_info
    WHERE project.id = $1
      AND column_info.table_schema = $2
      AND column_info.table_name = 'projects'
      AND column_info.column_name = 'name'`, [boundProjectId, successSchema])
  assert.deepEqual(rejectedUpgradeState.rows[0], { name: 'UOA Team Label', is_nullable: 'NO' },
    'failed preflight rolls back earlier DDL and does not clear hierarchy labels')
  await successClient.query(`UPDATE projects SET team_id = $2 WHERE id = $1`, [boundProjectId, boundTeamId])

  const malformedProjectId = randomUUID()
  const malformedTeamId = randomUUID()
  await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Legacy partial-binding fixture', $2, now(), now())`, [malformedProjectId, local.organizationId])
  // Represent a legacy/corrupt partial binding and prove the final migration
  // independently refuses the exact state also reported by operator preflight.
  await successClient.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Legacy partial team label', $2, 'orphan-uoa-org', NULL, now(), now())`,
  [malformedTeamId, malformedProjectId])
  const preflightIssues = await successClient.query(projectionIssueQuery)
  assert.ok(preflightIssues.rows.some((row) => row.issue === 'team_organization_binding_mismatch'),
    'the read-only operator preflight identifies a partially bound team')
  const rejectedProjectionUpgrade = migrateDeploy(join(prismaDir, 'schema.prisma'), successSchema)
  assert.notEqual(rejectedProjectionUpgrade.status, 0,
    'the actual migration must stop on a partial team binding')
  assert.equal((await successClient.query(`SELECT migration_name FROM _prisma_migrations
    WHERE finished_at IS NULL AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1`)).rows[0].migration_name,
  '20261016150000_remove_uoa_membership_projections',
  'the failed Prisma upgrade is parked at the final contraction migration')
  assert.equal((await successClient.query('SELECT count(*) FROM organization_members WHERE organization_id = $1',
    [bound.organizationId])).rows[0].count, '2',
  'failed final preflight leaves bound projection rows intact')
  assert.equal((await successClient.query(`SELECT count(*) FROM pg_trigger
    WHERE tgname = 'organization_members_bound_projection_guard'`)).rows[0].count,
  '0', 'failed final preflight leaves none of the final write guards installed')
  const rolledBackMigration = migrateResolveRolledBack(join(prismaDir, 'schema.prisma'), successSchema,
    '20261016150000_remove_uoa_membership_projections')
  assert.equal(rolledBackMigration.status, 0,
    ['failed migration recovery did not resolve the rolled-back transaction:',
      rolledBackMigration.stdout, rolledBackMigration.stderr].join('\n'))
  await successClient.query('DELETE FROM teams WHERE id = $1', [malformedTeamId])
  await successClient.query('DELETE FROM projects WHERE id = $1', [malformedProjectId])

  const foreignKeyMigration = migrateDeploy(join(prismaDir, 'schema.prisma'), successSchema)
  assert.equal(foreignKeyMigration.status, 0,
    `product attribution FK migration failed:\n${foreignKeyMigration.stdout}\n${foreignKeyMigration.stderr}`)
  const anchorsAfterFkCutover = await successClient.query(`
    SELECT id, user_id FROM organization_principals WHERE organization_id = ANY($1::uuid[])`,
  [[bound.organizationId, local.organizationId]])
  assert.deepEqual(
    anchorsAfterFkCutover.rows.map((row) => [row.user_id, row.id])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    [...anchorIds.entries()]
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    'FK cutover keeps every stable attribution anchor intact',
  )

  const foreignKeys = await successClient.query(`
    SELECT constraint_row.conname, referenced.relname AS referenced_table
    FROM pg_constraint constraint_row
    JOIN pg_class referenced ON referenced.oid = constraint_row.confrelid
    WHERE constraint_row.contype = 'f'
      AND constraint_row.conname = ANY($1::text[])
    ORDER BY constraint_row.conname`, [[
    'agents_organization_id_owner_user_id_fkey',
    'model_subscriptions_organization_id_user_id_fkey',
    'scoped_settings_owner_fkey',
    'cloud_browser_connections_organization_id_user_id_fkey',
    'browser_cookie_imports_actor_tenant_fkey',
    'agent_browsers_principal_fkey',
    'agent_browser_logins_organization_id_user_id_fkey',
    'mailbox_connections_organization_id_owner_user_id_fkey',
    'local_inference_hosts_custodian_fkey',
  ]])
  assert.equal(foreignKeys.rows.length, 9)
  assert.ok(foreignKeys.rows.every((row) => row.referenced_table === 'organization_principals'))

  const hierarchyOrganizations = await successClient.query(
    `SELECT id, name FROM organizations WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [[bound.organizationId, local.organizationId]])
  assert.deepEqual(hierarchyOrganizations.rows.map((row) => row.name).sort(),
    [null, `Org local-${suffix}`].sort(),
    'the actual upgrade clears only the UOA organization label')
  const hierarchyTeams = await successClient.query(
    `SELECT id, name, external_team_id FROM teams WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [[boundTeamId, localTeamId]])
  assert.deepEqual(hierarchyTeams.rows.map((row) => row.name).sort(), [null, 'Local Team Name'].sort(),
    'the actual upgrade clears only the UOA team label')
  const hierarchyProjects = await successClient.query(
    `SELECT id, name, team_id FROM projects WHERE id = ANY($1::uuid[])`,
    [[boundProjectId, productProjectId, localProjectId]])
  const projectNameById = new Map(hierarchyProjects.rows.map((row) => [row.id, row.name]))
  assert.equal(projectNameById.get(boundProjectId), null,
    'the actual upgrade clears the historically fabricated UOA team anchor')
  assert.equal(projectNameById.get(productProjectId), 'Genuine same-team product project',
  'the actual upgrade clears the materialized UOA anchor but preserves a separate same-team product project')
  assert.equal(projectNameById.get(localProjectId), 'Local Project Name',
    'the actual upgrade preserves unbound local project names')
  const retainedLocalMemberships = await successClient.query(`
    SELECT (SELECT count(*) FROM organization_members WHERE organization_id = $1) AS organization_members,
           (SELECT count(*) FROM team_members WHERE team_id = $2) AS team_members,
           (SELECT count(*) FROM project_members WHERE project_id = $3) AS project_members`,
  [local.organizationId, localTeamId, localProjectId])
  assert.deepEqual(retainedLocalMemberships.rows[0], {
    organization_members: '1', team_members: '1', project_members: '1',
  }, 'the actual migration preserves all unbound local membership rows')
  const boundProjectionCounts = await successClient.query(`
    SELECT (SELECT count(*) FROM organization_members WHERE organization_id = $1) AS organization_members,
           (SELECT count(*) FROM team_members WHERE team_id = $2) AS team_members,
           (SELECT count(*) FROM project_members WHERE project_id = $3) AS anchor_project_members,
           (SELECT count(*) FROM project_members WHERE project_id = $4) AS product_project_members`,
  [bound.organizationId, boundTeamId, boundProjectId, productProjectId])
  assert.deepEqual(boundProjectionCounts.rows[0], {
    organization_members: '0', team_members: '0', anchor_project_members: '0', product_project_members: '1',
  }, 'the final cut removes bound membership projections but preserves genuine same-team project grants')
  await assert.rejects(
    successClient.query(`INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), bound.organizationId, bound.userId]),
    (error: { code?: string }) => error.code === '23514',
    'bound OrganizationMember projection inserts are blocked after cutover',
  )
  await assert.rejects(
    successClient.query(`UPDATE organization_members SET organization_id = $1
      WHERE organization_id = $2 AND user_id = $3`, [bound.organizationId, local.organizationId, local.userId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a local membership into a bound tenant is blocked',
  )
  await assert.rejects(
    successClient.query(`INSERT INTO team_members (id, team_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), boundTeamId, bound.userId]),
    (error: { code?: string }) => error.code === '23514',
    'bound TeamMember projection inserts are blocked after cutover',
  )
  await assert.rejects(
    successClient.query(`UPDATE team_members SET team_id = $1 WHERE team_id = $2 AND user_id = $3`,
      [boundTeamId, localTeamId, local.userId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a local team membership into a bound team is blocked',
  )
  await assert.rejects(
    successClient.query(`INSERT INTO project_members (id, project_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), boundProjectId, bound.userId]),
    (error: { code?: string }) => error.code === '23514',
    'UOA anchor project membership projection inserts are blocked after cutover',
  )
  await assert.rejects(
    successClient.query(`UPDATE project_members SET project_id = $1
      WHERE project_id = $2 AND user_id = $3`, [boundProjectId, productProjectId, bound.userId]),
    (error: { code?: string }) => error.code === '23514',
    'moving a real project grant to the UOA anchor is blocked',
  )
  await assert.rejects(
    successClient.query(`UPDATE projects SET team_id = $1 WHERE id = $2`, [localTeamId, boundProjectId]),
    (error: { code?: string }) => error.code === '23514',
    'a bound team anchor cannot be reassigned to a different team after cutover',
  )
  await successClient.query(`UPDATE organization_members SET role = 'member'
    WHERE organization_id = $1 AND user_id = $2`, [local.organizationId, local.userId])
  await successClient.query(`UPDATE team_members SET role = 'member'
    WHERE team_id = $1 AND user_id = $2`, [localTeamId, local.userId])
  await successClient.query(`UPDATE project_members SET role = 'member'
    WHERE project_id = $1 AND user_id = $2`, [productProjectId, bound.userId])
  await assert.rejects(
    successClient.query(`UPDATE projects SET name = 'copied again' WHERE id = $1`, [boundProjectId]),
    (error: { code?: string }) => error.code === '23514',
    'the actual upgrade installs the bound anchor project name guard',
  )
  await successClient.query(`UPDATE projects SET name = 'Product rename' WHERE id = $1`, [productProjectId])
  assert.equal((await successClient.query(`SELECT name FROM projects WHERE id = $1`, [productProjectId])).rows[0].name,
    'Product rename', 'the actual upgrade keeps names writable on genuine same-team projects')
  await assert.rejects(
    successClient.query(`UPDATE users SET display_name = 'copied again' WHERE id = $1`, [bound.userId]),
    (error: { code?: string }) => error.code === '23514',
    'the actual upgrade prevents bound UOA profiles from being copied back into User',
  )
  await successClient.query(`UPDATE users SET display_name = 'Local profile remains editable' WHERE id = $1`, [local.userId])
  const localProfile = await successClient.query('SELECT display_name FROM users WHERE id = $1', [local.userId])
  assert.equal(localProfile.rows[0].display_name,
    'Local profile remains editable', 'unbound local profiles remain product-owned')

  const raceClient = await connectSchema(successSchema)
  try {
    const raceOrganizationId = randomUUID()
    const raceProjectId = randomUUID()
    const raceTeamId = randomUUID()
    const raceUserId = randomUUID()
    await successClient.query(`INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Race Org', now())`,
      [raceOrganizationId])
    await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
      VALUES ($1, 'Race Project', $2, now(), now())`, [raceProjectId, raceOrganizationId])
    await successClient.query(`INSERT INTO teams (id, name, project_id, created_at, updated_at)
      VALUES ($1, 'Race Team', $2, now(), now())`, [raceTeamId, raceProjectId])
    await successClient.query(`INSERT INTO users (id, updated_at) VALUES ($1, now())`, [raceUserId])
    await raceClient.query('BEGIN')
    await raceClient.query(`INSERT INTO team_members (id, team_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), raceTeamId, raceUserId])
    const bindRace = successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [raceOrganizationId, `uoa-org-race-${suffix}`])
      .then(() => ({ code: null as string | null }), (error: { code?: string }) => ({ code: error.code ?? null }))
    const bindWait = await Promise.race([
      bindRace.then(() => 'settled'),
      new Promise<'waiting'>((resolveWait) => setTimeout(() => resolveWait('waiting'), 100)),
    ])
    assert.equal(bindWait, 'waiting', 'organization binding waits for a local team membership insert')
    await raceClient.query('COMMIT')
    assert.deepEqual(await bindRace, { code: '23514' },
      'organization binding rejects after the in-flight local membership commits')
    assert.equal((await successClient.query('SELECT external_org_id FROM organizations WHERE id = $1',
      [raceOrganizationId])).rows[0].external_org_id, null,
    'concurrent membership and organization binding cannot both commit')
  } finally {
    await raceClient.query('ROLLBACK').catch(() => undefined)
    await raceClient.end()
  }

  const profileRaceOrganizationId = randomUUID()
  const profileRaceUserId = randomUUID()
  await successClient.query(`INSERT INTO organizations (id, name, updated_at)
    VALUES ($1, 'Profile race org', now())`, [profileRaceOrganizationId])
  await successClient.query(`INSERT INTO users (id, email, display_name, updated_at)
    VALUES ($1, 'profile-race@example.test', 'Local profile', now())`, [profileRaceUserId])
  await successClient.query(`INSERT INTO organization_principals (id, organization_id, user_id, created_at)
    VALUES ($1, $2, $3, now())`, [randomUUID(), profileRaceOrganizationId, profileRaceUserId])
  const profileRaceClient = await connectSchema(successSchema)
  try {
    await profileRaceClient.query('BEGIN')
    await profileRaceClient.query(`UPDATE users SET display_name = 'Concurrent local edit' WHERE id = $1`,
      [profileRaceUserId])
    const bindRace = successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [profileRaceOrganizationId, `uoa-org-profile-race-${suffix}`])
      .then(() => ({ code: null as string | null }), (error: { code?: string }) => ({ code: error.code ?? null }))
    const bindWait = await Promise.race([
      bindRace.then(() => 'settled'),
      new Promise<'waiting'>((resolveWait) => setTimeout(() => resolveWait('waiting'), 100)),
    ])
    assert.equal(bindWait, 'waiting', 'tenant binding waits for an in-flight local profile write')
    await profileRaceClient.query('COMMIT')
    assert.deepEqual(await bindRace, { code: '23514' },
      'tenant binding rejects the committed local profile and unmapped principal')
    const raceState = await successClient.query(`SELECT organization.external_org_id, person.display_name
      FROM organizations AS organization JOIN users AS person ON person.id = $2
      WHERE organization.id = $1`, [profileRaceOrganizationId, profileRaceUserId])
    assert.deepEqual(raceState.rows[0], { external_org_id: null, display_name: 'Concurrent local edit' },
      'a local profile write and UOA tenant binding cannot both commit')
  } finally {
    await profileRaceClient.query('ROLLBACK').catch(() => undefined)
    await profileRaceClient.end()
  }

  const anchorRaceOrganizationId = randomUUID()
  const anchorRaceProjectId = randomUUID()
  const anchorRaceUserId = randomUUID()
  await successClient.query(`INSERT INTO organizations (id, name, external_org_id, updated_at)
    VALUES ($1, NULL, $2, now())`, [anchorRaceOrganizationId, `uoa-org-anchor-race-${suffix}`])
  await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, NULL, $2, now(), now())`, [anchorRaceProjectId, anchorRaceOrganizationId])
  await successClient.query(`INSERT INTO users (id, uoa_sub, updated_at) VALUES ($1, $2, now())`,
    [anchorRaceUserId, `subject-anchor-race-${suffix}`])
  const unmappedProjectId = randomUUID()
  await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Product project without a team', $2, now(), now())`,
  [unmappedProjectId, anchorRaceOrganizationId])
  await assert.rejects(
    successClient.query(`INSERT INTO teams (id, name, project_id, created_at, updated_at)
      VALUES ($1, 'Unmapped local team', $2, now(), now())`, [randomUUID(), unmappedProjectId]),
    (error: { code?: string }) => error.code === '23514',
    'a bound organization cannot acquire an unbound local team hierarchy row',
  )
  const anchorRaceClient = await connectSchema(successSchema)
  try {
    await anchorRaceClient.query('BEGIN')
    await anchorRaceClient.query(`INSERT INTO project_members (id, project_id, user_id, role, created_at)
      VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), anchorRaceProjectId, anchorRaceUserId])
    const teamBinding = successClient.query(`INSERT INTO teams
      (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
      VALUES ($1, NULL, $2, $3, $4, now(), now())`,
    [randomUUID(), anchorRaceProjectId, `uoa-org-anchor-race-${suffix}`, `uoa-team-anchor-race-${suffix}`])
      .then(() => ({ code: null as string | null }), (error: { code?: string }) => ({ code: error.code ?? null }))
    const teamWait = await Promise.race([
      teamBinding.then(() => 'settled'),
      new Promise<'waiting'>((resolveWait) => setTimeout(() => resolveWait('waiting'), 100)),
    ])
    assert.equal(teamWait, 'waiting', 'binding a UOA team waits for an in-flight project grant')
    await anchorRaceClient.query('COMMIT')
    assert.deepEqual(await teamBinding, { code: '23514' },
      'team binding refuses a project grant committed concurrently')
    assert.equal((await successClient.query('SELECT count(*) FROM teams WHERE project_id = $1',
      [anchorRaceProjectId])).rows[0].count, '0', 'the ambiguous team binding is not committed')
    assert.equal((await successClient.query('SELECT count(*) FROM project_members WHERE project_id = $1',
      [anchorRaceProjectId])).rows[0].count, '1', 'the genuine project grant remains intact')
  } finally {
    await anchorRaceClient.query('ROLLBACK').catch(() => undefined)
    await anchorRaceClient.end()
  }

  await successClient.query(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
    [bound.organizationId, [bound.userId, settingOwnerId]])
  assert.equal((await successClient.query(`
    SELECT id FROM organization_principals
    WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
  [bound.organizationId, [bound.userId, settingOwnerId]])).rows.length, 2,
  'stable anchors survive removal of UOA-derived organization membership')
  assert.equal((await successClient.query('SELECT id FROM agents WHERE id = $1', [agentId])).rows.length, 1,
    'Agent attribution survives source membership removal')
  assert.equal((await successClient.query('SELECT id FROM scoped_settings WHERE id = $1', [settingId])).rows.length, 1,
    'ScopedSetting attribution survives source membership removal')

  await assert.rejects(
    successClient.query(`UPDATE users SET uoa_sub = 'replacement-subject' WHERE id = $1`, [bound.userId]),
    /stable UOA subject cannot be changed or removed/i,
  )
  await assert.rejects(
    successClient.query(`UPDATE organizations SET external_org_id = NULL WHERE id = $1`, [bound.organizationId]),
    /identity is immutable and cannot be changed or unbound/i,
  )
  // A local principal can acquire a stable reference only as part of an
  // explicit tenant-binding migration; setting the tenant's IdP in place
  // cannot silently reinterpret its existing local anchor.
  await assert.rejects(
    successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [local.organizationId, `uoa-org-new-${suffix}`]),
    /mapped principals without copied profile or credential fields/i,
    'a local copied profile also prevents tenant rebinding before membership checks',
  )
  const memberGuardOrganizationId = randomUUID()
  const memberGuardUserId = randomUUID()
  await successClient.query(`INSERT INTO organizations (id, name, updated_at)
    VALUES ($1, 'Local membership guard tenant', now())`, [memberGuardOrganizationId])
  await successClient.query(`INSERT INTO users (id, uoa_sub, updated_at)
    VALUES ($1, $2, now())`, [memberGuardUserId, `mapped-local-${suffix}`])
  await successClient.query(`INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`,
  [randomUUID(), memberGuardOrganizationId, memberGuardUserId])
  await assert.rejects(
    successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [memberGuardOrganizationId, `uoa-org-member-guard-${suffix}`]),
    /without local membership projections/i,
    'an existing local organization membership cannot be carried into a bound tenant',
  )
  assert.equal((await successClient.query('SELECT external_org_id FROM organizations WHERE id = $1',
    [memberGuardOrganizationId])).rows[0].external_org_id, null,
  'membership refusal leaves the tenant unbound')
  const populatedConversionOrganizationId = randomUUID()
  const populatedConversionProjectId = randomUUID()
  const populatedConversionTeamId = randomUUID()
  await successClient.query(`INSERT INTO organizations (id, name, updated_at)
    VALUES ($1, 'Populated local tenant', now())`, [populatedConversionOrganizationId])
  await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Local team project', $2, now(), now())`,
  [populatedConversionProjectId, populatedConversionOrganizationId])
  await successClient.query(`INSERT INTO teams (id, name, project_id, created_at, updated_at)
    VALUES ($1, 'Local team', $2, now(), now())`, [populatedConversionTeamId, populatedConversionProjectId])
  await assert.rejects(
    successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [populatedConversionOrganizationId, `uoa-org-populated-${suffix}`]),
    /empty organization with no existing teams/i,
    'a local tenant with teams cannot be rebound in place; create the bound tenant first',
  )
  assert.equal((await successClient.query('SELECT external_org_id FROM organizations WHERE id = $1',
    [populatedConversionOrganizationId])).rows[0].external_org_id, null,
  'a refused populated-tenant conversion leaves its binding unchanged')
  const conversionOrganizationId = randomUUID()
  const conversionProjectId = randomUUID()
  await successClient.query(`INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Converted Tenant', now())`,
    [conversionOrganizationId])
  await successClient.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Genuine Nessie grant', $2, now(), now())`, [conversionProjectId, conversionOrganizationId])
  await successClient.query(`INSERT INTO project_members (id, project_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), conversionProjectId, bound.userId])
  await successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
    [conversionOrganizationId, `uoa-org-conversion-${suffix}`])
  assert.equal((await successClient.query('SELECT name FROM projects WHERE id = $1', [conversionProjectId])).rows[0].name,
    'Genuine Nessie grant', 'binding an empty tenant preserves the product-owned project name')
  assert.equal((await successClient.query(`SELECT count(*) FROM project_members WHERE project_id = $1`,
    [conversionProjectId])).rows[0].count, '1',
  'binding an empty tenant preserves genuine Nessie project grants')
  const emptyOrganizationId = randomUUID()
  await successClient.query(`
    INSERT INTO organizations (id, name, updated_at) VALUES ($1, NULL, now())`, [emptyOrganizationId])
  await successClient.query(`
    UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
  [emptyOrganizationId, `uoa-org-empty-${suffix}`])
  await assert.rejects(
    successClient.query(`INSERT INTO organization_principals (organization_id, user_id, uoa_sub)
      VALUES ($1, $2, $3)`, [emptyOrganizationId, local.userId, 'unmapped-local-subject']),
    (error: { code?: string }) => error.code === '23514',
    'a user carrying local profile fields cannot be bound as a UOA principal',
  )
  await assert.rejects(
    successClient.query(`INSERT INTO users (id, email, display_name, uoa_sub, updated_at)
      VALUES ($1, 'copied@example.test', 'Copied profile', 'new-uoa-subject', now())`, [randomUUID()]),
    (error: { code?: string }) => error.code === '23514',
    'a UOA-subject user cannot acquire durable copied profile fields',
  )
  const newBoundUserId = randomUUID()
  await successClient.query(`
    INSERT INTO users (id, uoa_sub, updated_at) VALUES ($1, $2, now())`,
  [newBoundUserId, `subject-empty-${suffix}`])
  await successClient.query(`
    INSERT INTO organization_principals (organization_id, user_id, uoa_sub)
    VALUES ($1, $2, $3)`,
  [emptyOrganizationId, newBoundUserId, `subject-empty-${suffix}`])
  const newBoundAnchor = await successClient.query(`
    SELECT uoa_sub FROM organization_principals WHERE organization_id = $1 AND user_id = $2`,
  [emptyOrganizationId, newBoundUserId])
  assert.equal(newBoundAnchor.rows[0].uoa_sub, `subject-empty-${suffix}`,
    'a fresh empty tenant can bind and admit a subject-backed principal')

})
