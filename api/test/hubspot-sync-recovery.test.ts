import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { HubSpotSyncDecisionSchema } from '@nessie/schemas'
import { saveSyncConfig } from '../src/services/hubspot-sync/configuration.js'
import { makeBaseline } from '../src/services/hubspot-sync/fields.js'
import { listSyncItems, reviewSyncItem } from '../src/services/hubspot-sync/preview.js'
import { stepSyncRun } from '../src/services/hubspot-sync/runner.js'
import {
  SCAN_PAGE_LIMIT,
  resolveSyncRun,
  startSyncRun,
  transitionSyncRun,
} from '../src/services/hubspot-sync/runs.js'
import { resolveSyncScope } from '../src/services/hubspot-sync/scope.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
import { record, ring, withSyncFixture } from './hubspot-sync-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Fixture = Parameters<Parameters<typeof withSyncFixture>[0]>[0]
const finishScan = async (f: Fixture, id: string, scope = f.scope) => {
  for (let step = 0; step < 20; step += 1) {
    const run = await stepSyncRun(f.deps, scope, id, null)
    if (run.state !== 'scanning') return run
  }
  throw new Error('Scan did not reach review')
}
const code = (expected: string) => (error: unknown) =>
  error instanceof HubSpotSyncError && error.code === expected

dbTest('resuming a bounded scan window retains progress and reads the saved provider cursor', async () =>
  withSyncFixture(async (f) => {
    for (let index = 0; index < 26; index += 1) {
      f.hubspot.table('companies').set(
        String(index),
        record('hubspot', String(index), { name: `Company ${index}` }),
      )
    }
    const run = await startSyncRun(f.deps, f.scope)
    await stepSyncRun(f.deps, f.scope, run.id, null)
    await stepSyncRun(f.deps, f.scope, run.id, null)
    const first = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
    await f.prisma.hubspotSyncRun.update({
      where: { id: run.id },
      data: { cursor: { position: 0, pageCursor: '25', pendingIds: [], pages: SCAN_PAGE_LIMIT } },
    })
    const paused = await stepSyncRun(f.deps, f.scope, run.id, null)
    assert.equal(paused.state, 'paused')
    assert.equal(paused.errorCode, 'SCAN_INCOMPLETE')
    await transitionSyncRun(f.deps, f.scope, run.id, 'resume')
    const resumed = await resolveSyncRun(f.deps, f.scope, run.id)
    assert.deepEqual(resumed.cursor, { position: 0, pageCursor: '25', pendingIds: [], pages: 0 })
    assert.equal((await finishScan(f, run.id)).state, 'review')
    const items = (await listSyncItems(f.deps, f.scope, run.id)).items
    assert.equal(items.length, 2, 'the first page was restarted or its item was lost')
    assert.equal(items.find((item) => item.id === first.id)?.state, 'review')
    assert.equal(items.find((item) => item.source?.id === '25')?.state, 'review')
    assert.equal(f.hubspot.writes.length + f.deepcrm.writes.length, 0)
  }),
)

dbTest('both-way sync propagates a DeepCRM edit once and scans an existing pair only once', async () =>
  withSyncFixture(async (f) => {
    f.config.groups.companies!.direction = 'both'
    const deepId = randomUUID(),
      linkId = randomUUID()
    const hubspot = record('hubspot', '100', { name: 'Acme' })
    const deepcrm = record('deepcrm', deepId, { name: 'Acme' })
    const fields = f.config.groups.companies!.fields
    const schemas = {
      hubspot: await f.hubspot.provider.schema('companies'),
      deepcrm: await f.deepcrm.provider.schema('companies'),
    }
    await f.prisma.operationReceipt.create({
      data: {
        id: linkId,
        scopeKind: 'hubspot_sync_link',
        scopeId: `${f.connection.id}:companies`,
        operationKey: '100',
        inputHash: deepId,
        payload: {
          connectionId: f.connection.id,
          objectGroup: 'companies',
          hubspotId: '100',
          deepcrmId: deepId,
          baseline: makeBaseline(
            ring,
            `${f.connection.id}:companies:${linkId}`,
            fields,
            { hubspot, deepcrm },
            schemas,
          ),
        } as Prisma.InputJsonValue,
      },
    })
    deepcrm.values.name = 'Acme Praha'
    deepcrm.stamp = '2'
    f.hubspot.table('companies').set(hubspot.id, hubspot)
    f.deepcrm.table('companies').set(deepId, deepcrm)
    await saveSyncConfig(f.deps, f.scope, f.config)
    const scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    const run = await startSyncRun(f.deps, scope)
    await finishScan(f, run.id, scope)
    const preview = await listSyncItems(f.deps, scope, run.id)
    assert.equal(preview.items.length, 1)
    assert.equal(preview.items[0]!.state, 'ready')
    await transitionSyncRun(f.deps, scope, run.id, 'apply')
    await stepSyncRun(f.deps, scope, run.id, null)
    assert.equal(f.hubspot.table('companies').get('100')!.values.name, 'Acme Praha')
    assert.equal(f.deepcrm.writes.length, 0)
    await stepSyncRun(f.deps, scope, run.id, null)
    const repeat = await startSyncRun(f.deps, scope)
    await finishScan(f, repeat.id, scope)
    await transitionSyncRun(f.deps, scope, repeat.id, 'apply')
    await stepSyncRun(f.deps, scope, repeat.id, null)
    assert.equal(f.hubspot.writes.length, 1, 'unchanged fields echoed back')
  }),
)

dbTest('adoption invalidates approvals, fences the old person and keeps unresolved delivery', async () =>
  withSyncFixture(async (f) => {
    f.hubspot.table('companies').set('100', record('hubspot', '100', { name: 'Acme' }))
    const run = await startSyncRun(f.deps, f.scope)
    await finishScan(f, run.id)
    const item = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
    await reviewSyncItem(
      f.deps,
      f.scope,
      run.id,
      item.id,
      HubSpotSyncDecisionSchema.parse({ action: 'create', sourceStamp: '1' }),
    )
    const actor = structuredClone(f.actor)
    actor.actor.actorId = randomUUID()
    actor.actionContext.uoaIdentity!.subject = 'second-fixture-subject'
    const scope = await resolveSyncScope(f.prisma, actor, f.team.id)
    await transitionSyncRun(f.deps, scope, run.id, 'adopt')
    const adopted = await f.prisma.hubspotSyncItem.findUniqueOrThrow({ where: { id: item.id } })
    assert.equal(adopted.state, 'review')
    assert.equal(adopted.decision, null)
    await assert.rejects(resolveSyncRun(f.deps, f.scope, run.id), code('SYNC_ADOPT_REQUIRED'))
    await f.prisma.hubspotSyncItem.update({
      where: { id: item.id },
      data: { state: 'unknown', operation: { kind: 'create', started: true } },
    })
    await transitionSyncRun(f.deps, scope, run.id, 'stop')
    await transitionSyncRun(f.deps, f.scope, run.id, 'adopt')
    const unknown = await f.prisma.hubspotSyncItem.findUniqueOrThrow({ where: { id: item.id } })
    assert.equal(unknown.state, 'unknown')
    assert.notEqual(unknown.operation, null)
    await assert.rejects(startSyncRun(f.deps, f.scope), code('SYNC_ALREADY_ACTIVE'))
    assert.equal(f.hubspot.writes.length + f.deepcrm.writes.length, 0)
  }),
)

dbTest('an unreadable source remains visible as a repairable item that a person can skip', async () =>
  withSyncFixture(async (f) => {
    f.hubspot.table('companies').set('100', record('hubspot', '100', { name: 'Acme' }))
    f.hubspot.provider.get = async () => {
      throw new HubSpotSyncError('HUBSPOT_SCOPE_REQUIRED')
    }
    const run = await startSyncRun(f.deps, f.scope)
    assert.equal((await finishScan(f, run.id)).state, 'review')
    const item = (await listSyncItems(f.deps, f.scope, run.id)).items[0]!
    assert.equal(item.source, null)
    assert.equal(item.errorCode, 'HUBSPOT_SCOPE_REQUIRED')
    await reviewSyncItem(
      f.deps,
      f.scope,
      run.id,
      item.id,
      HubSpotSyncDecisionSchema.parse({ action: 'skip' }),
    )
    await transitionSyncRun(f.deps, f.scope, run.id, 'apply')
    assert.equal((await stepSyncRun(f.deps, f.scope, run.id, null)).state, 'completed')
    assert.equal(f.deepcrm.writes.length, 0)
  }),
)
