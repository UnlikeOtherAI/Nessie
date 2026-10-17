import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { freemem, hostname, totalmem } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { parseUserId, parseOrganizationId, type WsScope } from '@nessie/schemas'
import { canReadExecutorStatus } from '@nessie/executor-manage'
import { createEntitlementGate, REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'
import { createWsNotificationDelivery, type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createRealtimeResourceFixture } from '../test/support/realtime-resource-fixture.js'
import { measureCallResources } from './realtime-call-resources.js'

const cells = ['gate-same', 'gate-distinct', 'delivery-same', 'delivery-distinct', 'live-queue', 'executor',
  'calls-replay-same', 'calls-replay-distinct', 'calls-replay-expiry', 'calls-live-distinct'] as const
const { values } = parseArgs({ options: { evidence: { type: 'string' }, cell: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), 'Use an absolute durable evidence directory')
const directory = resolve(values.evidence)
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(!values.cell || cells.some((cell) => cell === values.cell))
assert.ok(process.env.DATABASE_URL, 'Privately export the dedicated DB07 URL')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
await mkdir(directory, { recursive: true })

/** GC is explicit and process-local. No inspector, heap dump or private-state hook. */
export const resourceHeap = async () => {
  assert.equal(typeof global.gc, 'function', 'Launch the registered task with --expose-gc')
  await setImmediate(); global.gc!(); await setImmediate(); global.gc!()
  return process.memoryUsage()
}
export const resourceOutput = () => {
  const ids: bigint[] = []
  let frames = 0
  let bytes = 0
  let gaps = 0
  return { ids, snapshot: () => ({ frames, bytes, gaps, firstId: ids[0]?.toString(),
    lastId: ids.at(-1)?.toString(), idSha256: createHash('sha256').update(ids.join(',')).digest('hex') }),
  response: { once: () => undefined, write: (frame: string) => {
    frames += 1; bytes += Buffer.byteLength(frame)
    if (frame.startsWith('id: ')) ids.push(BigInt(frame.split('\n', 1)[0]!.slice(4)))
    if (frame.includes('event: realtime.gap\n')) gaps += 1
    return true
  } } }
}
const deferred = () => {
  let release!: () => void
  return { promise: new Promise<void>((done) => { release = done }), release: () => release() }
}

const gateCell = async (distinct: boolean) => {
  let offset = 0
  let loads = 0
  const issued = { first: undefined as number | undefined, last: undefined as number | undefined }
  const baseline = await resourceHeap()
  const cpu = process.cpuUsage()
  let gate: ReturnType<typeof createEntitlementGate> | undefined = createEntitlementGate(async () => {
    loads += 1; issued.first ??= Date.now() + offset; issued.last = Date.now() + offset; return true
  }, { now: () => Date.now() + offset })
  for (let index = 0; index < 5_000; index += 1) assert.equal(await gate(distinct ? `scope-${index}` : 'scope'), true)
  const burst = { offered: 5_000, loads, issued: { ...issued } }
  const burstCpu = process.cpuUsage(cpu)
  const drained = await resourceHeap()
  offset += REALTIME_ENTITLEMENT_TTL_MS + 1
  assert.equal(await gate('after-expiry'), true)
  const expired = await resourceHeap()
  gate = undefined
  const released = await resourceHeap()
  const hold = deferred()
  let lateLoads = 0
  const lateGate = createEntitlementGate(async () => { lateLoads += 1; await hold.promise; return true },
    { now: () => Date.now() + offset })
  const pending = Array.from({ length: 5_000 }, () => lateGate('held'))
  await setImmediate()
  assert.equal(lateLoads, 1)
  offset += REALTIME_ENTITLEMENT_TTL_MS + 1
  hold.release()
  assert.ok((await Promise.all(pending)).every((allowed) => !allowed), 'issuance-expired held answers cannot admit')
  let failedLoads = 0
  const retryGate = createEntitlementGate(async () => {
    failedLoads += 1
    if (failedLoads === 1) throw new Error('synthetic load failure')
    return true
  })
  await assert.rejects(retryGate('retry'), /synthetic load failure/)
  assert.equal(await retryGate('retry'), true)
  assert.equal(failedLoads, 2)
  // Retained Map cardinality is source-derived; heap deltas are observed process
  // values and include fixture/instrumentation noise. No cardinality is invented.
  return { boundary: 'Production generic gate at its declared load collaborator; no DB/admission claim',
    baseline, drained, expired, released, burst, burstCpu, loadsAfterExpiry: loads,
    ttlMs: REALTIME_ENTITLEMENT_TTL_MS, heldOffered: 5_000, lateLoads, rejectedThenRetriedLoads: failedLoads,
    sourceLimitation: 'Expired distinct-key entries are not swept; cardinality is source-derived, not observed.' }
}

const deliveryCell = async (cell: string) => {
  const distinct = cell === 'delivery-distinct'
  const fixture = await createRealtimeResourceFixture(distinct ? 5_000 : 1)
  let offset = 0
  const now = () => Date.now() + offset
  const output = resourceOutput()
  let currentEvent = 0
  let eventStartedAt = 0
  const channelQuestions: { event: number; eventStartedAt: number; enteredAt: number; eventFinishedAt?: number }[] = []
  const delivery = createWsNotificationDelivery({ now, entitlements: fixture.entitlements,
    canAccessChannelEvent: async (input) => {
      channelQuestions.push({ event: currentEvent, eventStartedAt, enteredAt: now() })
      return fixture.canAccessChannelEvent(input)
    } })
  const connection: UserSseConnection = { kind: 'user', ...fixture.identity, scopes: fixture.scopes,
    channelIds: new Set(fixture.channelIds), pending: [], hydrating: false, lastEventId: 0n,
    response: output.response }
  delivery.userSseConnections.add(connection)
  try {
    const events = await fixture.seedNotifications(distinct)
    const baseline = await resourceHeap()
    const before = { ...fixture.loads, uoa: fixture.authority.calls }
    let burstStartedAt = 0
    let burstFinishedAt = 0
    const phase = await fixture.measurement.measure(async () => {
      burstStartedAt = now()
      for (const [index, event] of events.entries()) {
        currentEvent = index; eventStartedAt = now()
        await delivery.deliverNotification(event)
        const question = channelQuestions.at(-1)
        if (question?.event === index) question.eventFinishedAt = now()
      }
      burstFinishedAt = now()
    })
    assert.deepEqual(output.ids, events.map((event) => BigInt(event.eventId)))
    const emitted = output.snapshot()
    output.ids.length = 0
    const drained = await resourceHeap()
    const loads = { team: fixture.loads.team - before.team, channel: fixture.loads.channel - before.channel,
      organization: fixture.loads.organization - before.organization, uoa: fixture.authority.calls - before.uoa }
    assert.ok(loads.team >= 1 && loads.uoa >= 1)
    const maxSameKeyQuestions = 1 + Math.floor((burstFinishedAt - burstStartedAt) / REALTIME_ENTITLEMENT_TTL_MS)
    assert.ok(loads.team <= maxSameKeyQuestions, 'team questions obey the real issuance clock')
    assert.equal(loads.uoa, loads.team, 'each fresh team question uses its canonical controlled UOA read')
    if (distinct) assert.equal(loads.channel, 5_000, 'every distinct original resource is checked once')
    else {
      assert.ok(loads.channel >= 1 && loads.channel <= maxSameKeyQuestions)
      for (let index = 1; index < channelQuestions.length; index += 1) {
        const previous = channelQuestions[index - 1]!
        const current = channelQuestions[index]!
        // Actual cache issuance lies inside each event's start/finish interval.
        // This conservative independent bound never assumes load entry is issuance.
        assert.ok(current.eventFinishedAt! - previous.eventStartedAt >= REALTIME_ENTITLEMENT_TTL_MS)
      }
    }
    fixture.authority.selectedTeam = false
    offset += REALTIME_ENTITLEMENT_TTL_MS + 1
    const revoked = await fixture.measurement.measure(() => delivery.deliverNotification({
      ...events[0]!, eventId: undefined,
    }))
    assert.equal(output.snapshot().frames, emitted.frames, 'current UOA refusal cannot emit another frame')
    assert.equal(output.snapshot().bytes, emitted.bytes)
    assert.equal(output.ids.length, 0, 'a refusal never advances the delivered id')
    assert.equal((await fixture.admit()).statusCode, 403, 'a next actual signed request also refuses the removed team')
    delivery.userSseConnections.delete(connection)
    delivery.disposeConnection(connection)
    const disposed = await resourceHeap()
    return { baseline, drained, disposed, offered: events.length, loads, emitted,
      clockReceipt: { burstStartedAt, burstFinishedAt, maxSameKeyQuestions, channelQuestions },
      sql: phase.measurement, revocationSql: revoked.measurement,
      authorityBoundary: 'Real signed-session admission and canonical controlled /org/me; '
        + 'production PG predicates; sink only' }
  } finally { delivery.disposeConnection(connection); await fixture.cleanup() }
}

const queueCell = async () => {
  const fixture = await createRealtimeResourceFixture(1)
  const output = resourceOutput()
  const delivery = createWsNotificationDelivery({ entitlements: fixture.entitlements,
    canAccessChannelEvent: fixture.canAccessChannelEvent })
  const connection: UserSseConnection = { kind: 'user', ...fixture.identity, scopes: fixture.scopes,
    channelIds: new Set(fixture.channelIds), pending: [], hydrating: false, lastEventId: 0n,
    response: output.response }
  const hold = deferred()
  try {
    const events = await fixture.seedNotifications(false)
    delivery.userSseConnections.add(connection)
    fixture.authority.hold = hold.promise
    const baseline = await resourceHeap()
    let settled = 0
    const heldPhase = await fixture.measurement.measure(async () => {
      let pending = events.map((event) => delivery.deliverNotification(event).finally(() => { settled += 1 }))
      await setImmediate()
      const held = await resourceHeap()
      assert.equal(settled, 0)
      assert.equal(output.snapshot().frames, 0)
      const teamBefore = fixture.loads.team
      assert.equal(teamBefore, 1, 'serialized live burst has one held production team read')
      delivery.userSseConnections.delete(connection)
      delivery.disposeConnection(connection)
      hold.release()
      await Promise.all(pending); pending = []
      fixture.authority.hold = undefined
      assert.equal(settled, 5_000)
      assert.equal(output.snapshot().frames, 0, 'retired queued deliveries cannot write after the held read')
      assert.equal(fixture.loads.team, teamBefore)
      return { held, retired: await resourceHeap() }
    })
    const fresh: UserSseConnection = { ...connection, pending: [], hydrating: true }
    delivery.userSseConnections.add(fresh)
    const unrelated: WsScope[] = [{ kind: 'user', organizationId: parseOrganizationId(fixture.identity.organizationId),
      userId: parseUserId(randomUUID()) }]
    const phase = await fixture.measurement.measure(async () => {
      for (const event of events) {
        await delivery.deliverNotification({ ...event, scopes: unrelated })
        await delivery.deliverNotification(event)
      }
    })
    assert.equal(fresh.pending.length, 5_000, 'only the potentially addressed burst enters pending hydration')
    const pendingHeap = await resourceHeap()
    const drain = await fixture.measurement.measure(() => delivery.finishUserHydration(fresh))
    assert.deepEqual(output.ids, events.map((event) => BigInt(event.eventId)))
    assert.equal(fresh.pending.length, 0)
    assert.equal(fresh.hydrating, false)
    const emitted = output.snapshot()
    output.ids.length = 0
    const drained = await resourceHeap()
    delivery.userSseConnections.delete(fresh); delivery.disposeConnection(fresh)
    const disposed = await resourceHeap()
    return { baseline, ...heldPhase.value, pendingHeap, drained, disposed, liveOffered: 5_000,
      heldUnsettled: 5_000, retiredWrites: 0, hydrationOffered: 10_000, hydrationRetained: 5_000,
      loads: fixture.loads, uoaCalls: fixture.authority.calls, heldSql: heldPhase.measurement,
      admissionUoaCalls: fixture.admissionUoaCalls,
      queueSql: phase.measurement, drainSql: drain.measurement,
      emitted, heapBoundary: 'Held live heap includes the evaluator promise array; '
        + 'pending heap includes real pending rows.' }
  } finally { hold.release(); delivery.disposeConnection(connection); await fixture.cleanup() }
}

const executorCell = async () => {
  const fixture = await createRealtimeResourceFixture(1)
  const output = resourceOutput()
  const delivery = createWsNotificationDelivery({ entitlements: fixture.entitlements })
  const scopes: WsScope[] = [{ kind: 'executor_inventory',
    organizationId: parseOrganizationId(fixture.identity.organizationId) }]
  const connection: UserSseConnection = { kind: 'user', ...fixture.identity, scopes,
    channelIds: new Set(), pending: [], hydrating: false, lastEventId: 0n, response: output.response }
  delivery.userSseConnections.add(connection)
  try {
    const message = { type: 'event' as const, event: 'executor.status.changed', ts: new Date().toISOString(),
      data: { executorId: fixture.executorId, status: 'online', lastSeenAt: null, statusDetail: null,
        updatedAt: new Date().toISOString(), removed: false } }
    const baseline = await resourceHeap()
    const before = fixture.authority.calls
    const phase = await fixture.measurement.measure(async () => {
      for (let index = 0; index < 5_000; index += 1) await delivery.deliverNotification({ kind: 'ws', message, scopes })
    })
    assert.equal(fixture.loads.executor, 5_000, 'resource custody is not the five-second selected-team memo')
    assert.equal(output.snapshot().frames, 5_000)
    await fixture.prisma.executor.update({ where: { id: fixture.executorId }, data: {
      scopeKind: 'private', pairingOwnerUserId: fixture.callerId,
    } })
    const custodyControl = await fixture.measurement.measure(() => canReadExecutorStatus(fixture.prisma, {
      ...fixture.identity, executorId: fixture.executorId,
    }))
    assert.equal(custodyControl.value, false, 'current canonical custody refuses the reader independently')
    const refusal = await fixture.measurement.measure(() =>
      delivery.deliverNotification({ kind: 'ws', message, scopes }))
    assert.equal(fixture.loads.executor, 5_001)
    assert.equal(output.snapshot().frames, 5_000, 'the next status pays real custody and sees its removal')
    const drained = await resourceHeap()
    delivery.userSseConnections.delete(connection); delivery.disposeConnection(connection)
    return { baseline, drained, disposed: await resourceHeap(), offered: 5_001, loads: fixture.loads,
      uoaCalls: fixture.authority.calls - before, emitted: output.snapshot(), sql: phase.measurement,
      refusalSql: refusal.measurement, custodyControlSql: custodyControl.measurement, idlessLive: true }
  } finally { delivery.disposeConnection(connection); await fixture.cleanup() }
}

if (!values.cell) {
  assert.equal(typeof global.gc, 'function', 'Launch through the registered --expose-gc normal Turbo task')
  console.log('BEGIN resource fixture lifetime controls: two real-PG cases before measured children.')
  const lifetime = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--import', 'tsx',
    fileURLToPath(new URL('./realtime-resource-fixture.test.ts', import.meta.url))],
  { stdio: 'inherit', env: process.env, windowsHide: true })
  await writeFile(resolve(directory, 'fixture-lifetime-exit.json'), `${JSON.stringify({
    exit: lifetime.status, signal: lifetime.signal, launchError: lifetime.error?.name,
  }, null, 2)}\n`)
  assert.equal(lifetime.status, 0, 'fixture lifetime controls failed; resource cells must not start')
  const outcomes = []
  for (const cell of cells) {
    console.log(`BEGIN resource cell ${cell}: fresh isolated Node process, 5000-event denominator.`)
    const result = spawnSync(process.execPath, ['--expose-gc', '--import', 'tsx', fileURLToPath(import.meta.url),
      '--cell', cell, '--evidence', directory], { stdio: 'inherit', env: process.env, windowsHide: true })
    outcomes.push({ cell, exit: result.status, signal: result.signal, launchError: result.error?.name })
    await writeFile(resolve(directory, 'resource-cell-exits.json'), `${JSON.stringify(outcomes, null, 2)}\n`)
    assert.equal(result.status, 0, `resource cell failed: ${cell}`)
    await readFile(resolve(directory, `${cell}.json`))
  }
} else {
  const started = Date.now()
  const cpu = process.cpuUsage()
  console.log(`Resource ${values.cell}: preparing fixture and explicit-GC baseline.`)
  const run = values.cell.startsWith('gate-') ? () => gateCell(values.cell === 'gate-distinct')
    : values.cell.startsWith('delivery-') ? () => deliveryCell(values.cell!)
      : values.cell === 'live-queue' ? queueCell : values.cell === 'executor' ? executorCell
        : () => measureCallResources(values.cell!, resourceHeap, resourceOutput)
  const result = await run()
  await writeFile(resolve(directory, `${values.cell}.json`), `${JSON.stringify({
    cell: values.cell,
    source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
    node: process.version, host: hostname(), freeMemory: freemem(), totalMemory: totalmem(), gc: true,
    elapsedMsDescriptive: Date.now() - started, timingAccepted: false, ...result,
    cellCpuIncludingFixtureAndGc: process.cpuUsage(cpu),
  }, null, 2)}\n`)
  console.log(`Resource cell ${values.cell} passed; counts and heap only, no qualified latency.`)
}
