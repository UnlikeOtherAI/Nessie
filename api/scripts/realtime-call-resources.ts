import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { Pool } from 'pg'
import type { PrismaClient } from '@prisma/client'
import { listRealtimeEventsAfterCursor } from '@nessie/runtime'
import { parseChannelId } from '@nessie/schemas'
import { createRealtimeResourceFixture } from '../test/support/realtime-resource-fixture.js'
import { createCurrentCallDelivery, type CurrentCallDelivery } from '../src/services/current-call-delivery.js'
import { createWsNotificationDelivery, type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import type { resourceHeap, resourceOutput } from './measure-realtime-resources.js'

/** Actual current-call batches/live records; the driver owns isolated processes. */
export const measureCallResources = async (cell: string, heap: typeof resourceHeap, sink: typeof resourceOutput) => {
  const distinct = cell.endsWith('distinct')
  const live = cell === 'calls-live-distinct'
  const expiry = cell === 'calls-replay-expiry'
  const fixture = await createRealtimeResourceFixture(1, distinct ? 5_000 : 1)
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const selects = mock.method(pool, 'query') // Real implementation, no replacement.
  let callReads = 0
  let materializedCalls = 0
  let materializedInvites = 0
  const observed = fixture.prisma.$extends({ query: { call: { async findMany({ args, query }) {
    const rows = await query(args)
    callReads += 1
    materializedCalls += rows.length
    for (const row of rows) if ('invites' in row && Array.isArray(row.invites)) {
      materializedInvites += row.invites.length
    }
    return rows
  } } } })
  // Prisma extensions have different generic delegate signatures. This is the
  // same real query/result, narrowed to the one production collaborator used.
  const callReader = observed as unknown as Pick<PrismaClient, 'call'>
  const output = sink()
  let offset = 0
  let expired = false
  let selectedRows = 0
  let proof: CurrentCallDelivery | undefined
  const now = () => Date.now() + offset
  const delivery = createWsNotificationDelivery({ now, entitlements: fixture.entitlements,
    canAccessChannelEvent: fixture.canAccessChannelEvent,
    createCallDelivery: (identity) => {
      proof = createCurrentCallDelivery(callReader, identity, now)
      return proof
    } })
  const connection: UserSseConnection = { kind: 'user', ...fixture.identity,
    scopes: [...fixture.scopes, { kind: 'channel', channelId: parseChannelId(fixture.channelIds[0]!) }],
    channelIds: new Set(fixture.channelIds), pending: [], hydrating: !live,
    resumeCursor: { kind: 'cold' }, lastEventId: 0n, response: { ...output.response, write: (frame) => {
      const accepted = output.response.write(frame)
      if (expiry && !expired && frame.startsWith('id:')) { offset += 5_001; expired = true }
      return accepted
    } } }
  delivery.userSseConnections.add(connection)
  try {
    const events = await fixture.seedNotifications(distinct, true)
    const baseline = await heap()
    const before = { ...fixture.loads, uoa: fixture.authority.calls }
    const phase = await fixture.measurement.measure(async () => {
      if (live) for (const event of events) await delivery.deliverNotification(event)
      else {
        const hydration = createConnectionHydration({ ...delivery, transport: {
          listThreadEvents: async () => [],
          listRealtimeEventsAfter: async (input) => {
            const page = await listRealtimeEventsAfterCursor(pool, input)
            selectedRows += page.events.length
            return page
          },
        } })
        await hydration.hydrateUserConnection(connection)
      }
    })
    const measured = { callReads, materializedCalls, materializedInvites }
    assert.equal(callReads, live ? 5_000 : 1, 'one replay batch versus distinct live resources')
    assert.equal(materializedCalls, distinct ? 5_000 : 1)
    assert.equal(selects.mock.calls.length, live ? 0 : 1, 'replay selection uses its actual PG owner')
    assert.equal(selectedRows, live ? 0 : 5_000)
    assert.deepEqual(output.ids, events.slice(0, expiry ? 1 : 5_000).map((event) => BigInt(event.eventId)))
    assert.equal(output.snapshot().gaps, expiry ? 1 : 0)
    assert.equal(connection.hydrating, false)
    assert.equal(connection.lastEventId, BigInt(events[expiry ? 0 : 4_999]!.eventId))
    if (!live) assert.equal(connection.scannedEventId, BigInt(events[4_999]!.eventId))
    const emitted = output.snapshot()
    output.ids.length = 0
    // The query extension counts real results without retaining rows. Release
    // the PG statement spy before collecting the owner's drained/retired heap.
    selects.mock.resetCalls()
    const drained = await heap()
    assert.ok(proof)
    assert.equal(proof.takeRecoveryRequest(), false, 'hydration consumed its one recovery signal')
    let releasedBatchSql: unknown
    if (!live) {
      const release = await fixture.measurement.measure(() => proof!.authorize(events[0]!.message))
      releasedBatchSql = release.measurement
      assert.equal(release.value, true)
      assert.equal(callReads - measured.callReads, 1,
        'finally released the batch; a later live event reads current authority')
    }
    delivery.userSseConnections.delete(connection); delivery.disposeConnection(connection)
    const readsBeforeRetired = callReads
    const retired = await fixture.measurement.measure(() => proof!.authorize(events[0]!.message))
    assert.equal(retired.value, false)
    assert.equal(callReads, readsBeforeRetired)
    const disposed = await heap()
    return { baseline, drained, disposed, offered: 5_000, distinctCalls: distinct ? 5_000 : 1,
      fixtureCalls: { channelCount: 1, state: distinct ? 'ended' : 'ringing',
        inviteState: distinct ? 'accepted' : 'ringing' },
      ...measured, selectedRows, selectorStatements: live ? 0 : 1,
      loads: { team: fixture.loads.team - before.team, channel: fixture.loads.channel - before.channel,
        organization: fixture.loads.organization - before.organization, uoa: fixture.authority.calls - before.uoa },
      emitted, sql: phase.measurement, releasedBatchSql, retiredSql: retired.measurement,
      clock: 'Real wall clock plus one forward-only 5001ms offset in the explicit expiry cell',
      memoryBoundary: 'Fresh process; fixture/log instrumentation included; query observer retains no result rows.',
      liveCardinality: '128-record/in-flight cap is source-derived, not a private Map-size measurement.' }
  } finally {
    delivery.disposeConnection(connection)
    selects.mock.restore()
    await pool.end(); await fixture.cleanup()
  }
}
