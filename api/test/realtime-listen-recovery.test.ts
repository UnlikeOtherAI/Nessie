// What a LISTEN drop costs the connections a replica is *already* holding,
// and what now repays it (horizontal-scaling audit 2.2, overview row 3.5).
//
// The transport re-listens a second after a drop, which restores future
// notifications and nothing else. The clients on this replica never learn
// anything happened: their sockets are held open by the route's 15 s
// keepalives, so no reconnect fires, no `Last-Event-ID` is re-sent and nothing
// goes and fetches what the gap swallowed. The replica silently stops
// delivering events it should have delivered, and the only thing that
// eventually rescues such a client is its own next reconnect — which on an idle
// admin tab may be hours away.
//
// Every registered connection carries a watermark, so the gap is recoverable
// from this side. This pins that: after a re-listen, each connection is re-read
// from its own watermark, on both lanes.
//
// The hub owns a real pool and a real `PgRealtimeTransport`, so the transport's
// three database-facing methods are replaced for the length of each test. What
// is under test is the wiring — that `createRealtimeHub` hands `listen` a
// recovery hook at all, and that the hook repairs the connections it holds —
// not `pg`.

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import test from 'node:test'

import { PrismaClient, type Prisma } from '@prisma/client'
import {
  PgRealtimeTransport,
  type RealtimeListenOptions,
  type RealtimeNotificationPayload,
  type RealtimeReplayEvent,
  type RealtimeReplayPage,
  type ThreadStreamEvent,
} from '@nessie/runtime'
import { parseAgentId, parseOrganizationId, parseRunId, parseUserId } from '@nessie/schemas'

import { createRealtimeHub } from '../src/realtime/hub.js'

const DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused'
const fixtureOrganizationId = parseOrganizationId(randomUUID())
const fixtureUserId = parseUserId(randomUUID())
const fixtureTeamId = randomUUID()

type Recorder = {
  frames: () => string[]
  sink: ServerResponse
}

const createRecorder = (): Recorder => {
  const chunks: string[] = []
  return {
    frames: () => [...chunks],
    sink: {
      end: () => undefined,
      once: () => undefined,
      writableEnded: false,
      write: (chunk: string) => {
        chunks.push(chunk)
        return true
      },
    } as unknown as ServerResponse,
  }
}

/**
 * A stand-in for the two backlog reads, backed by arrays a test appends to.
 * `listen` records the options it was handed so the test can fire the recovery
 * hook the way a reconnect does.
 */
type Harness = {
  emit: (notification: RealtimeNotificationPayload) => Promise<void>
  holdUserReplay: () => () => void
  userReplayCount: () => number
  listenOptions: () => RealtimeListenOptions | undefined
  pushThreadEvent: (event: ThreadStreamEvent) => void
  pushUserEvent: (event: RealtimeReplayEvent) => void
  restore: () => void
  truncateNextUserReplay: (value: boolean) => void
  resetNextUserReplay: (reason: RealtimeReplayPage['cursorReset']) => void
}

const installTransportStubs = (): Harness => {
  const prototype = PgRealtimeTransport.prototype
  const original = {
    listRealtimeEventsAfter: prototype.listRealtimeEventsAfter,
    listThreadEvents: prototype.listThreadEvents,
    listen: prototype.listen,
  }

  const threadEvents: ThreadStreamEvent[] = []
  const userEvents: RealtimeReplayEvent[] = []
  let capturedOptions: RealtimeListenOptions | undefined
  let onNotification: ((payload: RealtimeNotificationPayload) => void | Promise<void>) | undefined
  let truncated = false
  let cursorReset: RealtimeReplayPage['cursorReset']
  let userRead: Promise<void> | undefined
  let userReads = 0

  prototype.listen = async function stubListen(
    handler,
    options: RealtimeListenOptions = {},
  ): Promise<void> {
    capturedOptions = options
    onNotification = handler
  }
  prototype.listThreadEvents = async function stubListThreadEvents(
    threadId: string,
    afterSequence = 0,
  ): Promise<ThreadStreamEvent[]> {
    return threadEvents.filter(
      (event) => event.threadId === threadId && event.sequence > afterSequence,
    )
  }
  prototype.listRealtimeEventsAfter = async function stubListRealtimeEventsAfter(input: {
    afterEventId: bigint
  }): Promise<RealtimeReplayPage> {
    userReads += 1
    // Capture what the SQL snapshot saw before the promise is held: events
    // committed while LISTEN is down cannot appear magically in this result.
    const events = userEvents.filter((event) => event.id > (cursorReset ? 0n : input.afterEventId))
    await userRead
    return {
      events,
      truncated,
      ...(cursorReset ? { cursorReset } : {}),
    }
  }

  return {
    emit: async (notification) => { await onNotification?.(notification) },
    userReplayCount: () => userReads,
    holdUserReplay: () => {
      let release!: () => void
      userRead = new Promise<void>((resolve) => { release = resolve })
      return release
    },
    listenOptions: () => capturedOptions,
    pushThreadEvent: (event) => threadEvents.push(event),
    pushUserEvent: (event) => userEvents.push(event),
    restore: () => Object.assign(prototype, original),
    truncateNextUserReplay: (value) => {
      truncated = value
    },
    resetNextUserReplay: (reason) => { cursorReset = reason },
  }
}

const threadEvent = (threadId: string, sequence: number): ThreadStreamEvent => ({
  data: {
    agentId: parseAgentId(randomUUID()),
    content: `chunk-${sequence}`,
    messageId: randomUUID(),
    runId: parseRunId(randomUUID()),
  },
  event: 'stream.done',
  sequence,
  threadId,
  ts: new Date().toISOString(),
})

const userEvent = (id: bigint): RealtimeReplayEvent => ({
  channelId: null,
  createdAt: new Date(),
  eventType: 'alert.created',
  id,
  payload: { data: {}, event: 'alert.created', ts: new Date().toISOString(), type: 'event' },
  recipientUserId: fixtureUserId,
  deliveryRouting: { version: 1, scopes: [{ kind: 'user', organizationId: fixtureOrganizationId, userId: fixtureUserId }] },
})

const buildHub = async () => {
  const prisma = new PrismaClient({ datasourceUrl: DATABASE_URL })
  // Prisma delegates expose virtual descriptors, so node:test.mock.method
  // cannot replace them. Assign only these declared query methods and restore
  // their actual values; the production entitlement path still executes.
  const replace = <TArgs extends unknown[]>(delegate: object, name: string,
    implementation: (...args: TArgs) => unknown) => {
    const original = Reflect.get(delegate, name)
    assert.equal(typeof original, 'function')
    assert.equal(Reflect.set(delegate, name, implementation), true)
    return () => { Reflect.set(delegate, name, original) }
  }
  // This transport-wiring fixture has no real database. Supply the explicit
  // local membership predicates its newly rechecked user streams now require;
  // these are not UOA/SQL authority proof or a production authorization seam.
  const membership = replace(prisma.organizationMember, 'findFirst',
    async (args: Prisma.OrganizationMemberFindFirstArgs) => {
      assert.equal(args.where?.organizationId, fixtureOrganizationId)
      assert.equal(args.where?.userId, fixtureUserId)
      return { id: 'local-fixture-member' }
    })
  const organization = replace(prisma.organization, 'findUnique',
    async (args: Prisma.OrganizationFindUniqueArgs) => {
      assert.equal(args.where.id, fixtureOrganizationId)
      return { externalOrgId: null }
    })
  const team = replace(prisma.team, 'findFirst', async (args: Prisma.TeamFindFirstArgs) => {
    assert.equal(args.where?.id, fixtureTeamId)
    assert.equal(args.where?.systemManaged, false)
    assert.deepEqual(args.where?.project, { organizationId: fixtureOrganizationId })
    return { id: fixtureTeamId }
  })
  const role = replace(prisma.organizationMember, 'findUnique',
    async (args: Prisma.OrganizationMemberFindUniqueArgs) => {
      assert.deepEqual(args.where.organizationId_userId,
        { organizationId: fixtureOrganizationId, userId: fixtureUserId })
      return { role: 'member' }
    })
  const member = replace(prisma.teamMember, 'count', async (args: Prisma.TeamMemberCountArgs) => {
    assert.deepEqual(args.where, { teamId: fixtureTeamId, userId: fixtureUserId })
    return 1
  })
  const hub = await createRealtimeHub({
    databaseUrl: DATABASE_URL,
    poolMax: 1,
    poolMin: 0,
    prisma,
  })
  return { ...hub, close: async () => {
    try { await hub.close() }
    finally {
      for (const restore of [membership, organization, team, role, member]) restore()
      await prisma.$disconnect()
    }
  } }
}

test('a LISTEN reconnect re-reads the thread backlog for a connection already registered', async () => {
  const harness = installTransportStubs()
  try {
    const threadId = randomUUID()
    harness.pushThreadEvent(threadEvent(threadId, 1))

    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const connection = await hub.addSseConnection(threadId, recorder.sink)
      assert.equal(recorder.frames().length, 1, 'the initial hydration writes the backlog it found')
      assert.equal(
        'lastSequence' in connection ? connection.lastSequence : -1,
        1,
        'and moves the watermark to it',
      )

      // The LISTEN connection drops here. Two events are published while it is
      // down: nothing arrives, and the client's socket stays open, so it has no
      // reason to reconnect and no way to know.
      harness.pushThreadEvent(threadEvent(threadId, 2))
      harness.pushThreadEvent(threadEvent(threadId, 3))
      assert.equal(
        recorder.frames().length,
        1,
        'a dropped LISTEN delivers nothing — this is the state the fix has to repair',
      )

      const options = harness.listenOptions()
      assert.ok(
        options?.onListenRecovered,
        'createRealtimeHub must give listen a recovery hook, or a re-listen repairs nothing',
      )
      await options.onListenRecovered()

      const frames = recorder.frames()
      assert.equal(frames.length, 3, 'both events published during the gap must be written')
      assert.ok(frames[1]?.includes('id: 2'), 'in id order, each carrying its own id')
      assert.ok(frames[2]?.includes('id: 3'))
      assert.equal(
        'lastSequence' in connection ? connection.lastSequence : -1,
        3,
        'and the watermark ends at the head of the log',
      )
      assert.equal(
        'hydrating' in connection ? connection.hydrating : true,
        false,
        'the connection is open to live delivery again',
      )
    } finally {
      await hub.close()
    }
  } finally {
    harness.restore()
  }
})

test('a LISTEN reconnect re-reads the user backlog from that connection watermark', async () => {
  const harness = installTransportStubs()
  try {
    harness.pushUserEvent(userEvent(10n))

    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const connection = await hub.addSseConnection(
        { teamId: fixtureTeamId,
          kind: 'user',
          channelIds: [],
          organizationId: fixtureOrganizationId,
          scopes: [{ kind: 'user', organizationId: fixtureOrganizationId, userId: fixtureUserId }],
          userId: fixtureUserId,
        },
        recorder.sink,
      )
      assert.equal(recorder.frames().length, 1)

      harness.pushUserEvent(userEvent(11n))
      await harness.listenOptions()?.onListenRecovered?.()

      const frames = recorder.frames()
      assert.equal(frames.length, 2, 'the event published during the gap must be written')
      assert.ok(frames[1]?.includes('id: 11'))
      assert.equal(
        'lastEventId' in connection ? connection.lastEventId : -1n,
        11n,
        'and the watermark must move with it, exactly once',
      )
    } finally {
      await hub.close()
    }
  } finally {
    harness.restore()
  }
})

test('recovery never starts a parallel read against a still-hydrating connection', async () => {
  // The actual read owner must serialize its catch-up. This case only pins
  // the no-parallel-read half; the held SQL snapshot case below pins catch-up.
  const harness = installTransportStubs()
  try {
    const threadId = randomUUID()
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const connection = await hub.addSseConnection(threadId, recorder.sink)
      if ('hydrating' in connection) {
        connection.hydrating = true
      }
      harness.pushThreadEvent(threadEvent(threadId, 1))

      await harness.listenOptions()?.onListenRecovered?.()

      assert.deepEqual(recorder.frames(), [], 'a hydrating connection is left to its own read')
      assert.equal(
        'hydrating' in connection ? connection.hydrating : false,
        true,
        'and is not taken out of hydration by somebody else',
      )
    } finally {
      await hub.close()
    }
  } finally {
    harness.restore()
  }
})

test('a truncated user replay writes a gap frame that carries no id', async () => {
  // Audit 2.9, from the hub's side: the cap must not be silent, and the marker
  // must not move the watermark it is warning about.
  const harness = installTransportStubs()
  try {
    harness.pushUserEvent(userEvent(7n))
    harness.truncateNextUserReplay(true)

    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      await hub.addSseConnection(
        { teamId: fixtureTeamId,
          kind: 'user',
          channelIds: [],
          organizationId: fixtureOrganizationId,
          scopes: [{ kind: 'user', organizationId: fixtureOrganizationId, userId: fixtureUserId }],
          userId: fixtureUserId,
        },
        recorder.sink,
      )

      const frames = recorder.frames()
      const gap = frames.at(-1)
      assert.ok(gap, 'a truncated replay must write something')
      assert.ok(gap.includes('event: realtime.gap'), `expected a gap frame, got ${gap}`)
      assert.ok(
        !gap.includes('id:'),
        'the gap frame must carry no id: it is a signal about the watermark, not an event',
      )
    } finally {
      await hub.close()
    }
  } finally {
    harness.restore()
  }
})

test('a forged future resume never suppresses queued or subsequent live events', async () => {
  const harness = installTransportStubs()
  const release = harness.holdUserReplay()
  harness.resetNextUserReplay('replay_cursor_unavailable')
  harness.pushUserEvent(userEvent(10n))
  try {
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const organizationId = fixtureOrganizationId
      const userId = fixtureUserId
      const request = { teamId: fixtureTeamId, kind: 'user' as const, channelIds: [], organizationId, userId,
        scopes: [{ kind: 'user' as const, organizationId, userId }] }
      const opening = hub.addSseConnection(request, recorder.sink, '9223372036854775807')
      const emit = (id: string) => harness.emit({ kind: 'ws', eventId: id,
        message: { type: 'event', event: 'alert.created', data: {}, ts: new Date().toISOString() },
        scopes: request.scopes })
      await emit('12')
      await emit('11')
      assert.deepEqual(recorder.frames(), [], 'live frames wait while the supplied resume is validated')
      release()
      const connection = await opening
      assert.deepEqual(recorder.frames().map((frame) => frame.split('\n')[0]), [
        'event: realtime.gap', 'id: 10', 'id: 11', 'id: 12',
      ])
      assert.ok(recorder.frames()[0]!.includes('replay_cursor_unavailable'))
      await emit('13')
      await emit('13')
      assert.equal(recorder.frames().length, 5, 'subsequent live delivery works and duplicates stay suppressed')
      assert.equal(connection.kind === 'user' ? connection.lastEventId : -1n, 13n)
    } finally { await hub.close() }
  } finally { release(); harness.restore() }
})

test('a malformed resume signals a gap without a database bigint conversion', async () => {
  const harness = installTransportStubs()
  harness.pushUserEvent(userEvent(9n))
  try {
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const connection = await hub.addSseConnection({ teamId: fixtureTeamId, kind: 'user', channelIds: [],
        organizationId: fixtureOrganizationId,
        scopes: [{ kind: 'user', organizationId: fixtureOrganizationId, userId: fixtureUserId }],
        userId: fixtureUserId }, recorder.sink, '9'.repeat(100_000))
      assert.equal(recorder.frames().length, 2)
      assert.ok(recorder.frames()[0]!.includes('replay_cursor_invalid'))
      assert.equal(recorder.frames()[0]!.includes('id:'), false)
      assert.ok(recorder.frames()[1]!.startsWith('id: 9\n'), 'bounded authorized cold replay follows the refusal')
      assert.equal(harness.userReplayCount(), 1)
      assert.equal(connection.kind === 'user' ? connection.lastEventId : -1n, 9n)
    } finally { await hub.close() }
  } finally { harness.restore() }
})

const waitForReads = async (harness: Harness, count: number) => {
  for (let attempt = 0; attempt < 100 && harness.userReplayCount() < count; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.equal(harness.userReplayCount(), count)
}

test('LISTEN recovery during an old SQL snapshot serializes catch-up before pending live drain', async () => {
  const harness = installTransportStubs()
  harness.pushUserEvent(userEvent(10n))
  const release = harness.holdUserReplay()
  try {
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const organizationId = fixtureOrganizationId
      const userId = fixtureUserId
      const scopes = [{ kind: 'user' as const, organizationId, userId }]
      const opening = hub.addSseConnection({ teamId: fixtureTeamId, kind: 'user', channelIds: [],
        organizationId, userId, scopes }, recorder.sink)
      await waitForReads(harness, 1)
      harness.pushUserEvent(userEvent(11n)) // Committed while LISTEN was unavailable.
      await harness.listenOptions()?.onListenRecovered?.()
      assert.equal(harness.userReplayCount(), 1, 'the recovery hook cannot race a second hydration')
      harness.pushUserEvent(userEvent(12n))
      await harness.emit({ kind: 'ws', eventId: '12', scopes, message: {
        type: 'event', event: 'alert.created', data: {}, ts: new Date().toISOString(),
      } })
      release()
      const connection = await opening
      assert.equal(harness.userReplayCount(), 2, 'the old snapshot must be followed by one current read')
      assert.deepEqual(recorder.frames().map((frame) => frame.split('\n')[0]), ['id: 10', 'id: 11', 'id: 12'])
      assert.equal(connection.kind === 'user' ? connection.lastEventId : -1n, 12n)
      assert.equal(connection.hydrating, false)
    } finally { await hub.close() }
  } finally { release(); harness.restore() }
})

test('another LISTEN recovery during catch-up is bounded to two reads and one reconciliation gap', async () => {
  const harness = installTransportStubs()
  const releaseFirst = harness.holdUserReplay()
  let releaseSecond: () => void = () => undefined
  try {
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const opening = hub.addSseConnection({ teamId: fixtureTeamId, kind: 'user', channelIds: [],
        organizationId: randomUUID(), userId: randomUUID(), scopes: [] }, recorder.sink)
      await waitForReads(harness, 1)
      await harness.listenOptions()?.onListenRecovered?.()
      releaseSecond = harness.holdUserReplay()
      releaseFirst()
      await waitForReads(harness, 2)
      await harness.listenOptions()?.onListenRecovered?.()
      releaseSecond()
      const connection = await opening
      assert.equal(harness.userReplayCount(), 2, 'recovery cannot create an unbounded read loop')
      assert.equal(recorder.frames().filter((frame) => frame.includes('event: realtime.gap')).length, 1)
      assert.ok(recorder.frames()[0]!.includes('replay_unavailable'))
      assert.equal(connection.hydrating, false)
    } finally { await hub.close() }
  } finally { releaseFirst(); releaseSecond(); harness.restore() }
})

test('an existing zero-position connection reconciles after LISTEN recovery even when history is empty', async () => {
  const harness = installTransportStubs()
  try {
    const hub = await buildHub()
    try {
      const recorder = createRecorder()
      const connection = await hub.addSseConnection({ teamId: fixtureTeamId, kind: 'user', channelIds: [],
        organizationId: randomUUID(), userId: randomUUID(), scopes: [] }, recorder.sink)
      assert.deepEqual(recorder.frames(), [], 'initial cold zero still has no invented gap or event id')
      await harness.listenOptions()?.onListenRecovered?.()
      assert.equal(recorder.frames().length, 1)
      assert.ok(recorder.frames()[0]!.includes('replay_unavailable'))
      assert.equal(recorder.frames()[0]!.includes('id:'), false)
      assert.equal(connection.kind === 'user' ? connection.lastEventId : -1n, 0n)
    } finally { await hub.close() }
  } finally { harness.restore() }
})
