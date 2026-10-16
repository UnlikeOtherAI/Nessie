import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { getChannelIfMember, listRealtimeEventsAfterCursor, type PgRealtimeTransport,
  type RealtimeReplayEvent } from '@nessie/runtime'
import { publishCallStartedRealtime, publishCallTransitionRealtime } from '@nessie/team-admin'
import { parseChannelId, parseOrganizationId, parseUserId, WsEventSchema, type WsScope } from '@nessie/schemas'
import { createCurrentCallReplay } from '../src/services/current-call-replay.js'
import { createWsNotificationDelivery, type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { initialIncomingCallState, reduceIncomingCallEvent } from './fixtures/frozen-95fa-incoming-call-reducer.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('legacy call replay uses current joined-member/invite proofs and original single-audience producer facts', async (t) => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  let callReads = 0
  let drained: (() => void) | undefined
  prisma.$on('query', ({ query }) => {
    if (query === 'SELECT 700071') drained?.()
    else if (/FROM "public"\."calls"/.test(query)) callReads += 1
  })
  const drain = async () => {
    const barrier = new Promise<void>((resolve) => { drained = resolve })
    await prisma.$queryRaw`SELECT 700071`
    await barrier
  }
  const org = await prisma.organization.create({ data: { name: `PERF07 legacy calls ${randomUUID()}` } })
  const caller = await prisma.user.create({ data: { displayName: 'Local caller', email: `${randomUUID()}@local.test` } })
  const reader = await prisma.user.create({ data: { displayName: 'Local invitee', email: `${randomUUID()}@local.test` } })
  const stranger = await prisma.user.create({ data: { displayName: 'Local outsider', email: `${randomUUID()}@local.test` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'calls' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'selected' } })
  const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'other' } })
  t.after(async () => {
    try {
      await prisma.project.update({ where: { id: project.id }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.team.deleteMany({ where: { id: { in: [team.id, otherTeam.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: [caller.id, reader.id, stranger.id] } } })
    } finally { await pool.end(); await prisma.$disconnect() }
  })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, label: 'current room', visibility: 'private',
    members: { create: [{ userId: reader.id }, { userId: stranger.id }] } } })
  const call = await prisma.call.create({ data: { channelId: channel.id, startedById: caller.id,
    status: 'ringing', revision: 1, meetingUri: 'https://meet.example.test/current',
    ringExpiresAt: new Date(Date.now() + 600_000), invites: { create: [{ userId: reader.id, state: 'ringing' }] } } })
  const publications: RealtimeReplayEvent[] = []
  const oldPublisher: Pick<PgRealtimeTransport, 'publishWs'> = { publishWs: async (scopes, input) => {
    assert.equal(scopes.length, 1, 'the audited historical producer must publish one complete audience at a time')
    const message = WsEventSchema.parse({ type: 'event', event: input.event, data: input.data,
      ts: new Date().toISOString() })
    const scope = scopes[0]!
    const rows = await pool.query<{ id: string }>(`INSERT INTO realtime_events
      (organization_id, channel_id, recipient_user_id, event_type, payload)
      VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id::text`,
    [org.id, scope.kind === 'channel' ? scope.channelId : null,
      scope.kind === 'user' ? scope.userId : null, input.event, JSON.stringify(message)])
    publications.push({ id: BigInt(rows.rows[0]!.id), channelId: scope.kind === 'channel' ? scope.channelId : null,
      recipientUserId: scope.kind === 'user' ? scope.userId : null, eventType: input.event,
      payload: message, createdAt: new Date(), deliveryRouting: null, deliveryRoutingState: 'legacy' })
    return message
  } }
  const identity = { organizationId: org.id, userId: reader.id, teamId: team.id }
  const userScope: WsScope[] = [{ kind: 'user', organizationId: parseOrganizationId(org.id), userId: parseUserId(reader.id) }]
  const frames: string[] = []
  const delivery = createWsNotificationDelivery({
    createLegacyCallReplay: () => createCurrentCallReplay(prisma, identity),
    canAccessChannelEvent: async ({ channelId }) => Boolean(await getChannelIfMember(prisma,
      reader.id, org.id, channelId, team.id)),
  })
  const connection: UserSseConnection = { kind: 'user', ...identity,
    channelIds: new Set([channel.id]), scopes: [...userScope, { kind: 'channel', channelId: parseChannelId(channel.id) }],
    hydrating: true, lastEventId: 0n, resumeCursor: { kind: 'cold' }, pending: [],
    response: { once: () => undefined, write: (frame) => { frames.push(frame); return true } } }
  delivery.userSseConnections.add(connection)
  const hydration = createConnectionHydration({ ...delivery, transport: {
    listThreadEvents: async () => [], listRealtimeEventsAfter: (input) => listRealtimeEventsAfterCursor(pool, input),
  } })
  const ownFrames = () => frames.filter((frame) => frame.startsWith('id:'))
  const currentRing = async () => {
    await publishCallStartedRealtime(prisma, oldPublisher, call.id)
    return [...publications].reverse().find((event) => event.eventType === 'call.incoming')!
  }

  // A cursor can age/prune while a currently unexpired invitation remains in
  // retained history. The old client ignores the gap name and still needs the ring.
  const cursor = await pool.query<{ id: string }>(`INSERT INTO realtime_events
    (organization_id, recipient_user_id, event_type, payload, created_at)
    VALUES ($1, $2, 'legacy.cursor', '{}', now() - interval '25 hours') RETURNING id::text`, [org.id, reader.id])
  const ring = await currentRing()
  connection.resumeCursor = { kind: 'resume', eventId: BigInt(cursor.rows[0]!.id) }
  await pool.query('DELETE FROM realtime_events WHERE id = $1', [cursor.rows[0]!.id])
  await hydration.hydrateUserConnection(connection)
  assert.ok(frames[0]?.includes('replay_cursor_unavailable'))
  assert.equal(ownFrames().length, 1, 'nonterminal legacy banner is uncertain; the proven current ring remains reachable')
  assert.equal(ownFrames()[0]!.split('\n')[0], `id: ${ring.id}`)
  assert.deepEqual(JSON.parse(ownFrames()[0]!.split('data: ')[1]!), ring.payload)
  assert.equal(connection.lastEventId, ring.id)
  const originalRing = WsEventSchema.parse(ring.payload)
  if (originalRing.event !== 'call.incoming') assert.fail('the actual publisher must emit an incoming ring')
  const coldOldClient = reduceIncomingCallEvent(initialIncomingCallState(), {
    currentUserId: reader.id, now: Date.now(), eventId: ring.id.toString(), event: originalRing })
  assert.equal(coldOldClient.calls.size, 1, 'the unchanged old reducer can still ring after its retained cursor was pruned')

  // The old reducer's terminal contract is a real event id plus its original
  // invite/call state. No current snapshot may be written under a historical id.
  for (const transition of ['accepted', 'ended'] as const) {
    await prisma.call.update({ where: { id: call.id }, data: { status: transition === 'accepted' ? 'active' : 'ended',
      revision: { increment: 1 }, invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
        data: { state: 'accepted' } } } } })
    await publishCallTransitionRealtime(prisma, oldPublisher, { callId: call.id, inviteeUserIds: [reader.id] })
    frames.length = 0
    connection.hydrating = true
    await hydration.hydrateUserConnection(connection)
    const terminal = ownFrames().map((frame) => JSON.parse(frame.split('data: ')[1]!) as unknown)
    assert.ok(terminal.some((value) => {
      const message = WsEventSchema.parse(value)
      return transition === 'accepted' ? message.event === 'call.invite.updated' && message.data.state === 'accepted'
        : message.event === 'call.updated' && message.data.status === 'ended'
    }), 'an old client which rang before the outage can retire the call after it reconnects')
    let oldClient = coldOldClient
    for (const frame of ownFrames()) {
      const id = BigInt(frame.split('\n')[0]!.slice(4))
      const original = publications.find((event) => event.id === id)!
      assert.equal(frame.split('\n')[1], `event: ${original.eventType}`)
      assert.deepEqual(JSON.parse(frame.split('data: ')[1]!), original.payload)
      const message = WsEventSchema.parse(original.payload)
      if (message.event === 'call.incoming' || message.event === 'call.invite.updated' || message.event === 'call.updated') {
        oldClient = reduceIncomingCallEvent(oldClient, { currentUserId: reader.id, now: Date.now(),
          eventId: id.toString(), event: message })
      }
    }
    assert.equal(oldClient.calls.size, 0, `the unchanged old reducer retires a ring which became ${transition} during outage`)
  }

  await prisma.call.update({ where: { id: call.id }, data: { status: 'ringing', revision: 4,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } }, data: { state: 'ringing' } } } } })
  const fresh = await currentRing()
  const verify = async (rows: RealtimeReplayEvent[], actor = identity, now = Date.now) => {
    const proof = createCurrentCallReplay(prisma, actor, now)
    await proof.prepare(rows)
    return { proof, decisions: await Promise.all(rows.map((event) => proof.authorize(event))) }
  }
  assert.deepEqual((await verify([fresh])).decisions, [userScope])
  assert.deepEqual((await verify([fresh], { ...identity, teamId: otherTeam.id })).decisions, [null])
  assert.deepEqual((await verify([{ ...fresh, recipientUserId: stranger.id }],
    { ...identity, userId: stranger.id })).decisions, [null], 'joined membership without an actual invite/caller is insufficient')
  const body = WsEventSchema.parse(fresh.payload)
  assert.equal(body.event, 'call.incoming')
  if (body.event !== 'call.incoming') assert.fail('expected the actual incoming producer')
  const uncertain = [
    { ...fresh, deliveryRoutingState: 'invalid' as const },
    { ...fresh, channelId: channel.id },
    { ...fresh, payload: { ...body, extra: 'unproven wire metadata' } },
    { ...fresh, payload: { ...body, data: { ...body.data, meetingUri: 'https://meet.example.test/old' } } },
    { ...fresh, payload: { ...body, data: { ...body.data, revision: 999 } } },
  ]
  for (const row of uncertain) assert.deepEqual((await verify([row])).decisions, [null])
  await drain()
  const before = callReads
  const repeated = Array.from({ length: 5_000 }, (_, index) => ({ ...fresh, id: fresh.id + BigInt(index) }))
  const batchTime = Date.now()
  const batch = await verify(repeated, identity, () => batchTime)
  await drain()
  assert.equal(callReads - before, 1, '5,000 same-call candidates use one calls read, with fixed relation loads')
  assert.ok(batch.decisions.every((scopes) => JSON.stringify(scopes) === JSON.stringify(userScope)))
  let now = Date.now()
  const bounded = await verify([fresh], identity, () => now)
  now += 5_001
  assert.equal(await bounded.proof.authorize(fresh), null, 'batched current authority never exceeds the existing five-second bound')
  await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: reader.id } })
  assert.equal(await getChannelIfMember(prisma, reader.id, org.id, channel.id, team.id), null)
  assert.deepEqual((await verify([fresh])).decisions, [null], 'a retained ring never resurrects revoked membership')
  await drain()
  assert.ok(callReads > 0, 'this proof executes real database reads, not a fabricated authority adapter')
})
