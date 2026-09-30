import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { createProductWebhookKeyFingerprint, recordProductWebhookKeyComparison } from '@nessie/db'
import type { ProductWebhookSecret } from '@prisma/client'
import { Client } from 'pg'

import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '../src/secret-crypto.js'
import { createQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('actual restricted PostgreSQL authenticates only the original encrypted Team webhook pointer', async (t) => {
  const f = await createQueueTeamFixture()
  const offline = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
  await offline.connect()
  const ring = { activeVersion: 'comparison-fixture-v1', keys: { 'comparison-fixture-v1': 'fixture-only-at-rest-root' } }
  const secrets = ['A-only-webhook-secret', 'B-only-webhook-secret']
  const rows: ProductWebhookSecret[] = []
  let originalWire = ''
  try {
    await t.test('comparison rejects whitespace normalization instead of sealing different credential bytes', async () => {
      for (const secret of ['', ' leading', 'trailing ', '\tkey', 'key\n']) {
        await assert.rejects(createProductWebhookKeyFingerprint(secret), /Invalid webhook comparison input/)
      }
    })
    await t.test('normal scoped writes seal separate encrypted pointers in sibling Teams', async () => {
      for (const index of [0, 1] as const) rows.push(await f.runTeam(index, () => f.db.$transaction(async (tx) => {
        const encrypted = encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.productWebhook, secrets[index]!)
        const row = await tx.productWebhookSecret.create({ data: {
          organizationId: f.organization.id, teamId: f.teams[index]!.id, productSlug: 'deepsignal', ...encrypted,
        } })
        const intercept = { $queryRawUnsafe: async <T>(sql: string, ...values: unknown[]): Promise<T> => {
          if (index === 0 && sql.startsWith('SELECT security.record_product_webhook_key_comparison')) {
            originalWire = String(values[0])
          }
          return tx.$queryRawUnsafe<T>(sql, ...values)
        } }
        await recordProductWebhookKeyComparison(intercept, row, secrets[index]!)
        return row
      })))
      assert.ok(originalWire)
      for (const [index, row] of rows.entries()) {
        const metadata = await offline.query(`SELECT organization_id,team_id,envelope_digest,
          encryption_key_version,comparison_key_version,fingerprint,row_updated_ms
          FROM security.product_webhook_key_comparisons WHERE secret_id=$1`, [row.id])
        assert.equal(metadata.rows.length, 1)
        assert.equal(metadata.rows[0].organization_id, f.organization.id)
        assert.equal(metadata.rows[0].team_id, f.teams[index]!.id)
        assert.equal(metadata.rows[0].encryption_key_version, ring.activeVersion)
        const comparison = await createProductWebhookKeyFingerprint(secrets[index]!)
        assert.equal(metadata.rows[0].fingerprint, comparison.fingerprint)
        assert.ok(!JSON.stringify(metadata.rows).includes(secrets[index]!))
        assert.ok(!JSON.stringify(metadata.rows).includes(row.ciphertext))
      }
      assert.notEqual((await createProductWebhookKeyFingerprint(secrets[0]!)).fingerprint,
        (await createProductWebhookKeyFingerprint(secrets[1]!)).fingerprint)
    })
    assert.equal(rows.length, 2, 'Both genuine scoped writes must succeed before adversarial pointer checks.')
    await t.test('offline restoration attests only a verified active encrypted Team pointer', async () => {
      const row = rows[0]!
      const comparison = await createProductWebhookKeyFingerprint(secrets[0]!)
      await offline.query('DELETE FROM security.product_webhook_key_comparisons WHERE secret_id=$1', [row.id])
      await offline.query('SELECT security.install_product_webhook_key_comparison($1::uuid,$2,$3)',
        [row.id, comparison.comparisonKeyVersion, comparison.fingerprint])
      const restored = await offline.query('SELECT fingerprint FROM security.product_webhook_key_comparisons WHERE secret_id=$1',
        [row.id])
      assert.equal(restored.rows[0]?.fingerprint, comparison.fingerprint)
      await assert.rejects(offline.query('SELECT security.install_product_webhook_key_comparison($1::uuid,$2,$3)',
        [row.id, 'inactive-key-version', comparison.fingerprint]))
      await assert.rejects(offline.query('SELECT security.install_product_webhook_key_comparison($1::uuid,$2,$3)',
        [f.teams[1]!.id, comparison.comparisonKeyVersion, comparison.fingerprint]))
    })
    await t.test('the one-shot migrator authenticates and rotates envelopes without disclosing credentials', async () => {
      const version = 'comparison-fixture-v2'
      const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(
          new URL('../../../api/src/db/attest-product-webhook-keys-cli.ts', import.meta.url))], {
          env: { ...process.env, NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: version,
            NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ ...ring.keys, [version]: 'fixture-only-new-at-rest-root' }) },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        child.stdout.on('data', (chunk) => { output += String(chunk) })
        child.stderr.on('data', (chunk) => { output += String(chunk) })
        child.once('error', reject)
        child.once('close', (code) => { resolve({ code, output }) })
      })
      assert.equal(result.code, 0, result.output)
      assert.match(result.output, /^Attested \d+ verified Team webhook pointers; re-encrypted \d+\.\n$/)
      for (const [index, original] of rows.entries()) {
        assert.ok(!result.output.includes(secrets[index]!))
        assert.ok(!result.output.includes(original.ciphertext))
        rows[index] = await f.runTeam(index as 0 | 1,
          () => f.db.productWebhookSecret.findUniqueOrThrow({ where: { id: original.id } }))
        assert.equal(rows[index]!.ciphertext.split('.')[1], version)
        const metadata = await offline.query('SELECT encryption_key_version,fingerprint FROM '
          + 'security.product_webhook_key_comparisons WHERE secret_id=$1', [original.id])
        assert.equal(metadata.rows[0]?.encryption_key_version, version)
        const comparison = await createProductWebhookKeyFingerprint(secrets[index]!)
        assert.equal(metadata.rows[0]?.fingerprint, comparison.fingerprint)
      }
    })
    await t.test('a scoped human cannot attest a guessed sibling pointer or caller owner tuple', () => f.runTeam(0, async () => {
      await assert.rejects(f.db.$transaction((tx) => recordProductWebhookKeyComparison(tx, rows[1]!, secrets[1]!)))
      await assert.rejects(f.db.$transaction((tx) => recordProductWebhookKeyComparison(tx,
        { ...rows[1]!, organizationId: f.organization.id, teamId: f.teams[0]!.id }, secrets[1]!)))
    }))
    await t.test('stale encrypted-pointer attestation rolls back the attempted replacement', () => f.runTeam(0, async () => {
      const original = rows[0]!
      await assert.rejects(f.db.$transaction(async (tx) => {
        await tx.productWebhookSecret.update({ where: { id: original.id }, data:
          encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.productWebhook, 'replacement') })
        await recordProductWebhookKeyComparison(tx, original, secrets[0]!)
      }))
      assert.equal((await f.db.productWebhookSecret.findUniqueOrThrow({ where: { id: original.id } })).ciphertext,
        original.ciphertext)
    }))
    await t.test('captured signatures cannot cross a pooled transaction or survive tampering', () => f.runTeam(0, async () => {
      for (const wire of [originalWire, originalWire.slice(0, -1) + (originalWire.endsWith('0') ? '1' : '0')]) {
        const result = await f.db.$transaction((tx) => tx.$queryRawUnsafe<Array<{ recorded: boolean }>>(
          'SELECT security.record_product_webhook_key_comparison($1) AS recorded', wire,
        ))
        assert.equal(result[0]?.recorded, false)
      }
    }))
    await t.test('runtime and all control logins cannot enumerate, forge or directly compare private metadata', async () => {
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client({ connectionString: process.env[variable] })
        await client.connect()
        try {
          for (const sql of ['SELECT * FROM security.product_webhook_key_comparisons',
            "SELECT security.product_webhook_key_separation('guessed','" + 'a'.repeat(64) + "')",
            "SELECT security.install_product_webhook_key_comparison('" + rows[0]!.id + "','guessed','" + 'a'.repeat(64) + "')",
            "UPDATE security.product_webhook_key_comparisons SET fingerprint='" + 'a'.repeat(64) + "'"]) {
            await assert.rejects(client.query(sql), { code: '42501' })
          }
        } finally { await client.end() }
      }
    })
    await t.test('revoking the original SID prevents later pointer writes and signatures', async () => {
      await f.revokeOriginalSession()
      await assert.rejects(f.runTeam(0, () => f.db.$transaction((tx) =>
        recordProductWebhookKeyComparison(tx, rows[0]!, secrets[0]!))))
    })
  } finally {
    await f.offlineFixture.productWebhookSecret.deleteMany({ where: { organizationId: f.organization.id } })
    await offline.end()
    await f.close()
  }
})
