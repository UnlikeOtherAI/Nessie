import assert from 'node:assert/strict'
import test from 'node:test'

import type { SseFrame } from '../src/lib/sse.js'
import type { EventStreamConnection } from '../src/facades/realtime/event-stream-fanout.js'
import {
  attachEventStream,
  forgetEventStreamPosition,
} from '../src/facades/realtime/event-stream.js'
import { activateTeamContent } from '../src/lib/team-content-context.js'

// A renewed access token reopens the shared stream, because the bearer is a
// request header. It used to reopen with no `Last-Event-ID`, so every renewal
// (about every 28 minutes) had the hub replay the user's whole retained
// backlog, and each replayed frame refetched its queries in the same instant —
// the burst that reached UOA as ~100 `/org/me` reads per renewal. The cursor
// belongs to one session scope (sub/org/proj/team), though: a team or account
// switch swaps the token for a different tenant's without passing through
// null, and resuming there would skip replaying that tenant's backlog.

type Opened = { authorization: string | null; lastEventId: string | null }

const baseClaims = {
  org: 'org-1',
  proj: 'proj-1',
  sub: 'user-1',
  team: 'team-1',
}

// A real-shaped unsigned JWT: the scope decoder reads only the payload, so
// the signature can be anything.
const tokenFor = (claims: Record<string, unknown>): string => {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.test-signature`
}

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.ok(condition(), 'timed out waiting for the stream')
}

// Each connection delivers exactly one frame with an increasing id, then
// holds the stream open until aborted.
const stubStream = (options: {
  allowLateFrames?: boolean; initialFrame?: (connection: number) => string | null
} = {}): {
  opened: Opened[]; emit: (wire: string, connection?: number) => void; restore: () => void
} => {
  const opened: Opened[] = []
  const encoder = new TextEncoder()
  let nextId = 41
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    opened.push({
      authorization: headers.get('authorization'),
      lastEventId: headers.get('last-event-id'),
    })
    nextId += 1
    const id = nextId
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streams.push(controller)
        const initial = options.initialFrame ? options.initialFrame(opened.length - 1)
          : `id: ${id}\nevent: message.new\ndata: {}\n\n`
        if (initial) controller.enqueue(encoder.encode(initial))
        init?.signal?.addEventListener('abort', () => {
          if (!options.allowLateFrames) controller.error(new DOMException('aborted', 'AbortError'))
        })
      },
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  return {
    emit: (wire, connection = streams.length - 1) => streams[connection]?.enqueue(encoder.encode(wire)),
    opened,
    restore: () => {
      globalThis.fetch = originalFetch
      for (const stream of streams) { try { stream.close() } catch { /* Already aborted. */ } }
    },
  }
}

type Received = Array<{ frame: SseFrame; connection: EventStreamConnection }>

const recorder = (into: Received) => (frame: SseFrame, connection: EventStreamConnection) => {
  into.push({ frame, connection })
}

test('an attached response starts recovery before draining frames without waiting for its snapshot', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  const attachments: EventStreamConnection[] = []
  let release!: () => void
  const snapshot = new Promise<void>((resolve) => { release = resolve })
  let leave = () => undefined
  let leaveLate = () => undefined
  try {
    const token = tokenFor(baseClaims)
    leave = attachEventStream(token, (frame, connection) => {
      assert.equal(attachments[0], connection)
      received.push({ frame, connection })
    }, async (connection) => { attachments.push(connection); await snapshot })
    await waitFor(() => received.length === 1)
    assert.equal(opened.length, 1)
    assert.equal(attachments.length, 1)
    const late: EventStreamConnection[] = []
    leaveLate = attachEventStream(token, () => undefined, (connection) => { late.push(connection) })
    assert.deepEqual(late, attachments)
    leaveLate()
    leave()
    assert.equal(attachments[0]?.signal?.aborted, true, 'last unsubscribe retires the actual attempt')
  } finally { leaveLate(); leave(); release(); restore(); forgetEventStreamPosition() }
})

test('a renewal with the same sub/org/proj/team resumes after the last delivered event', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  try {
    let leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length >= 1)
    assert.equal(opened[0]?.lastEventId, null)
    assert.equal(received[0]?.connection.resumed, false)

    // Renewal: same session scope, new token string.
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 2 }), recorder(received))
    await waitFor(() => received.length >= 2)
    assert.equal(opened[1]?.lastEventId, '42')
    assert.equal(received[1]?.connection.resumed, true)
    leave()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

test('a switch to a different org, project or team starts cold', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  try {
    let leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length >= 1)
    assert.equal(received[0]?.connection.resumed, false)

    for (const changed of [
      { ...baseClaims, org: 'org-2' },
      { ...baseClaims, proj: 'proj-2' },
      { ...baseClaims, team: 'team-2' },
    ]) {
      const framesBefore = received.length
      leave()
      leave = attachEventStream(tokenFor({ ...changed, iat: 2 }), recorder(received))
      await waitFor(() => received.length >= framesBefore + 1)
      assert.equal(opened.at(-1)?.lastEventId, null)
      assert.equal(received.at(-1)?.connection.resumed, false)
    }
    leave()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

test('a switch to a different sub starts cold', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  try {
    let leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length >= 1)

    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, sub: 'user-2', iat: 2 }), recorder(received))
    await waitFor(() => received.length >= 2)
    assert.equal(opened[1]?.lastEventId, null)
    assert.equal(received[1]?.connection.resumed, false)
    leave()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

test('an undecodable token starts cold', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  try {
    let leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length >= 1)

    leave()
    leave = attachEventStream('not-a-jwt', recorder(received))
    await waitFor(() => received.length >= 2)
    assert.equal(opened[1]?.lastEventId, null)
    assert.equal(received[1]?.connection.resumed, false)
    leave()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

test('sign-out via forgetEventStreamPosition starts the next session cold', async () => {
  const { opened, restore } = stubStream()
  const received: Received = []
  try {
    let leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length >= 1)

    // Sign-out, then a new session with the very same scope: nothing carries.
    leave()
    forgetEventStreamPosition()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 2 }), recorder(received))
    await waitFor(() => received.length >= 2)
    assert.equal(opened[1]?.lastEventId, null)
    assert.equal(received[1]?.connection.resumed, false)
    leave()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

// Admitting a session (or switching team) replaces the team content context,
// which aborts the connection opened under the old one. A subscriber that was
// already attached kept that dead connection as `active` until its loop
// unwound, so anybody joining in that window joined nothing — and the hook
// never joined again while the token stayed the same: the DeepCRM Access tab
// stopped hearing `integration.product.updated` for the life of the page.
test('a replaced team content context reopens the stream for the next subscriber', async () => {
  const { opened, restore } = stubStream()
  const early: Received = []
  const late: Received = []
  try {
    const token = tokenFor({ ...baseClaims, iat: 1 })
    const leaveEarly = attachEventStream(token, recorder(early))
    await waitFor(() => early.length >= 1)
    assert.equal(opened.length, 1)

    activateTeamContent({
      apiOrigin: 'http://nessie.test', organizationId: 'org-1', teamId: 'team-1', userId: 'user-1',
    })
    const leaveLate = attachEventStream(token, recorder(late))
    await waitFor(() => late.length >= 1)
    assert.equal(opened.length, 2, 'the subscriber after admission opened a connection of its own team content')
    leaveLate()
    leaveEarly()
  } finally {
    restore()
    forgetEventStreamPosition()
  }
})

test('an id-less replay gap clears resume before the same admitted session reconnects', async () => {
  const { opened, emit, restore } = stubStream()
  const received: Received = []
  let leave: (() => void) | undefined
  try {
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length === 1)
    emit('event: realtime.gap\ndata: {"reason":"replay_cursor_unavailable"}\n\n')
    await waitFor(() => received.length === 2)
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 2 }), recorder(received))
    await waitFor(() => received.length === 3)
    assert.equal(opened[1]?.lastEventId, null, 'renewal cannot keep retrying the invalid or expired cursor')
    assert.equal(received[2]?.connection.resumed, false)
  } finally { leave?.(); restore(); forgetEventStreamPosition() }
})

test('a gap from a stopped connection cannot clear its successor generation resume', async () => {
  const { opened, emit, restore } = stubStream({ allowLateFrames: true })
  const received: Received = []
  let leave: (() => void) | undefined
  try {
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length === 1)
    leave()
    activateTeamContent({ apiOrigin: 'http://nessie.test', organizationId: 'org-1', teamId: 'team-2', userId: 'user-1' })
    leave = attachEventStream(tokenFor({ ...baseClaims, team: 'team-2', iat: 2 }), recorder(received))
    await waitFor(() => received.length === 2)
    // Simulate a buffered frame flushing after the old fetch was aborted.
    emit('event: realtime.gap\ndata: {"reason":"replay_cursor_unavailable"}\n\n', 0)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(received.length, 2, 'a retired connection cannot bootstrap the replacement cache')
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, team: 'team-2', iat: 3 }), recorder(received))
    await waitFor(() => received.length === 3)
    assert.equal(opened[2]?.lastEventId, '43')
  } finally { leave?.(); restore(); forgetEventStreamPosition() }
})

test('reconnect after a 5000-event cap retains progress across repeated gaps without a new live event', async () => {
  const capped = Array.from({ length: 5_000 }, (_, index) =>
    `id: ${index + 1}\nevent: message.new\ndata: {}\n\n`).join('')
    + 'event: realtime.gap\ndata: {"reason":"replay_truncated"}\n\n'
  const { opened, emit, restore } = stubStream({ initialFrame: (connection) => connection === 0 ? capped : null })
  const received: Received = []
  let leave: (() => void) | undefined
  try {
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 1 }), recorder(received))
    await waitFor(() => received.length === 5_001)
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 2 }), recorder(received))
    await waitFor(() => opened.length === 2)
    assert.equal(opened[1]?.lastEventId, '5000', 'the next replay asks beyond the cap, not for the first page again')
    emit('event: realtime.gap\ndata: {"reason":"replay_unavailable"}\n\n')
    await waitFor(() => received.length === 5_002)
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 3 }), recorder(received))
    await waitFor(() => opened.length === 3)
    assert.equal(opened[2]?.lastEventId, '5000', 'a transient unavailable replay cannot erase delivered progress either')
    assert.equal(received.filter(({ frame }) => frame.id).length, 5_000)
    emit('id: 5001\nevent: message.new\ndata: {}\n\n')
    await waitFor(() => received.length === 5_003)
    leave()
    leave = attachEventStream(tokenFor({ ...baseClaims, iat: 4 }), recorder(received))
    await waitFor(() => opened.length === 4)
    assert.equal(opened[3]?.lastEventId, '5001')
  } finally { leave?.(); restore(); forgetEventStreamPosition() }
})
