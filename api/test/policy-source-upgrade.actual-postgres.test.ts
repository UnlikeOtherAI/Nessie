import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; policy source upgrade proof cannot skip.`)
  return value
}
const orderedCorrections = [
  '20260930121530_original_policy_source_prerequisite',
  '20260930130130_retire_policy_source_prerequisite',
  '20260930130230_original_policy_claim_source_acl',
]

test('ordered policy source corrections preserve the installed final verifier and restricted ACLs', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  const offline = new Client(url)
  await offline.connect()
  const snapshot = async () => (await offline.query(`SELECT pg_get_functiondef(p.oid) AS definition,
    p.proacl::text AS acl,p.proowner::regrole::text AS owner,c.definition_digest,c.privilege_digest
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    JOIN security.protected_catalogue c ON c.schema_name=n.nspname AND c.object_name=p.proname
      AND c.object_kind='function' AND c.signature=p.proargtypes::text
    WHERE p.oid='security.claim_control_source_metadata(jsonb)'::regprocedure`)).rows[0]
  try {
    await t.test('portable fixture guard refuses shared databases, mixed servers and unbound login prefixes', async () => {
      for (const change of [
        { variable: 'MIGRATION_DATABASE_URL', field: 'pathname', value: '/nessie_shared' },
        { variable: 'AUTH_CONTROL_DATABASE_URL', field: 'pathname', value: '/nessie_other' },
        { variable: 'POLICY_CONTROL_DATABASE_URL', field: 'hostname', value: 'foreign-fixture.example' },
        { variable: 'DISPATCH_CONTROL_DATABASE_URL', field: 'username', value: 'unbound_login' },
      ] as const) {
        const source = new URL(required(change.variable))
        source[change.field] = change.value
        assert.throws(() => requireIsolatedAuthFixture({ ...process.env, [change.variable]: source.toString() }))
      }
      assert.throws(() => requireIsolatedAuthFixture({ ...process.env, DESCRIPTOR_CONTROL_DATABASE_URL: undefined }))
      assert.throws(() => requireIsolatedAuthFixture({ ...process.env, NESSIE_TEST_DATABASE_ROLE_PREFIX: undefined }))
    })
    await t.test('existing final original-source bytes and ACLs survive the same ordered upgrade path', async () => {
      const before = await snapshot()
      assert.ok(before)
      assert.equal(before.owner, 'nessie_dispatch_broker_owner')
      assert.match(before.definition, /DECLARE job security\.job_claim_receipts/)
      for (const name of orderedCorrections) await offline.query(await readFile(
        new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'))
      assert.deepEqual(await snapshot(), before)
      assert.equal((await offline.query('SELECT security.claim_control_source_metadata($1::jsonb) AS source',
        [JSON.stringify({ kind: 'job_receipt', issuerId: 'dispatch' })])).rows[0].source, null)
    })
    await t.test('only private NOLOGIN broker/verifier roles receive source execution', async () => {
      for (const role of ['nessie_scope_verifier', 'nessie_auth_broker_owner', 'nessie_policy_broker_owner']) {
        const result = await offline.query(`SELECT r.rolcanlogin,
          has_function_privilege(r.oid,'security.claim_control_source_metadata(jsonb)','EXECUTE') AS admitted
          FROM pg_roles r WHERE r.rolname=$1`, [role])
        assert.deepEqual(result.rows[0], { rolcanlogin: false, admitted: true })
      }
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const url = new URL(required(variable))
        const client = new Client(url.toString())
        await client.connect()
        try {
          assert.equal((await client.query('SELECT has_function_privilege(current_user,$1,\'EXECUTE\') AS admitted',
            ['security.claim_control_source_metadata(jsonb)'])).rows[0].admitted, false)
          await assert.rejects(client.query("SELECT security.claim_control_source_metadata('{}'::jsonb)"), { code: '42501' })
          const class_ = variable === 'DATABASE_URL' ? 'nessie_runtime'
            : `nessie_${variable.split('_')[0]!.toLowerCase()}_control`
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS closed', [class_])).rows[0].closed,
            true)
        } finally { await client.end() }
      }
    })
  } finally { await offline.end() }
})
