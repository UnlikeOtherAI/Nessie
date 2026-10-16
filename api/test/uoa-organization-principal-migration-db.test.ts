import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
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

const insertOrgAndUser = async (
  client: pg.Client,
  input: { bound: boolean; subject: string | null; suffix: string },
) => {
  const organizationId = randomUUID()
  const userId = randomUUID()
  const email = `${input.suffix}@example.test`
  await client.query(`
    INSERT INTO organizations (id, name, external_org_id, updated_at)
    VALUES ($1, $2, $3, now())`,
  [organizationId, `Org ${input.suffix}`, input.bound ? `uoa-org-${input.suffix}` : null])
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
  const badSchema = `uoa_anchor_bad_${suffix}`
  const successClient = await createSchema(successSchema)
  t.after(async () => {
    await successClient.query(`DROP SCHEMA "${successSchema}" CASCADE`)
    await successClient.end()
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
  assert.equal(anchors.rows.length, 2)
  const boundAnchor = anchors.rows.find((row) => row.user_id === bound.userId)
  const localAnchor = anchors.rows.find((row) => row.user_id === local.userId)
  assert.deepEqual(
    [boundAnchor?.organization_id, boundAnchor?.uoa_sub],
    [bound.organizationId, `subject-${suffix}`],
  )
  assert.deepEqual([localAnchor?.organization_id, localAnchor?.uoa_sub], [local.organizationId, null])
  const anchorIds = new Map(anchors.rows.map((row) => [row.user_id, row.id]))

  const preservedMembership = await successClient.query(`
    SELECT role, deactivated_at FROM organization_members WHERE organization_id = $1`, [bound.organizationId])
  assert.equal(preservedMembership.rows[0].role, 'owner')
  assert.ok(preservedMembership.rows[0].deactivated_at, 'the live-membership projection remains intact for the dependent cutover')

  const agentId = randomUUID()
  const settingId = randomUUID()
  await successClient.query(`
    INSERT INTO agents (id, name, organization_id, owner_user_id, updated_at)
    VALUES ($1, 'Retained owner agent', $2, $3, now())`,
  [agentId, bound.organizationId, bound.userId])
  await successClient.query(`
    INSERT INTO scoped_settings
      (id, organization_id, scope, user_id, key, value, updated_by_user_id, updated_at)
    VALUES ($1, $2, 'user', $3, 'retained.preference', '"kept"'::jsonb, $3, now())`,
  [settingId, bound.organizationId, bound.userId])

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

  await successClient.query(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`,
    [bound.organizationId, bound.userId])
  const retainedProducts = await successClient.query(`
    SELECT 'agent' AS kind, id FROM agents WHERE id = $1
    UNION ALL
    SELECT 'setting' AS kind, id FROM scoped_settings WHERE id = $2`, [agentId, settingId])
  assert.deepEqual(
    retainedProducts.rows.map((row) => row.kind).sort(),
    ['agent', 'setting'],
    'product-owned rows survive removal of the bound membership after their FKs move to the anchor',
  )
  const retainedAnchor = await successClient.query(`
    SELECT id, uoa_sub FROM organization_principals WHERE organization_id = $1 AND user_id = $2`,
  [bound.organizationId, bound.userId])
  assert.deepEqual([retainedAnchor.rows[0]?.id, retainedAnchor.rows[0]?.uoa_sub],
    [anchorIds.get(bound.userId), `subject-${suffix}`])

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
  await successClient.query(`UPDATE users SET uoa_sub = $2 WHERE id = $1`, [local.userId, `new-sub-${suffix}`])
  await assert.rejects(
    successClient.query(`UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
      [local.organizationId, `uoa-org-new-${suffix}`]),
    /lacks a matching stable UOA subject/i,
  )
  const emptyOrganizationId = randomUUID()
  await successClient.query(`
    INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Empty tenant', now())`, [emptyOrganizationId])
  await successClient.query(`
    UPDATE organizations SET external_org_id = $2 WHERE id = $1`,
  [emptyOrganizationId, `uoa-org-empty-${suffix}`])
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

  const badClient = await createSchema(badSchema)
  t.after(async () => {
    await badClient.query(`DROP SCHEMA "${badSchema}" CASCADE`)
    await badClient.end()
  })
  const badBefore = prepareMigrations(badSchema, false)
  try {
    const baseline = migrateDeploy(join(badBefore, 'schema.prisma'), badSchema)
    assert.equal(baseline.status, 0, `ambiguous baseline migration failed:\n${baseline.stdout}\n${baseline.stderr}`)
  } finally {
    rmSync(badBefore, { recursive: true, force: true })
  }
  const ambiguous = await insertOrgAndUser(badClient, {
    bound: true,
    subject: null,
    suffix: `ambiguous-${suffix}`,
  })
  await badClient.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now())`, [randomUUID(), ambiguous.organizationId, ambiguous.userId])
  const rejected = migrateDeploy(join(prismaDir, 'schema.prisma'), badSchema)
  assert.notEqual(rejected.status, 0, 'migration must refuse a bound human without a stable subject')
  assert.match(`${rejected.stdout}\n${rejected.stderr}`, /a UOA-bound member has no stable UOA subject/i)
})

emptyDbTest('rolls back the product FK migration when attribution is missing', async (t) => {
  const suffix = randomUUID().replaceAll('-', '')
  const schema = `uoa_fk_rollback_${suffix}`
  const client = await createSchema(schema)
  t.after(async () => {
    await client.query(`DROP SCHEMA "${schema}" CASCADE`)
    await client.end()
  })
  const before = prepareMigrations(schema, false)
  try {
    const baseline = migrateDeploy(join(before, 'schema.prisma'), schema)
    assert.equal(baseline.status, 0, `baseline migration failed:\n${baseline.stdout}\n${baseline.stderr}`)
  } finally {
    rmSync(before, { recursive: true, force: true })
  }

  const owner = await insertOrgAndUser(client, {
    bound: true,
    subject: `subject-owner-${suffix}`,
    suffix: `owner-${suffix}`,
  })
  const settingOwner = await insertOrgAndUser(client, {
    bound: true,
    subject: `subject-setting-${suffix}`,
    suffix: `setting-${suffix}`,
  })
  await client.query(`
    INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
    VALUES ($1, $2, $3, 'member', now()), ($4, $5, $6, 'member', now())`,
  [randomUUID(), owner.organizationId, owner.userId, randomUUID(), settingOwner.organizationId, settingOwner.userId])
  const agentId = randomUUID()
  await client.query(`
    INSERT INTO agents (id, name, organization_id, owner_user_id, updated_at)
    VALUES ($1, 'Migration rollback fixture', $2, $3, now())`, [agentId, owner.organizationId, owner.userId])
  const settingId = randomUUID()
  await client.query(`
    INSERT INTO scoped_settings
      (id, organization_id, scope, user_id, key, updated_by_user_id, created_at, updated_at)
    VALUES ($1, $2, 'user', $3, 'migration.rollback', $3, now(), now())`,
  [settingId, settingOwner.organizationId, settingOwner.userId])

  const throughAnchor = prepareMigrations(schema, true)
  try {
    const deployed = migrateDeploy(join(throughAnchor, 'schema.prisma'), schema)
    assert.equal(deployed.status, 0, `attribution migration failed:\n${deployed.stdout}\n${deployed.stderr}`)
  } finally {
    rmSync(throughAnchor, { recursive: true, force: true })
  }
  await client.query(`DELETE FROM organization_principals WHERE organization_id = $1 AND user_id = $2`,
    [settingOwner.organizationId, settingOwner.userId])

  const failed = migrateDeploy(join(prismaDir, 'schema.prisma'), schema)
  assert.notEqual(failed.status, 0, 'FK cutover must refuse an orphaned product attribution')
  assert.match(`${failed.stdout}\n${failed.stderr}`, /foreign key constraint/i)
  const original = await client.query(`
    SELECT referenced.relname AS referenced_table
    FROM pg_constraint constraint_row
    JOIN pg_class referenced ON referenced.oid = constraint_row.confrelid
    WHERE constraint_row.conname IN (
      'agents_organization_id_owner_user_id_fkey', 'scoped_settings_owner_fkey')
    ORDER BY constraint_row.conname`)
  assert.deepEqual(original.rows.map((row) => [row.conname, row.referenced_table]), [
    ['agents_organization_id_owner_user_id_fkey', 'organization_members'],
    ['scoped_settings_owner_fkey', 'organization_members'],
  ], 'transaction rollback restores the earlier Agent FK after a later ScopedSetting FK fails')
  const agent = await client.query(`SELECT id FROM agents WHERE id = $1`, [agentId])
  assert.equal(agent.rows.length, 1, 'the Agent row survives a refused FK migration')
  const setting = await client.query(`SELECT id FROM scoped_settings WHERE id = $1`, [settingId])
  assert.equal(setting.rows.length, 1, 'the ScopedSetting row survives a refused FK migration')
})
