import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { createRealtimeDeliveryRouting, getChannelIfMember, listRealtimeEventsAfterCursor, type PgRealtimeTransport,
  type RealtimeReplayEvent } from '@nessie/runtime'
import { publishCallStartedRealtime, publishCallTransitionRealtime } from '@nessie/team-admin'
import { parseChannelId, parseOrganizationId, parseUserId, WsEventSchema, type WsScope } from '@nessie/schemas'
import { createCurrentCallDelivery, type CurrentCallDelivery } from '../src/services/current-call-delivery.js'
import { createWsNotificationDelivery, type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { createWsDeliveryAuthorization } from '../src/realtime/ws-delivery-authorization.js'
import { initialIncomingCallState, reduceIncomingCallEvent } from './fixtures/frozen-95fa-incoming-call-reducer.js'
import { createRealtimeDeliveryEntitlements } from '../src/realtime/delivery-entitlements.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('legacy call replay uses current joined-member/invite proofs and original single-audience producer facts', async (t) => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const proofs = new Set<CurrentCallDelivery>()
  t.after(() => { for (const proof of proofs) proof.dispose() })
  const createProof = (actor: { organizationId: string; userId: string; teamId?: string }, now = Date.now) => {
    const proof = createCurrentCallDelivery(prisma, actor, now)
    proofs.add(proof)
    return proof
  }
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
  const otherProject = await prisma.project.create({ data: { organizationId: org.id, name: 'other calls' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'selected' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'other' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  const entitlements = createRealtimeDeliveryEntitlements(prisma)
  t.after(async () => {
    try {
      await prisma.project.updateMany({ where: { id: { in: [project.id, otherProject.id] } }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.team.deleteMany({ where: { id: { in: [team.id, otherTeam.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: [caller.id, reader.id, stranger.id] } } })
    } finally { await pool.end(); await prisma.$disconnect() }
  })
  await prisma.organizationMember.createMany({ data: [caller, reader, stranger].map(({ id }) => ({
    organizationId: org.id, userId: id, role: 'member' as const,
  })) })
  await prisma.teamMember.createMany({ data: [
    ...[caller, reader, stranger].map(({ id }) => ({ teamId: team.id, userId: id })),
    { teamId: otherTeam.id, userId: reader.id },
  ] })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, label: 'current room', slug: 'current-room', visibility: 'private',
    members: { create: [{ userId: reader.id }, { userId: stranger.id }, { userId: caller.id }] } } })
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
  const userScope: WsScope[] = [{ kind: 'user', organizationId: parseOrganizationId(org.id),
    userId: parseUserId(reader.id) }]
  const frames: string[] = []
  const delivery = createWsNotificationDelivery({
    entitlements,
    createCallDelivery: (actor) => createProof(actor),
    canAccessChannelEvent: async ({ channelId }) => Boolean(await getChannelIfMember(prisma,
      reader.id, org.id, channelId, team.id)),
  })
  const connection: UserSseConnection = { kind: 'user', ...identity,
    channelIds: new Set([channel.id]),
    scopes: [...userScope, { kind: 'channel', channelId: parseChannelId(channel.id) }],
    hydrating: true, lastEventId: 0n, resumeCursor: { kind: 'cold' }, pending: [],
    response: { once: () => undefined, write: (frame) => { frames.push(frame); return true } } }
  delivery.userSseConnections.add(connection)
  t.after(() => delivery.disposeConnection(connection))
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
  const beforeIdless = frames.length
  await delivery.deliverNotification({ kind: 'ws', message: originalRing, scopes: userScope })
  assert.equal(frames.length, beforeIdless + 1, 'an authorized old idless call publisher still reaches the user lane')
  assert.ok(frames.at(-1)?.startsWith('event: call.incoming\n'))
  assert.equal(connection.lastEventId, ring.id, 'the idless call cannot invent replay coverage')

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
      if (message.event === 'call.incoming' || message.event === 'call.invite.updated'
        || message.event === 'call.updated') {
        oldClient = reduceIncomingCallEvent(oldClient, { currentUserId: reader.id, now: Date.now(),
          eventId: id.toString(), event: message })
      }
    }
    assert.equal(oldClient.calls.size, 0, `the unchanged old reducer retires a ring which became ${transition} during outage`)
  }

  await prisma.call.update({ where: { id: call.id }, data: { status: 'ringing', revision: 4,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
      data: { state: 'ringing' } } } } })
  const fresh = await currentRing()
  const verify = async (rows: RealtimeReplayEvent[], actor = identity, now = Date.now) => {
    const proof = createProof(actor, now)
    await proof.beginReplay(rows)
    return { proof, decisions: await Promise.all(rows.map((event) => proof.legacyScopes(event))) }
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
  assert.equal(await bounded.proof.legacyScopes(fresh), null, 'batched current authority never exceeds the existing five-second bound')
  assert.equal(bounded.proof.finishReplay(), true, 'expired authority requests one entitled reconciliation')

  // New routing proves addressing, not the call's selected-team resource.
  // The canonical gate still runs after the recipient fast path.
  const known = { ...fresh, deliveryRouting: createRealtimeDeliveryRouting(userScope),
    deliveryRoutingState: 'known' as const }
  const wrongTeam = createProof({ ...identity, teamId: otherTeam.id })
  await wrongTeam.beginReplay([known])
  assert.equal(await wrongTeam.authorize(body), false, 'a member of A cannot receive its call while B is selected')
  assert.equal(wrongTeam.finishReplay(), false)
  const canonical = createWsDeliveryAuthorization({ entitlements, createCallDelivery: (actor) => createProof(actor),
    canAccessChannelEvent: async ({ userId, organizationId, channelId, teamId }) => Boolean(teamId
      && await getChannelIfMember(prisma, userId, organizationId, channelId, teamId)) })
  const selectedOther = { ...connection, teamId: otherTeam.id }
  assert.equal(await entitlements.canAccessTeamEvent!({ ...selectedOther, selectedTeamId: otherTeam.id }), true,
    'selected B is itself currently admitted: the call resource gate must still refuse A')
  assert.equal(await canonical.shouldDeliverEvent(selectedOther, body, userScope), false,
    'ordinary user routing cannot bypass the typed selected-team call gate')
  canonical.disposeConnection(selectedOther)
  assert.equal(await canonical.shouldDeliverEvent(selectedOther, body, userScope), false,
    'a retired connection cannot create another resource lifetime')
  let liveTime = Date.now()
  const liveProof = createProof(identity, () => liveTime)
  await drain()
  const liveBefore = callReads
  assert.ok((await Promise.all(Array.from({ length: 5_000 }, () => liveProof.authorize(body)))).every(Boolean))
  await drain()
  assert.equal(callReads - liveBefore, 1, 'concurrent same-call live frames share one resource read')
  assert.equal(await liveProof.authorize({ ...body, data: { ...body.data, meetingUri: 'https://meet.example.test/stale' } }),
    false, 'cached records never cache a permissive verdict for different original facts')
  await drain()
  const futureBefore = callReads
  const future = { ...body, data: { ...body.data, revision: 999 } }
  assert.ok((await Promise.all(Array.from({ length: 5_000 }, () => liveProof.authorize(future))))
    .every((allowed) => !allowed))
  await drain()
  assert.equal(callReads - futureBefore, 1, 'identical refused future revisions do not force an authorization storm')
  const banner = WsEventSchema.parse({ type: 'event', ts: body.ts, event: 'call.updated', data: {
    callId: call.id, channelId: channel.id, status: 'ringing', meetingUri: call.meetingUri, revision: 4,
  } })
  const memberProof = createProof({ ...identity, userId: stranger.id })
  assert.equal(await memberProof.authorize(banner), true, 'joined non-invitees retain ordinary channel call banners')
  assert.equal(await memberProof.authorize(body), false, 'the same joined member cannot receive an incoming invite body')
  const callerProof = createProof({ ...identity, userId: caller.id })
  const invite = (subject: string) => WsEventSchema.parse({ type: 'event', ts: body.ts, event: 'call.invite.updated',
    data: { callId: call.id, userId: subject, state: 'ringing', revision: 4 } })
  assert.equal(await callerProof.authorize(invite(reader.id)), true)
  await drain()
  const subjectBefore = callReads
  assert.equal(await callerProof.authorize(invite(stranger.id)), false)
  await drain()
  assert.equal(callReads - subjectBefore, 1, 'an uncovered invite subject requires a fresh projection')
  await prisma.call.update({ where: { id: call.id }, data: { revision: 5,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
      data: { state: 'accepted' } } } } })
  const accepted = WsEventSchema.parse({ ...invite(reader.id), data: {
    callId: call.id, userId: reader.id, state: 'accepted', revision: 5,
  } })
  assert.equal(await callerProof.authorize(accepted), true, 'a newer revision refreshes a still-fresh live record')
  assert.equal(await liveProof.authorize({ ...body, data: { ...body.data, revision: 5 } }), false,
    'a newer live event cannot reuse the old ringing invite')
  await prisma.call.update({ where: { id: call.id }, data: { revision: 6,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
      data: { state: 'ringing' } } } } })

  let replayNow = Date.now()
  const expiring = createProof(identity, () => replayNow)
  const newer = { ...known, payload: { ...body, data: { ...body.data, revision: 6 } } }
  const many = Array.from({ length: 5_000 }, (_, index) => ({ ...newer, id: fresh.id + BigInt(index) }))
  await drain()
  const expiredBefore = callReads
  await expiring.beginReplay(many)
  assert.equal(await expiring.authorize(newer.payload), true)
  replayNow += 5_001
  assert.ok((await Promise.all(many.map((row) => expiring.authorize(row.payload)))).every((allowed) => !allowed))
  assert.equal(expiring.finishReplay(), true)
  assert.equal(expiring.takeRecoveryRequest(), false, 'expiry is consumed once, rather than one gap per withheld frame')
  await drain()
  assert.equal(callReads - expiredBefore, 1, 'expired prepared replay does not degrade into thousands of lookups')
  expiring.dispose()
  await drain()
  const retiredBefore = callReads
  await expiring.beginReplay([newer])
  assert.equal(await expiring.authorize(newer.payload), false, 'retired sockets cannot use late resource results')
  await drain()
  assert.equal(callReads - retiredBefore, 0, 'a retired replay session cannot start another resource read')

  // Actual hydration consumes one expiry receipt, never 4,999 per-row reads or
  // fabricated delivered ids. This is a controlled backlog fixture over the
  // real calls reader; SQL replay selection has separate runtime DB coverage.
  let hydrationNow = Date.now()
  let hydrationProof!: CurrentCallDelivery
  const expiringDelivery = createWsNotificationDelivery({
    entitlements,
    createCallDelivery: (actor) => { hydrationProof = createProof(actor, () => hydrationNow); return hydrationProof },
  })
  const expiredFrames: string[] = []
  const expiringConnection: UserSseConnection = { ...connection, pending: [], hydrating: true,
    resumeCursor: { kind: 'cold' }, lastEventId: 0n, scannedEventId: 0n,
    response: { once: () => undefined, write: (frame) => {
      expiredFrames.push(frame)
      if (frame.startsWith('id:')) hydrationNow += 5_001
      return true
    } } }
  expiringDelivery.userSseConnections.add(expiringConnection)
  const expiringHydration = createConnectionHydration({ ...expiringDelivery, transport: {
    listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({ events: many, truncated: false }),
  } })
  await drain()
  const hydrationBefore = callReads
  await expiringHydration.hydrateUserConnection(expiringConnection)
  await drain()
  assert.equal(callReads - hydrationBefore, 1)
  assert.equal(expiredFrames.filter((frame) => frame.startsWith('id:')).length, 1)
  assert.equal(expiredFrames.filter((frame) => frame.includes('event: realtime.gap')).length, 1)
  assert.equal(expiringConnection.lastEventId, many[0]!.id)
  assert.equal(expiringConnection.scannedEventId, many.at(-1)!.id, 'scanning is not acknowledged client coverage')
  assert.equal(expiringConnection.hydrating, false)
  assert.equal(hydrationProof.takeRecoveryRequest(), false)
  expiringDelivery.disposeConnection(expiringConnection)

  const failedDelivery = createWsNotificationDelivery({ entitlements, createCallDelivery: (actor) => {
    hydrationProof = createProof(actor); return hydrationProof
  } })
  const failedConnection: UserSseConnection = { ...expiringConnection, pending: [], hydrating: true,
    resumeCursor: { kind: 'cold' }, lastEventId: 0n, scannedEventId: 0n,
    response: { once: () => undefined, write: () => { throw new Error('closed fixture socket') } } }
  failedDelivery.userSseConnections.add(failedConnection)
  const failedHydration = createConnectionHydration({ ...failedDelivery, transport: {
    listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({ events: [newer], truncated: false }),
  } })
  await assert.rejects(failedHydration.hydrateUserConnection(failedConnection), /closed fixture socket/)
  await prisma.call.update({ where: { id: call.id }, data: { revision: 7,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
      data: { state: 'accepted' } } } } })
  await drain()
  const cleanupBefore = callReads
  assert.equal(await hydrationProof.authorize(newer.payload), false, 'a failed hydration cannot retain its replay batch')
  await drain()
  assert.equal(callReads - cleanupBefore, 1, 'post-failure live authority comes from a new resource read')
  failedDelivery.disposeConnection(failedConnection)
  await prisma.call.update({ where: { id: call.id }, data: { revision: 8,
    invites: { update: { where: { callId_userId: { callId: call.id, userId: reader.id } },
      data: { state: 'ringing' } } } } })
  await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: reader.id } })
  assert.equal(await getChannelIfMember(prisma, reader.id, org.id, channel.id, team.id), null)
  liveTime += 5_001
  assert.equal(await liveProof.authorize(body), false, 'a five-second live record cannot outlive revoked joined membership')
  assert.deepEqual((await verify([fresh])).decisions, [null], 'a retained ring never resurrects revoked membership')
  await drain()
  assert.ok(callReads > 0, 'this proof executes real database reads, not a fabricated authority adapter')
})
