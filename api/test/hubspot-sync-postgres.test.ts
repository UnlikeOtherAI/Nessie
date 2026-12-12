import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Prisma } from '@prisma/client'
import { createPgSecretStore, createMcpSecretResolver } from '@nessie/mcp-manage'
import { HubSpotSyncDecisionSchema } from '@nessie/schemas'
import {
  connectSync,
  disconnectSync,
  saveSyncConfig,
  syncSettings,
} from '../src/services/hubspot-sync/configuration.js'
import { listSyncItems, reviewSyncItem } from '../src/services/hubspot-sync/preview.js'
import { stepSyncRun } from '../src/services/hubspot-sync/runner.js'
import {
  assertSyncFence,
  claimSyncStep,
  resolveSyncRun,
  startSyncRun,
  transitionSyncRun,
  withSyncFence,
} from '../src/services/hubspot-sync/runs.js'
import { resolveSyncScope } from '../src/services/hubspot-sync/scope.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
import { registerHubSpotSyncRoutes } from '../src/routes/hubspot-sync.js'
import type { RouteDeps } from '../src/routes/types.js'
import { record, ring, withSyncFixture } from './hubspot-sync-fixture.js'
const dbTest = process.env.DATABASE_URL ? test : test.skip
const errorCode = (code: string) => (error: unknown) =>
  error instanceof HubSpotSyncError && error.code === code
const scan = async (fixture: Parameters<Parameters<typeof withSyncFixture>[0]>[0], id: string, maxSteps = 100) => {
  for (let step = 0; step < maxSteps; step += 1) {
    const run = await stepSyncRun(fixture.deps, fixture.scope, id, null)
    if (run.state !== 'scanning') {
      assert.equal(run.state, 'review')
      return run
    }
  }
  throw new Error('Preview did not finish')
}
const apply = async (fixture: Parameters<Parameters<typeof withSyncFixture>[0]>[0], id: string) => {
  await transitionSyncRun(fixture.deps, fixture.scope, id, 'apply')
  for (let step = 0; step < 100; step += 1) {
    const run = await stepSyncRun(fixture.deps, fixture.scope, id, null)
    if (run.state !== 'applying') return run
  }
  throw new Error('Transfer did not finish')
}

dbTest('review pages honor selected sizes with bounded, non-overlapping continuation', async () =>
  withSyncFixture(async (f) => {
    for (let index = 0; index < 131; index++) {
      const id = String(1000 + index)
      f.hubspot.table('companies').set(id, record('hubspot', id, { name: `Company ${index}` }))
    }
    const run = await startSyncRun(f.deps, f.scope)
    await scan(f, run.id, 200)
    const defaultPage = await listSyncItems(f.deps, f.scope, run.id)
    assert.equal(defaultPage.items.length, 10)
    const fifty = await listSyncItems(f.deps, f.scope, run.id, undefined, 50)
    assert.equal(fifty.items.length, 50)
    assert.equal(fifty.nextCursor, fifty.items.at(-1)?.id)
    const rest = await listSyncItems(f.deps, f.scope, run.id, fifty.nextCursor!, 100)
    assert.equal(rest.items.length, 81)
    assert.equal(rest.nextCursor, null)
    assert.equal(new Set([...fifty.items, ...rest.items].map((item) => item.id)).size, 131)
    assert.equal((await listSyncItems(f.deps, f.scope, run.id, undefined, 500)).items.length, 100)
  }))

dbTest('entitlement follows the selected team and denies members, other teams and paired agents', async () =>
  withSyncFixture(async (f) => {
    const settings = await syncSettings(f.deps, f.actor)
    // The person is in both teams; only the selected one is configured here.
    assert.deepEqual(settings.teams.map((team) => team.id), [f.team.id])
    assert.equal(settings.teams.find((team) => team.id === f.team.id)?.canConfigure, true)
    await assert.rejects(resolveSyncScope(f.prisma, f.actor, f.otherTeam.id), errorCode('SYNC_TEAM_NOT_FOUND'))
    const member = structuredClone(f.actor)
    member.actor.roles = ['member']
    member.actionContext.uoaTeamRoles = { [f.team.externalTeamId!]: 'member' }
    assert.equal((await syncSettings(f.deps, member)).teams[0]?.canConfigure, false)
    await assert.rejects(resolveSyncScope(f.prisma, member, f.team.id), errorCode('SYNC_SETUP_FORBIDDEN'))
    await assert.rejects(resolveSyncScope(f.prisma, member, f.otherTeam.id), errorCode('SYNC_TEAM_NOT_FOUND'))
    await assert.rejects(resolveSyncScope(f.prisma, f.actor, randomUUID()), errorCode('SYNC_TEAM_NOT_FOUND'))
    const paired = structuredClone(f.actor)
    paired.actionContext.agentCredentialId = randomUUID()
    await assert.rejects(syncSettings(f.deps, paired), errorCode('HUMAN_REQUIRED'))
    const agent = structuredClone(f.actor)
    agent.actor.actorType = 'agent'
    await assert.rejects(resolveSyncScope(f.prisma, agent, f.team.id), errorCode('HUMAN_REQUIRED'))
  }),
)

dbTest(
  'preview reviews existing names and companies; repeat sync updates the pair without customer copies in Nessie',
  async () =>
    withSyncFixture(async (f) => {
      f.hubspot.table('companies').set('100', record('hubspot', '100', { name: 'Acme PLC' }, 'Acme PLC'))
      const deepId = randomUUID()
      f.deepcrm
        .table('companies')
        .set(deepId, record('deepcrm', deepId, { name: 'Acme Group' }, 'Acme Group'))
      const run = await startSyncRun(f.deps, f.scope)
      await scan(f, run.id)
      const preview = await listSyncItems(f.deps, f.scope, run.id)
      assert.equal(preview.items[0]?.state, 'review')
      assert.equal(preview.items[0]?.candidates[0]?.id, deepId)
      assert.equal(f.deepcrm.writes.length, 0, 'the matching model or scan wrote a CRM record')
      const item = preview.items[0]!
      await reviewSyncItem(
        f.deps,
        f.scope,
        run.id,
        item.id,
        HubSpotSyncDecisionSchema.parse({
          action: 'link',
          sourceStamp: item.source!.stamp,
          targetId: deepId,
          targetStamp: '1',
        }),
      )
      assert.equal((await apply(f, run.id)).state, 'completed')
      assert.equal(f.deepcrm.table('companies').get(deepId)?.values.name, 'Acme PLC')
      assert.equal(f.hubspot.writes.length, 0)
      const stored = await f.prisma.operationReceipt.findMany({
        where: { scopeKind: 'hubspot_sync_link', scopeId: { startsWith: `${f.connection.id}:` } },
      })
      assert.equal(stored.length, 1)
      const items = await f.prisma.hubspotSyncItem.findMany({ where: { runId: run.id } })
      assert.ok(
        !JSON.stringify({ stored, items }).includes('Acme'),
        'customer text was persisted in sync state',
      )
      const second = await startSyncRun(f.deps, f.scope)
      await scan(f, second.id)
      assert.equal((await listSyncItems(f.deps, f.scope, second.id)).items[0]?.state, 'ready')
      assert.equal((await apply(f, second.id)).state, 'completed')
      assert.equal(f.deepcrm.table('companies').size, 1)
      assert.equal(f.deepcrm.writes.length, 1, 'unchanged fields echoed back')
    }),
)

dbTest(
  'historical email imports preserve original metadata and repeat without inbox rows or agent work',
  async () =>
    withSyncFixture(async (f) => {
      f.config.groups.companies!.direction = 'off'
      f.config.groups.emails = {
        direction: 'from_hubspot',
        fields: [
          { hubspot: ['hs_email_subject'], deepcrm: 'subject', codec: 'text', options: [] },
          { hubspot: ['hs_email_text'], deepcrm: 'body', codec: 'text', options: [] },
          { hubspot: ['hs_timestamp'], deepcrm: 'occurred_at', codec: 'datetime', options: [] },
          {
            hubspot: ['hubspot_email_metadata'],
            deepcrm: 'hubspot_email_metadata',
            codec: 'json',
            options: [],
          },
        ],
      }
      await saveSyncConfig(f.deps, f.scope, f.config)
      f.scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
      const company = record('deepcrm', f.deepcrm.companyId, { name: 'Acme' })
      f.deepcrm.table('companies').set(company.id, company)
      await f.prisma.operationReceipt.create({
        data: {
          scopeKind: 'hubspot_sync_link',
          scopeId: `${f.connection.id}:companies`,
          operationKey: 'company-1',
          inputHash: company.id,
          payload: {
            connectionId: f.connection.id,
            objectGroup: 'companies',
            hubspotId: 'company-1',
            deepcrmId: company.id,
            baseline: {},
          },
        },
      })
      const meta = {
        headers: { messageId: '<original>', from: { email: 'anna@acme.test' } },
        html: '<p>Original customer history</p>',
        attachmentIds: ['11'],
      }
      f.hubspot.table('emails').set(
        '800',
        record(
          'hubspot',
          '800',
          {
            hs_email_subject: 'Launch',
            hs_email_text: 'Original customer history',
            hs_timestamp: '2021-01-01T09:00:00Z',
            hubspot_email_metadata: meta,
          },
          'Launch',
        ),
      )
      const run = await startSyncRun(f.deps, f.scope)
      await scan(f, run.id)
      const item = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
      await reviewSyncItem(
        f.deps,
        f.scope,
        run.id,
        item.id,
        HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '1' }),
      )
      assert.equal((await apply(f, run.id)).state, 'completed')
      const imported = [...f.deepcrm.table('emails').values()][0]!
      assert.equal(imported.values.occurred_at, '2021-01-01T09:00:00.000Z')
      assert.deepEqual(imported.values.hubspot_email_metadata, meta)
      const second = await startSyncRun(f.deps, f.scope)
      await scan(f, second.id)
      assert.equal((await apply(f, second.id)).state, 'completed')
      assert.equal(f.deepcrm.table('emails').size, 1)
      assert.equal(
        await f.prisma.commsConversation.count({ where: { organizationId: f.organization.id } }),
        0,
      )
      assert.equal(
        await f.prisma.run.count({
          where: { thread: { channel: { organizationId: f.organization.id } } },
        }),
        0,
      )
    }),
)

dbTest('a changed preview is rejected before a write; missing provenance is recovered for review', async () =>
  withSyncFixture(async (f) => {
    f.hubspot.table('companies').set('100', record('hubspot', '100', { name: 'Acme' }))
    const run = await startSyncRun(f.deps, f.scope)
    await scan(f, run.id)
    const item = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
    f.hubspot.table('companies').get('100')!.stamp = '2'
    await assert.rejects(
      reviewSyncItem(
        f.deps,
        f.scope,
        run.id,
        item.id,
        HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '1' }),
      ),
      errorCode('STALE_PREVIEW'),
    )
    await reviewSyncItem(f.deps, f.scope, run.id, item.id, 'refresh')
    await reviewSyncItem(
      f.deps,
      f.scope,
      run.id,
      item.id,
      HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '2' }),
    )
    const existing = record('deepcrm', randomUUID(), {
      name: 'Previously imported',
      hubspot_sync_id: 'hubspot:12345:companies:100',
    })
    f.deepcrm.table('companies').set(existing.id, existing)
    const result = await apply(f, run.id)
    assert.equal(result.state, 'review')
    assert.equal(f.deepcrm.writes.length, 0, 'an assert overwrote an unreviewed existing customer')
    assert.equal((await listSyncItems(f.deps, f.scope, run.id)).items[0]?.target?.id, existing.id)
  }),
)

dbTest('lost create response blocks new runs and blind retries until a person confirms delivery', async () =>
  withSyncFixture(async (f) => {
    f.config.groups.companies!.direction = 'to_hubspot'
    await saveSyncConfig(f.deps, f.scope, f.config)
    f.scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    const source = record('deepcrm', randomUUID(), { name: 'Acme' })
    f.deepcrm.table('companies').set(source.id, source)
    const run = await startSyncRun(f.deps, f.scope)
    await scan(f, run.id)
    const item = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
    await reviewSyncItem(
      f.deps,
      f.scope,
      run.id,
      item.id,
      HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '1' }),
    )
    f.hubspot.loseCreateResponse()
    assert.equal((await apply(f, run.id)).state, 'review')
    assert.equal((await listSyncItems(f.deps, f.scope, run.id)).items[0]?.state, 'unknown')
    await assert.rejects(
      reviewSyncItem(
        f.deps,
        f.scope,
        run.id,
        item.id,
        HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '1' }),
      ),
      errorCode('DELIVERY_UNKNOWN_RECONCILE_REQUIRED'),
    )
    await transitionSyncRun(f.deps, f.scope, run.id, 'stop')
    await assert.rejects(startSyncRun(f.deps, f.scope), errorCode('UNRECONCILED_DELIVERY'))
    await assert.rejects(
      connectSync({ ...f.deps, probeConnection: async () => 'another-portal' }, f.scope, {
        source: 'token',
        accessToken: 'replacement-fixture-token',
        dedicatedScopeConfirmed: true,
      }),
      errorCode('HUBSPOT_PORTAL_MISMATCH'),
    )
    await transitionSyncRun(f.deps, f.scope, run.id, 'resume')
    const delivered = [...f.hubspot.table('companies').values()][0]!
    await reviewSyncItem(
      f.deps,
      f.scope,
      run.id,
      item.id,
      HubSpotSyncDecisionSchema.parse({
        action: 'link',
        sourceStamp: '1',
        targetId: delivered.id,
        targetStamp: delivered.stamp,
      }),
    )
    assert.equal((await apply(f, run.id)).state, 'completed')
    assert.equal(f.hubspot.writes.length, 1)
    assert.equal(await f.prisma.operationReceipt.count({
      where: { scopeKind: 'hubspot_sync_link', scopeId: { startsWith: `${f.connection.id}:` } },
    }), 1)
  }),
)

dbTest(
  'database leases serialize two API instances and stop fences all later checkpoints and provider writes',
  async () =>
    withSyncFixture(async (f) => {
      const run = await startSyncRun(f.deps, f.scope)
      const results = await Promise.allSettled([
        claimSyncStep(f.deps, f.scope, run),
        claimSyncStep(f.deps, f.scope, run),
      ])
      const winners = results.filter(
        (value): value is PromiseFulfilledResult<string> => value.status === 'fulfilled',
      )
      assert.equal(winners.length, 1)
      const token = winners[0]!.value
      await assertSyncFence(f.deps, f.scope, run.id, token)
      await transitionSyncRun(f.deps, f.scope, run.id, 'stop')
      await assert.rejects(
        withSyncFence(f.deps, f.scope, run.id, token, async (tx) => {
          await tx.hubspotSyncItem.create({
            data: {
              runId: run.id,
              objectGroup: 'companies',
              sourceSide: 'hubspot',
              sourceId: '100',
              sourceStamp: '1',
              reason: 'stale request',
            },
          })
        }),
        errorCode('SYNC_FENCED'),
      )
      assert.equal(await f.prisma.hubspotSyncItem.count({ where: { runId: run.id } }), 0)
      assert.equal((await resolveSyncRun(f.deps, f.scope, run.id)).state, 'stopped')
    }),
)

dbTest('secret reuse retains Clients credentials and token setup never returns plaintext', async () =>
  withSyncFixture(async (f) => {
    const token = 'private-hubspot-fixture-token'
    const sharedRef = await createPgSecretStore(f.prisma, ring).put({ accessToken: token })
    await f.prisma.commsCrmAuthority.create({
      data: {
        organizationId: f.organization.id,
        teamId: f.team.id,
        provider: 'hubspot',
        connectionRef: sharedRef,
        providerAccountId: '12345',
        objectType: 'contact',
        displayNameAttribute: 'firstname',
      },
    })
    await connectSync(f.deps, f.scope, { source: 'clients_connection' })
    f.scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    assert.equal(f.scope.connection?.connectionRef, sharedRef)
    assert.ok(!JSON.stringify(await syncSettings(f.deps, f.actor)).includes(token))
    await disconnectSync(f.deps, f.scope)
    assert.equal(await createMcpSecretResolver(f.prisma, ring).resolve(sharedRef), token)
    await connectSync(f.deps, f.scope, { source: 'token', accessToken: token, dedicatedScopeConfirmed: true })
    f.scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    assert.ok(f.scope.connection!.connectionRef.startsWith('secret_hubspot_sync_'))
    const own = f.scope.connection!.connectionRef
    await disconnectSync(f.deps, f.scope)
    assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: own } }), 0)
    await f.prisma.mcpOAuthSecret.delete({ where: { ref: sharedRef } })
  }),
)

dbTest('HTTP setup requires Origin and JSON and ordinary members only see redacted status', async () =>
  withSyncFixture(async (f) => {
    let actor = f.actor
    const deps = {
      prisma: f.prisma,
      encryptionKeyRing: ring,
      requireActorContext: () => actor,
      config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
      sharedModelClient: null,
      allowedCorsOrigins: new Set(['https://app.example.test']),
      parseHeaderValue: (value: unknown) => value,
      isJsonContentType: (request: { headers: Record<string, string> }) =>
        request.headers['content-type']?.includes('application/json'),
    } as unknown as RouteDeps
    const app = Fastify()
    registerHubSpotSyncRoutes(app, deps, f.deps)
    try {
      const denied = await app.inject({
        method: 'POST',
        url: `/api/hubspot-sync/${f.team.id}/runs`,
        payload: {},
      })
      assert.equal(denied.statusCode, 403)
      const bad = await app.inject({
        method: 'PUT',
        url: `/api/hubspot-sync/${f.team.id}/config`,
        headers: { origin: 'https://app.example.test' },
        payload: { ...f.config, extra: true },
      })
      assert.equal(bad.statusCode, 400)
      actor = structuredClone(f.actor)
      actor.actor.roles = ['member']
      actor.actionContext.uoaTeamRoles = { [f.team.externalTeamId!]: 'member' }
      assert.equal((await app.inject('/api/hubspot-sync')).statusCode, 200)
      const member = await app.inject({
        method: 'POST',
        url: `/api/hubspot-sync/${f.team.id}/runs`,
        headers: { origin: 'https://app.example.test' },
        payload: {},
      })
      assert.equal(member.statusCode, 403)
      assert.equal(member.json().error.code, 'SYNC_SETUP_FORBIDDEN')
    } finally {
      await app.close()
    }
  }),
)

dbTest(
  'partial unique index forbids concurrent active runs and exhausted pages report incomplete',
  async () =>
    withSyncFixture(async (f) => {
      const run = await startSyncRun(f.deps, f.scope)
      await assert.rejects(
        f.prisma.hubspotSyncRun.create({
          data: {
            connectionId: f.connection.id,
            portalId: '12345',
            requesterUserId: f.actor.actor.actorId,
            config: f.config,
            cursor: {},
          },
        }),
        Prisma.PrismaClientKnownRequestError,
      )
      await f.prisma.hubspotSyncRun.update({
        where: { id: run.id },
        data: { cursor: { position: 0, pendingIds: [], pages: 400 } },
      })
      const paused = await stepSyncRun(f.deps, f.scope, run.id, null)
      assert.equal(paused.state, 'paused')
      assert.equal(paused.errorCode, 'SCAN_INCOMPLETE')
    }),
)
