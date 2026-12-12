import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Pool } from 'pg'
import type { PrismaClient } from '@prisma/client'
import { startDeviceAuthorization, pollDeviceAuthorization, confirmDeviceAuthorization } from '../src/services/model-subscription-device.js'

test('old pending exchange and confirmation refuse before vault access; new starts never reach provider', async () => {
  const state = { provider: 'openai_codex', payload: { pendingSecretName: 'legacy-pending', pendingAccountId: 'legacy-account' },
    expiresAt: new Date(Date.now() + 60_000) }
  const deps = { prisma: { modelSubscriptionAuthState: { findFirst: async () => state } } as unknown as PrismaClient,
    secretStore: { read: async () => { throw new Error('vault must not be read') },
      write: async () => { throw new Error('vault must not be written') }, remove: async () => undefined } }
  const input = { organizationId: 'org', userId: 'owner', stateToken: 'old-state-token' }
  const expected = { code: 'MODEL_SUBSCRIPTION_PROVIDER_RETIRED' }
  await assert.rejects(startDeviceAuthorization(deps, { ...input, providerKey: 'openai_codex' }), expected)
  await assert.rejects(pollDeviceAuthorization(deps, input), expected)
  await assert.rejects(confirmDeviceAuthorization(deps, input), expected)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('immutable cutover retires active/pending grants and epochs, preserves selections/history and rejects resurrection', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const client = await pool.connect()
  const schema = `retirement_${randomUUID().replaceAll('-', '')}`
  try {
    await client.query('BEGIN')
    await client.query(`CREATE SCHEMA ${schema}`)
    for (const table of ['model_subscriptions', 'model_subscription_credentials',
      'model_subscription_auth_states']) {
      await client.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING CONSTRAINTS)`)
    }
    await client.query(`CREATE TABLE ${schema}.model_subscription_vault_tombstones (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      user_id uuid NOT NULL,
      vault_secret_name text NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      last_error text,
      created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)
    await client.query(`SET LOCAL search_path = ${schema}, public`)
    const account = randomUUID(), kimi = randomUUID(), organization = randomUUID(), owner = randomUUID()
    await client.query(`INSERT INTO model_subscriptions
      (id, organization_id, user_id, provider, provider_account_id, credential_epoch, refresh_claimed_at, updated_at)
      VALUES ($1,$3,$4,'openai-codex','legacy-account',7,now(),now()),($2,$3,$4,'kimi','kimi-account',2,NULL,now())`,
    [account, kimi, organization, owner])
    await client.query(`INSERT INTO model_subscription_credentials
      (id, subscription_id, vault_reference, vault_secret_name, updated_at)
      VALUES ($1,$2,'vault://legacy/custom','legacy-custom-secret',now())`, [randomUUID(), account])
    await client.query(`INSERT INTO model_subscription_auth_states
      (token, organization_id, user_id, provider, payload, expires_at, poll_lease_until)
      VALUES ('paused-confirm',$1,$2,'openai-codex',
        '{"pendingSecretName":"custom-pending-secret","pendingAccountId":"legacy-account","pollState":{"code":"test-only"}}',now()+interval '1 hour',now()),
        ('paused-exchange',$1,$2,'openai-codex','{"pollState":{"code":"test-only"}}',now()+interval '1 hour',now())`,
    [organization, owner])
    // Historical selections/pins remain meaningful, even though that lane is now refused.
    await client.query('CREATE TABLE saved_selection (subscription_id uuid, epoch int, model text)')
    await client.query("INSERT INTO saved_selection VALUES ($1,7,'legacy-model')", [account])
    const migration = readFileSync(new URL('../prisma/historical-test-fixtures/20261013120000_retire_server_codex/migration.sql', import.meta.url), 'utf8')
      .replace(/\bBEGIN;\s*/, '').replace(/COMMIT;\s*$/, '')
    await client.query(migration)
    const rows = (await client.query('SELECT id,status,credential_epoch,health_reason FROM model_subscriptions')).rows
    assert.deepEqual(rows.find((r) => r.id === account), { id: account, status: 'disconnected',
      credential_epoch: 8, health_reason: 'provider_rejected' })
    assert.equal(rows.find((r) => r.id === kimi)?.status, 'active')
    assert.equal((await client.query('SELECT * FROM model_subscription_credentials')).rowCount, 0)
    const states = (await client.query('SELECT consumed_at,payload,poll_lease_until FROM model_subscription_auth_states')).rows
    assert.ok(states.every((r) => r.consumed_at && r.poll_lease_until === null && r.payload.retired === true))
    const names = (await client.query('SELECT vault_secret_name FROM model_subscription_vault_tombstones')).rows.map((r) => r.vault_secret_name)
    assert.deepEqual(names.sort(), ['legacy-custom-secret', 'custom-pending-secret', `model-subscription-${account}`,
      'pending-paused-confirm', 'pending-paused-exchange'].sort())
    assert.equal((await client.query('SELECT * FROM saved_selection')).rows[0]?.epoch, 7)
    // A resumed old refresh CAS has no effect. A paused old confirmation cannot
    // regain authority; the process stop proof is what also prevents vault writes.
    assert.equal((await client.query('UPDATE model_subscriptions SET credential_epoch=8 WHERE id=$1 AND credential_epoch=7', [account])).rowCount, 0)
    await client.query('SAVEPOINT stale_confirm')
    await assert.rejects(client.query("UPDATE model_subscriptions SET status='active' WHERE id=$1", [account]), /Server Codex retired/)
    await client.query('ROLLBACK TO SAVEPOINT stale_confirm')
    await client.query('SAVEPOINT stale_pointer')
    await assert.rejects(client.query(`INSERT INTO model_subscription_credentials
      (id,subscription_id,vault_reference,vault_secret_name,updated_at) VALUES ($1,$2,'vault://resurrect','resurrect',now())`,
    [randomUUID(), account]), /credential authority retired/)
    await client.query('ROLLBACK TO SAVEPOINT stale_pointer')
    await client.query('SAVEPOINT stale_device')
    await assert.rejects(client.query("UPDATE model_subscription_auth_states SET consumed_at=NULL WHERE token='paused-exchange'"), /device authorization retired/)
    await client.query('ROLLBACK TO SAVEPOINT stale_device')
    assert.equal((await client.query('SELECT status FROM model_subscriptions WHERE id=$1', [kimi])).rows[0]?.status, 'active')
  } finally {
    await client.query('ROLLBACK')
    client.release()
    await pool.end()
  }
})
