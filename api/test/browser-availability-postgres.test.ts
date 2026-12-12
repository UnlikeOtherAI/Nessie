import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { CloudBrowserError } from '@nessie/browser-cloud'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { registerBrowserCloudConnectionRoutes } from '../src/routes/browser-cloud-connections.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('member availability distinguishes provider, tariff, access and temporary billing failures', async t => {
  const f = await commsSourceFixture(t)
  const app = Fastify()
  let failure: unknown
  let reads = 0
  const { actor } = await f.identity(0)
  const providerProject = randomUUID()
  const connection = await f.prisma.cloudBrowserConnection.create({ data: {
    scope: 'platform', organizationId: null, projectId: providerProject,
    apiKeyRef: `fixture-${randomUUID()}`, createdByUserId: f.people[0]!.id,
  } })
  registerBrowserCloudConnectionRoutes(app, {
    prisma: f.prisma, encryptionKeyRing: 'synthetic-availability-secret',
    requireActorContext: () => actor, requireUserActor: () => true,
  } as unknown as RouteDeps, async () => {
    reads++
    if (failure) throw failure
    return { policy_id: 'policy', project_id: providerProject, currency: 'USD',
      provider_price_per_hour: '0.12', customer_price_per_minute: '0.0022', markup_bps: 1000,
      minimum_seconds: 60, rounding_seconds: 60, valid_until: new Date(Date.now() + 3600_000).toISOString() }
  })
  const availability = async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/executors/browser-cloud/availability' })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data
  }
  try {
    for (const [status, reason] of [['disabled', 'provider_setup_required'],
      ['needs_attention', 'provider_attention']] as const) {
      await f.prisma.cloudBrowserConnection.update({ where: { id: connection.id }, data: { status } })
      assert.deepEqual(await availability(), { available: false, reason, tariff: null })
    }
    assert.equal(reads, 0)
    await f.prisma.cloudBrowserConnection.update({ where: { id: connection.id }, data: { status: 'active' } })
    for (const [error, reason] of [
      [new CloudBrowserError('CLOUD_BROWSER_BILLING_SETUP_REQUIRED', 'Expired tariff'), 'billing_setup_required'],
      [new CloudBrowserError('CLOUD_BROWSER_BILLING_ACCESS_REQUIRED', 'Revoked access'), 'billing_access_required'],
      [new Error('Billing timed out'), 'billing_unavailable'],
    ] as const) {
      failure = error
      assert.deepEqual(await availability(), { available: false, reason, tariff: null })
    }
    failure = null
    assert.deepEqual(await availability(), { available: true, reason: 'ready',
      tariff: { pricePerMinute: '0.0022', minimumSeconds: 60, roundingSeconds: 60 } })
  } finally {
    await app.close()
    await f.prisma.cloudBrowserConnection.delete({ where: { id: connection.id } })
  }
})
