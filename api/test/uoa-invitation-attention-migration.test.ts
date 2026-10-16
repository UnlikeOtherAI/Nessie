import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const MIGRATION = '20261016130000_uoa_invitation_attention_references'
const prismaDir = resolve(import.meta.dirname, '../prisma')
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const migrationSql = readFileSync(join(prismaDir, 'migrations', MIGRATION, 'migration.sql'), 'utf8')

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

const prepareEstablishedBaseline = (schema: string): string => {
  const temporary = mkdtempSync(join(tmpdir(), `uoa-invitation-${schema}-`))
  cpSync(join(prismaDir, 'schema.prisma'), join(temporary, 'schema.prisma'))
  mkdirSync(join(temporary, 'migrations'))
  cpSync(join(prismaDir, 'migrations', 'migration_lock.toml'),
    join(temporary, 'migrations', 'migration_lock.toml'))
  for (const name of readdirSync(join(prismaDir, 'migrations'))) {
    if (!/^\d{14}_/.test(name) || name >= MIGRATION) continue
    cpSync(join(prismaDir, 'migrations', name), join(temporary, 'migrations', name), { recursive: true })
  }
  return temporary
}

emptyDbTest('scrubs populated invitation snapshots after the established schema and retains alert state', async (t) => {
  const schema = `uoa_invite_alert_${randomUUID().replaceAll('-', '')}`
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  const temporary = prepareEstablishedBaseline(schema)
  t.after(async () => {
    rmSync(temporary, { recursive: true, force: true })
    try { await client.query(`DROP SCHEMA "${schema}" CASCADE`) } finally { await client.end() }
  })
  const baseline = migrateDeploy(join(temporary, 'schema.prisma'), schema)
  assert.equal(baseline.status, 0, `established migration baseline failed:\n${baseline.stdout}\n${baseline.stderr}`)

  await client.query(`SET search_path TO "${schema}"`)
  const organizationId = randomUUID()
  const userId = randomUUID()
  await client.query(`INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Local', now())`, [organizationId])
  await client.query(`INSERT INTO users (id, email, display_name, updated_at) VALUES ($1, $2, 'Local', now())`, [
    userId, `${userId}@example.test`,
  ])
  const invitationId = randomUUID()
  const readAt = '2026-10-14T12:00:00Z'
  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, read_at, event_key)
    VALUES ($1, $2, $3, 'team_invitation', $4::jsonb, $5, 'invite:1')`, [
    invitationId, organizationId, userId,
    JSON.stringify({ inviteId: 'invite-1', organizationId: 'uoa-org', teamId: 'uoa-team',
      teamName: 'Copied team', orgName: 'Copied org', invitedBy: 'Copied person',
      expiresAt: '2026-10-17T00:00:00Z' }),
    readAt,
  ])
  const unrelatedId = randomUUID()
  const unrelatedMetadata = { teamName: 'product-owned metadata' }
  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, event_key)
    VALUES ($1, $2, $3, 'mention', $4::jsonb, 'mention:1')`, [
    unrelatedId, organizationId, userId, JSON.stringify(unrelatedMetadata),
  ])

  await client.query(migrationSql)
  const invitation = await client.query(
    'SELECT metadata, read_at, event_key FROM user_alerts WHERE id = $1', [invitationId],
  )
  assert.deepEqual(invitation.rows[0], {
    metadata: { inviteId: 'invite-1', organizationId: 'uoa-org', teamId: 'uoa-team' },
    read_at: new Date(readAt), event_key: 'invite:1',
  })
  assert.deepEqual((await client.query('SELECT metadata FROM user_alerts WHERE id = $1', [unrelatedId])).rows[0], {
    metadata: unrelatedMetadata,
  }, 'the scrub is scoped to invitation alerts')
  await assert.rejects(client.query(
    `UPDATE user_alerts SET metadata = metadata || '{"teamName":"reintroduced"}'::jsonb WHERE id = $1`,
    [invitationId],
  ), (error: { code?: string }) => error.code === '23514')
})
