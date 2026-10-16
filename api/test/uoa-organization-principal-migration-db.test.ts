import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { verifyBaselineDeployPreflightRefusals } from './uoa-deploy-preflight-migration-assertions.js'
import { verifyHierarchyAndProjectionCutover } from './uoa-hierarchy-and-projection-migration-assertions.js'
import {
  assertBoundSystemHomePreserved,
  insertLegacyBoundSystemHome,
} from './uoa-system-team-migration-assertions.js'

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
const projectionPreflightSql = readFileSync(
  resolve(import.meta.dirname, '../scripts/uoa-membership-projection-preflight.sql'), 'utf8')
const deployPreflightSql = readFileSync(
  resolve(import.meta.dirname, '../scripts/uoa-membership-deploy-preflight.sql'), 'utf8')
const deployPreflightQuery = deployPreflightSql.match(
  /WITH issues AS \([\s\S]*?\nSELECT issue, detail FROM issues ORDER BY issue, detail::text;/)?.[0]
assert.ok(deployPreflightQuery, 'the pre-deploy preflight has an issue-reporting query')
assert.doesNotMatch(deployPreflightSql, /organization_principals/,
  'the pre-deploy query works before the attribution migration creates its anchor table')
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

const assertPristineMigrationDatabase = async (): Promise<void> => {
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  try {
    const extensions = await client.query(`
      SELECT extension.extname, namespace.nspname AS schema
      FROM pg_extension AS extension
      JOIN pg_namespace AS namespace ON namespace.oid = extension.extnamespace
      WHERE extension.extname = 'vector'`)
    assert.deepEqual(extensions.rows, [],
      'NESSIE_TEST_EMPTY_DATABASE_URL must be a pristine disposable database; pgvector is installed by history')
  } finally {
    await client.end()
  }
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
  await assertPristineMigrationDatabase()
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
  const systemHome = await insertLegacyBoundSystemHome(successClient, {
    organizationId: bound.organizationId,
    suffix,
  })
  const systemOwnerProjectId = randomUUID()
  const systemOwnerTeamId = randomUUID()
  const systemHomeProjectId = randomUUID()
  const systemHomeTeamId = randomUUID()
  await successClient.query(`INSERT INTO projects
    (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Legacy UOA team anchor', $2, now(), now()),
           ($3, 'Standalone channels', $2, now(), now())`,
  [systemOwnerProjectId, bound.organizationId, systemHomeProjectId])
  await successClient.query(`INSERT INTO teams
    (id, name, project_id, external_org_id, external_team_id, created_at, updated_at)
    VALUES ($1, 'Legacy UOA team label', $2, $3, $4, now(), now())`,
  [systemOwnerTeamId, systemOwnerProjectId, `uoa-org-bound-${suffix}`, `uoa-team-${suffix}`])
  await successClient.query('UPDATE projects SET team_id = $2 WHERE id = $1',
    [systemOwnerProjectId, systemOwnerTeamId])
  await successClient.query(`UPDATE projects SET channel_root = TRUE, team_id = $2 WHERE id = $1`,
    [systemHomeProjectId, systemOwnerTeamId])
  await successClient.query(`INSERT INTO teams
    (id, name, project_id, system_managed, created_at, updated_at)
    VALUES ($1, 'Standalone channels', $2, TRUE, now(), now())`,
  [systemHomeTeamId, systemHomeProjectId])
  await successClient.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, deactivated_at, created_at)
    VALUES ($1, $2, $3, 'owner', now(), now()), ($4, $5, $6, 'admin', null, now())`,
  [randomUUID(), bound.organizationId, bound.userId, randomUUID(), local.organizationId, local.userId])
  const legacyProfileBeforePreflight = await successClient.query(
    'SELECT email, display_name, avatar_url, pronouns, password_hash FROM users WHERE id = $1', [bound.userId])
  assert.deepEqual((await successClient.query(deployPreflightQuery)).rows, [],
    'copied profiles and structurally valid system homes pass the baseline preflight')
  assert.deepEqual(
    (await successClient.query(
      'SELECT email, display_name, avatar_url, pronouns, password_hash FROM users WHERE id = $1', [bound.userId])).rows,
    legacyProfileBeforePreflight.rows,
    'the baseline preflight leaves copied legacy profile fields untouched before migration')
  await verifyBaselineDeployPreflightRefusals({
    client: successClient,
    organizationId: bound.organizationId,
    suffix,
  })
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
  await assertBoundSystemHomePreserved(successClient, systemHome)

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
  const beforePreflight = await successClient.query(`
    SELECT person.email, person.display_name, organization.external_org_id
    FROM users AS person JOIN organizations AS organization ON organization.id = $1
    WHERE person.id = $2`, [ambiguous.organizationId, ambiguous.userId])
  const deployIssues = await successClient.query(deployPreflightQuery)
  assert.equal(deployIssues.rows[0]?.issue, 'bound_member_without_stable_subject',
    'the baseline-compatible deploy preflight reports an unmapped bound human')
  const afterPreflight = await successClient.query(`
    SELECT person.email, person.display_name, organization.external_org_id
    FROM users AS person JOIN organizations AS organization ON organization.id = $1
    WHERE person.id = $2`, [ambiguous.organizationId, ambiguous.userId])
  assert.deepEqual(afterPreflight.rows, beforePreflight.rows,
    'a preflight refusal leaves identity data and tenant binding unchanged')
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

  await verifyHierarchyAndProjectionCutover({
    successClient,
    successSchema,
    suffix,
    bound,
    local,
    settingOwnerId,
    agentId,
    settingId,
    anchorIds,
  })
})
