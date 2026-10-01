import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { loadFixture, SERVING_LOGINS, validateLiveFixture } from './protected-test-environment.mjs'
import { runServingCommand } from './with-protected-test-fixture.mjs'

const { Client } = createRequire(resolve(import.meta.dirname, '../packages/db/package.json'))('pg')
const createClient = (url) => new Client({ connectionString: url })

test('fresh published protected fixture and child boundary use real PostgreSQL', async (t) => {
  const fixture = await loadFixture(process.env.NESSIE_TEST_FIXTURE_FILE)
  const offline = createClient(fixture.MIGRATION_DATABASE_URL)
  await offline.connect()
  try {
    await t.test('all five independently authenticated serving classes match the current closed catalogue', async () => {
      await validateLiveFixture(fixture, createClient)
    })
    await t.test('the independent offline migrator is refused as a serving class', async () => {
      for (const [, , class_] of SERVING_LOGINS) {
        assert.equal((await offline.query('SELECT security.check_closed_catalogue($1) AS safe', [class_])).rows[0].safe, false)
      }
    })
    await t.test('runtime cannot act as AUTH, POLICY, DISPATCH or DESCRIPTOR', async () => {
      const client = createClient(fixture.DATABASE_URL)
      await client.connect()
      try {
        for (const [, , class_] of SERVING_LOGINS.slice(1)) {
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [class_])).rows[0].safe, false)
        }
        assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', ['nessie_runtime'])).rows[0].safe, true)
      } finally { await client.end() }
    })
    await t.test('a real mixed-role login is refused and cleanup restores its original class', async () => {
      const role = `${fixture.NESSIE_TEST_DATABASE_ROLE_PREFIX}_runtime`
      assert.match(role, /^[a-z][a-z0-9_]+$/)
      await offline.query(`GRANT nessie_auth_control TO "${role}"`)
      try { await assert.rejects(validateLiveFixture(fixture, createClient), /configuration refused/) }
      finally { await offline.query(`REVOKE nessie_auth_control FROM "${role}"`) }
      await validateLiveFixture(fixture, createClient)
    })
    await t.test('an unadmitted restricted content query cannot expose an offline seeded organization', async () => {
      const { rows: [{ id }] } = await offline.query(`INSERT INTO organizations(id,name,updated_at)
        VALUES(gen_random_uuid(),'Owned CI boundary probe',now()) RETURNING id`)
      const client = createClient(fixture.DATABASE_URL)
      await client.connect()
      try {
        try {
          const result = await client.query('SELECT id FROM organizations WHERE id=$1::uuid', [id])
          assert.equal(result.rows.length, 0)
        } catch (error) { assert.equal(error.code, '42501') }
      } finally {
        await client.end()
        await offline.query('DELETE FROM organizations WHERE id=$1::uuid', [id])
      }
    })
    await t.test('a real serving/tool child sees the exact serving fixture and no offline/admin/alternate material', async () => {
      const child = `import assert from 'node:assert/strict';
        for(const key of ['MIGRATION_DATABASE_URL','NESSIE_TEST_ADMIN_DATABASE_URL','PGPASSWORD','PGUSER',
          'NESSIE_TEST_FIXTURE_FILE','NESSIE_WORKER_TEST_FIXTURE_FILE','NESSIE_CHAOS_TEST_FIXTURE_FILE'])
          assert.equal(process.env[key],undefined);
        const urls=['DATABASE_URL','AUTH_CONTROL_DATABASE_URL','POLICY_CONTROL_DATABASE_URL',
          'DISPATCH_CONTROL_DATABASE_URL','DESCRIPTOR_CONTROL_DATABASE_URL'].map(key=>new URL(process.env[key]));
        assert.equal(new Set(urls.map(url=>url.pathname)).size,1);
        assert.equal(new Set(urls.map(url=>url.username)).size,5);
        assert.ok(process.env.NESSIE_SCOPE_SIGNING_KEY_FILE);`
      assert.equal(await runServingCommand({ command: process.execPath, arguments_: ['--input-type=module', '-e', child],
        env: { ...process.env, MIGRATION_DATABASE_URL: fixture.MIGRATION_DATABASE_URL,
          NESSIE_TEST_ADMIN_DATABASE_URL: 'admin-private-sentinel', PGPASSWORD: 'pg-private-sentinel' }, spawnChild: spawn }), 0)
    })
  } finally { await offline.end() }
})
