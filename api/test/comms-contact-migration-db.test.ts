import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

/**
 * The contact-identities migration on a database seeded before it
 * (docs/plans/2026-09-28-comms/contact-identities/delivery.md §4, case 13):
 * the whole chain up to it is applied, pre-migration rows are written, then
 * `prisma migrate deploy` applies it and everything after it.
 *
 * It needs an EMPTY database of its own — it creates the schema — so it is
 * opt-in, the way the other whole-database suites are:
 *   NESSIE_TEST_EMPTY_DATABASE_URL=postgresql://…/empty \
 *     node --test --import tsx test/comms-contact-migration-db.test.ts
 */

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const MIGRATION = '20260928190000_comms_contact_identities'
const prismaDir = resolve(import.meta.dirname, '../prisma')
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')

const migrateDeploy = (schemaPath: string) => {
  const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schemaPath], {
    env: { ...process.env, DATABASE_URL }, encoding: 'utf8',
  })
  assert.equal(result.status, 0, `prisma migrate deploy failed:\n${result.stdout}\n${result.stderr}`)
}

emptyDbTest('streams gain identities, links move to contacts, a conflict is recorded, the old table goes', async () => {
  // 1. The chain before this migration, from a copy that stops short of it.
  const before = mkdtempSync(join(tmpdir(), 'contact-migration-'))
  try {
    cpSync(join(prismaDir, 'schema.prisma'), join(before, 'schema.prisma'))
    for (const name of readdirSync(join(prismaDir, 'migrations'))) {
      if (name === MIGRATION || (/^\d{14}_/.test(name) && name > MIGRATION)) continue
      cpSync(join(prismaDir, 'migrations', name), join(before, 'migrations', name), { recursive: true })
    }
    migrateDeploy(join(before, 'schema.prisma'))
  } finally {
    rmSync(before, { recursive: true, force: true })
  }

  // 2. Pre-migration data: one team's mailbox, three streams (two from one
  // address, one refused), and per-conversation links that disagree.
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  try {
    const id = () => randomUUID()
    const [org, project, team, endpoint, user, authority] = [id(), id(), id(), id(), id(), id()]
    const conversations = [id(), id(), id()]
    const streams = [id(), id(), id()]
    await client.query(`INSERT INTO organizations (id, name, updated_at) VALUES ($1, 'Migration org', now())`, [org])
    await client.query(`INSERT INTO users (id, email, display_name, updated_at) VALUES ($1, $2, 'Linker', now())`,
      [user, `linker-${org}@example.test`])
    await client.query(`INSERT INTO projects (id, organization_id, name, updated_at) VALUES ($1, $2, 'Clients', now())`,
      [project, org])
    await client.query(`INSERT INTO teams (id, project_id, name, updated_at) VALUES ($1, $2, 'Support', now())`,
      [team, project])
    await client.query(`
      INSERT INTO comms_endpoints (id, organization_id, team_id, provider, external_account_id, label, address, updated_at)
      VALUES ($1, $2, $3, 'email', 'mailbox-1', 'Support', 'help@example.test', now())`, [endpoint, org, team])
    await client.query(`
      INSERT INTO comms_crm_authorities (id, organization_id, team_id, provider, connection_ref, updated_at)
      VALUES ($1, $2, $3, 'hubspot', 'opaque', now())`, [authority, org, team])
    const addresses = ['"Jana Nováková" <Jana@Example.cz>', 'jana@example.cz', 'Unknown sender']
    for (const [index, address] of addresses.entries()) {
      await client.query(`INSERT INTO comms_conversations (id, organization_id, topic, updated_at)
        VALUES ($1, $2, 'Question', now())`, [conversations[index], org])
      await client.query(`
        INSERT INTO comms_streams (id, endpoint_id, external_stream_id, customer_address, created_at, updated_at)
        VALUES ($1, $2, $3, $4, now() - ($5 || ' hours')::interval, now())`,
      [streams[index], endpoint, `thread-${index}`, address, String(3 - index)])
      await client.query(`INSERT INTO comms_conversation_streams (conversation_id, stream_id) VALUES ($1, $2)`,
        [conversations[index], streams[index]])
    }
    // Two active links for one person to different records: the newer wins.
    await client.query(`
      INSERT INTO comms_customer_links
        (id, conversation_id, authority_id, provider_record_id, record_type, linked_by_user_id, linked_at)
      VALUES ($1, $2, $3, 'record-old', 'contacts', $4, now() - interval '2 days'),
             ($5, $6, $3, 'record-new', 'contacts', $4, now() - interval '1 day'),
             ($7, $8, $3, 'record-unknown', 'contacts', $4, now())`,
    [id(), conversations[0], authority, user, id(), conversations[1], id(), conversations[2]])

    // 3. This migration and everything after it, as a deploy applies them.
    migrateDeploy(join(prismaDir, 'schema.prisma'))

    const identities = await client.query(`SELECT id, contact_id, sender_key, sender_label, name_key
      FROM comms_contact_identities WHERE organization_id = $1`, [org])
    assert.equal(identities.rows.length, 1, 'one identity for one address, whatever its case')
    const identity = identities.rows[0]
    assert.equal(identity.sender_key, 'jana@example.cz')
    assert.equal(identity.sender_label, 'Jana Nováková')
    assert.equal(identity.name_key, null, 'the fold is TypeScript’s; the reconcile computes it')
    const linked = await client.query(`SELECT id, identity_id FROM comms_streams WHERE endpoint_id = $1 ORDER BY external_stream_id`,
      [endpoint])
    assert.deepEqual(linked.rows.map((row) => row.identity_id), [identity.id, identity.id, null])

    const links = await client.query(`SELECT provider_record_id, source, revoked_at FROM comms_contact_record_links
      WHERE contact_id = $1`, [identity.contact_id])
    assert.deepEqual(links.rows.map((row) => [row.provider_record_id, row.source, row.revoked_at]),
      [['record-new', 'migrated', null]])
    const conflicts = await client.query(`SELECT contact_id, conversation_id, actor_user_id, detail FROM comms_activities
      WHERE organization_id = $1 AND kind = 'contact_record_unlinked' ORDER BY detail->>'providerRecordId'`, [org])
    assert.deepEqual(conflicts.rows.map((row) => [row.detail.reason, row.detail.providerRecordId]), [
      ['migration_conflict', 'record-old'],
      ['migration_no_identity', 'record-unknown'],
    ])
    assert.equal(conflicts.rows[0].contact_id, identity.contact_id)
    assert.equal(conflicts.rows[0].actor_user_id, user)
    assert.equal(conflicts.rows[1].conversation_id, conversations[2])

    const table = await client.query(`SELECT to_regclass('public.comms_customer_links') AS name`)
    assert.equal(table.rows[0].name, null, 'the per-conversation link table is gone')
    const type = await client.query(`SELECT 1 FROM pg_type WHERE typname = 'CommsCustomerVerification'`)
    assert.equal(type.rows.length, 0)
  } finally {
    await client.end()
  }
})
