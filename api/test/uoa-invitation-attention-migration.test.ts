import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const migrationSql = readFileSync(resolve(
  import.meta.dirname,
  '../prisma/migrations/20261016130000_uoa_invitation_attention_references/migration.sql',
), 'utf8')

emptyDbTest('scrubs UOA invitation snapshots while retaining references and local alert state', async (t) => {
  const schema = `uoa_invite_alert_${randomUUID().replaceAll('-', '')}`
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET search_path TO "${schema}"`)
  t.after(async () => {
    await client.query('ROLLBACK').catch(() => undefined)
    try { await client.query(`DROP SCHEMA "${schema}" CASCADE`) } finally { await client.end() }
  })
  await client.query(`
    CREATE TABLE user_alerts (
      id uuid PRIMARY KEY, kind text NOT NULL, metadata jsonb, read_at timestamptz,
      event_key text
    )`)
  const invitationId = randomUUID()
  const readAt = '2026-10-14T12:00:00Z'
  await client.query(`INSERT INTO user_alerts VALUES ($1, 'team_invitation', $2::jsonb, $3, 'invite:1')`, [
    invitationId,
    JSON.stringify({ inviteId: 'invite-1', organizationId: 'uoa-org', teamId: 'uoa-team',
      teamName: 'Copied team', orgName: 'Copied org', invitedBy: 'Copied person',
      expiresAt: '2026-10-17T00:00:00Z' }),
    readAt,
  ])
  const unrelatedId = randomUUID()
  const unrelatedMetadata = { teamName: 'product-owned metadata' }
  await client.query(`INSERT INTO user_alerts VALUES ($1, 'mention', $2::jsonb, NULL, 'mention:1')`, [
    unrelatedId, JSON.stringify(unrelatedMetadata),
  ])

  await client.query(migrationSql)
  const invitation = await client.query('SELECT metadata, read_at, event_key FROM user_alerts WHERE id = $1', [
    invitationId,
  ])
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
