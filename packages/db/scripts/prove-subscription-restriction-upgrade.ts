import assert from 'node:assert/strict'
import { Client } from 'pg'

// This read-only check follows a full ordered upgrade with explicit owned
// pre-correction seeds. A clean install has no historical cohort to prove.
const url = new URL(process.env.MIGRATION_DATABASE_URL ?? '')
const prefix = process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX
assert.ok(prefix && url.username.startsWith(prefix))
assert.match(url.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
const client = new Client({ connectionString: url.toString() })
await client.connect()
try {
  const rows = (await client.query<{ epoch: number; state: string; reason: string | null }>(`
    SELECT r.epoch,r.isolation_state AS state,q.reason_code AS reason
    FROM model_subscription_model_restrictions r JOIN model_subscriptions s ON s.id=r.subscription_id
    LEFT JOIN security.quarantine_entries q ON q.table_name='model_subscription_model_restrictions'
      AND q.row_locator->>'subscriptionId'=r.subscription_id::text AND (q.row_locator->>'epoch')::int=r.epoch
    WHERE s.provider_account_id LIKE 'restriction-cutover-%' ORDER BY r.epoch,r.model`)).rows
  assert.equal(rows.length, 4, 'The owned full upgrade requires its four explicit historical cases.')
  assert.equal(rows.filter((row) => row.state === 'active' && row.epoch === 1).length, 1)
  assert.equal(rows.filter((row) => row.state === 'quarantined'
    && row.reason === 'SUBSCRIPTION_MODEL_PARENT_OR_EPOCH_UNPROVEN').length, 3)
  process.stdout.write('Four owned historical restriction cases proved: one original parent, three quarantined.\n')
} finally { await client.end() }
