import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { createAuthControlAdmitter, createProductWebhookKeyFingerprint,
  disconnectControlPools, getDispatchControl, type AdmittedAuthControl } from '@nessie/db'
import { encryptWithKeyRing } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import { z } from 'zod'

import { runWorkerControlPurposeActions } from '../../packages/runtime/src/worker-control-purpose-actions.js'
import type { WorkerControlTickProof } from '../../packages/runtime/src/worker-control-purpose.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; fixed worker purpose proof cannot skip.`)
  return value
}
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const bootSchema = z.object({ id: z.string().uuid(), generation: z.number().int(), expiresAt: z.number() }).strict()

test('fixed deployment comparison uses the original boot and current tick on restricted PostgreSQL', async (t) => {
  const url = required('MIGRATION_DATABASE_URL')
  assert.equal(new URL(url).pathname, '/nessie_team_isolation_db_api_0930_5d2d4476')
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const bootIds: string[] = []
  const secrets: string[] = []
  const org = await fixture.organization.create({ data: { externalOrgId: `purpose-${randomUUID()}` } })
  const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
  } })))
  const originalAppKey = process.env.DEEPSIGNAL_MCP_APP_KEY
  const originalMode = process.env.NESSIE_MODE
  process.env.DEEPSIGNAL_MCP_APP_KEY = `dsk_${randomBytes(24).toString('base64url')}`
  const deployment = await createAuthControlAdmitter({ verify: async () => ({ kind: 'deployment_service',
    issuerId: 'nessie.deployment.service.v1', evidenceDigest: digest(required('NESSIE_SCOPE_AUDIENCE')),
    expiresAt: Date.now() + 30_000 }) }).admit(null)
  const createBoot = async () => {
    const instance = randomUUID()
    const token = randomBytes(32).toString('hex')
    const boot = bootSchema.parse(await getDispatchControl().registerWorkerBoot(deployment,
      { workerInstanceId: instance, token }))
    bootIds.push(boot.id)
    const source = createAuthControlAdmitter({ verify: async () => ({ kind: 'worker_boot', issuerId: 'dispatch',
      principalId: instance, authorityRef: boot.id, authorityFence: String(boot.generation),
      evidenceDigest: digest(token), expiresAt: Math.min(boot.expiresAt, Date.now() + 30_000) }) })
    return { token, boot, acquire: () => source.admit(null) }
  }
  const original = await createBoot()
  const other = await createBoot()
  const tick = await getDispatchControl().claimControlTick(await original.acquire(), {
    workerBootId: original.boot.id, workerBootToken: original.token, kind: 'deepsignal_key_separation',
  }) as Omit<WorkerControlTickProof, 'workerBootToken'> | null
  assert.ok(tick)
  const proof: WorkerControlTickProof = { ...tick, workerBootToken: original.token }
  const run = () => original.acquire().then((cap) =>
    runWorkerControlPurposeActions(cap, proof, 'deepSignalKeySeparation', original.acquire))
  const ring = { activeVersion: 'worker-purpose-fixture-v1', keys: { 'worker-purpose-fixture-v1': 'fixture-at-rest-key' } }
  const rows = await Promise.all(teams.map((team, index) => {
    const secret = `team-${index}-${randomUUID()}`
    secrets.push(secret)
    return fixture.productWebhookSecret.create({ data: { organizationId: org.id, teamId: team.id,
      productSlug: 'deepsignal', isolationState: 'active', ...encryptWithKeyRing(ring, 'product.webhook', secret) } })
  }))
  const attest = async (index: number) => {
    const comparison = await createProductWebhookKeyFingerprint(secrets[index]!)
    await offline.query('SELECT security.install_product_webhook_key_comparison($1::uuid,$2,$3)',
      [rows[index]!.id, comparison.comparisonKeyVersion, comparison.fingerprint])
  }
  try {
    await t.test('only exact local deployment mode and absent key bytes allow the fixed disabled branch', async () => {
      const app = process.env.DEEPSIGNAL_MCP_APP_KEY
      delete process.env.DEEPSIGNAL_MCP_APP_KEY
      for (const mode of [undefined, 'hosted', 'LOCAL', ' local ']) {
        if (mode === undefined) delete process.env.NESSIE_MODE
        else process.env.NESSIE_MODE = mode
        await assert.rejects(run())
      }
      process.env.NESSIE_MODE = 'local'
      await run()
      process.env.DEEPSIGNAL_MCP_APP_KEY = ''
      await run()
      process.env.DEEPSIGNAL_MCP_APP_KEY = ' '
      await assert.rejects(run())
      process.env.DEEPSIGNAL_MCP_APP_KEY = ` ${app}`
      await assert.rejects(run())
      process.env.DEEPSIGNAL_MCP_APP_KEY = app
      await assert.rejects(run()) // Configured local still requires sealed separation.
      await assert.rejects(runWorkerControlPurposeActions(await original.acquire(), proof,
        'deepSignalKeySeparation', async () => {
          delete process.env.DEEPSIGNAL_MCP_APP_KEY
          return original.acquire()
        }))
      process.env.DEEPSIGNAL_MCP_APP_KEY = app
    })
    await t.test('the original tick succeeds only with sealed current Team pointers', async () => {
      await assert.rejects(run())
      await attest(0)
      await assert.rejects(run())
      await attest(1)
      await run()
    })
    await t.test('changed encrypted pointer, stale stamp and reused application key refuse', async () => {
      await fixture.productWebhookSecret.update({ where: { id: rows[0]!.id },
        data: encryptWithKeyRing(ring, 'product.webhook', secrets[0]!) })
      await assert.rejects(run())
      await attest(0)
      await run()
      const app = process.env.DEEPSIGNAL_MCP_APP_KEY
      process.env.DEEPSIGNAL_MCP_APP_KEY = secrets[1]!
      await assert.rejects(run())
      process.env.DEEPSIGNAL_MCP_APP_KEY = app
      await run()
    })
    await t.test('copied scope, foreign boot and changed exact tick proofs cannot complete', async () => {
      const cap = await original.acquire()
      await assert.rejects(runWorkerControlPurposeActions({ ...cap } as AdmittedAuthControl,
        proof, 'deepSignalKeySeparation', async () => ({ ...cap } as AdmittedAuthControl)))
      await assert.rejects(runWorkerControlPurposeActions(cap, proof, 'deepSignalKeySeparation', other.acquire))
      for (const change of [{ nonce: randomBytes(32).toString('hex') }, { fence: 'f'.repeat(64) },
        { workerBootId: other.boot.id }, { receiptId: randomUUID() }, { workerBootToken: other.token },
        { tickKind: 'registry_sync' }]) {
        await assert.rejects(runWorkerControlPurposeActions(cap, { ...proof, ...change },
          'deepSignalKeySeparation', original.acquire))
      }
      await assert.rejects(runWorkerControlPurposeActions(cap, proof, 'registrySync', original.acquire))
    })
    await t.test('all serving/control logins refuse raw private comparison metadata', async () => {
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(required(variable))
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT * FROM security.product_webhook_key_comparisons'), { code: '42501' })
          await assert.rejects(client.query("SELECT security.product_webhook_key_separation('x',$1)",
            ['a'.repeat(64)]), { code: '42501' })
        } finally { await client.end() }
      }
    })
    await t.test('original tick retirement immediately before the broker refuses completion', async () => {
      const cap = await original.acquire()
      await assert.rejects(runWorkerControlPurposeActions(cap, proof, 'deepSignalKeySeparation', async () => {
        const retired = await offline.query('UPDATE security.control_tick_claims'
          + ' SET issued_at=now()-interval \'2 minutes\',lease_expires_at=now()-interval \'1 second\''
          + ' WHERE id=$1 AND worker_boot_id=$2 AND fence=$3', [proof.receiptId, proof.workerBootId, proof.fence])
        assert.equal(retired.rowCount, 1)
        return original.acquire()
      }), { code: '42501' })
      await assert.rejects(run(), { code: '42501' })
    })
  } finally {
    if (originalAppKey === undefined) delete process.env.DEEPSIGNAL_MCP_APP_KEY
    else process.env.DEEPSIGNAL_MCP_APP_KEY = originalAppKey
    if (originalMode === undefined) delete process.env.NESSIE_MODE
    else process.env.NESSIE_MODE = originalMode
    await offline.query('DELETE FROM security.control_tick_claims WHERE worker_boot_id=ANY($1::uuid[])', [bootIds])
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [bootIds])
    await offline.query('DELETE FROM security.product_webhook_key_comparisons WHERE secret_id=ANY($1::uuid[])',
      [rows.map((row) => row.id)])
    await fixture.productWebhookSecret.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } })
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()])
  }
})
