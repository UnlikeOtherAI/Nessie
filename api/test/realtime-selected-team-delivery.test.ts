import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { buildMessageEnvelope, createRealtimeDeliveryRouting, getChannelIfMember, type WsEventMessage } from '@nessie/runtime'
import { parseChannelId, parseDashboardId, parseOrganizationId, parseTeamId, parseUserId,
  type UoaSessionIdentity, type WsScope } from
  '@nessie/schemas'
import { createWsNotificationDelivery, type ThreadSseConnection, type UserSseConnection } from
  '../src/realtime/notification-delivery.js'
import { createWsDeliveryAuthorization, shouldDeliverWsNotification } from '../src/realtime/ws-delivery-authorization.js'
import { createEntitlementGate, createRealtimeDeliveryEntitlements, REALTIME_ENTITLEMENT_TTL_MS } from
  '../src/realtime/delivery-entitlements.js'
import { createChannelViewerAccess } from '../src/services/channel-viewer-access.js'

const organizationId = parseOrganizationId('70000000-0000-4000-8000-000000000701')
const userId = parseUserId('70000000-0000-4000-8000-000000000702')
const teamId = '70000000-0000-4000-8000-000000000703'
const channelId = '70000000-0000-4000-8000-000000000704'
const identity: UoaSessionIdentity = { organizationId: 'uoa-org', subject: 'uoa-person', teamId: 'uoa-team', tokenVersion: 3 }
const scopes: WsScope[] = [{ kind: 'user', organizationId, userId }]
const message: WsEventMessage = { type: 'event', event: 'alert.read', data: { userId, alertIds: [] },
  ts: new Date(0).toISOString() }
const deferred = () => {
  let resolve!: () => void
  return { promise: new Promise<void>((done) => { resolve = done }), release: () => resolve() }
}

// Mechanics at the declared entitlement collaborator. Actual UOA/SQL authority
// is proved separately; no fabricated route actor or permission override exists.
test('ordinary recipient-only WS/SSE reuse the original identity and bounded team proof', async () => {
  let now = 100
  let allowed = true
  let checks = 0
  const delivery = createWsNotificationDelivery({ now: () => now, entitlements: {
    canAccessTeamEvent: async (input) => {
      checks += 1
      assert.deepEqual(input.uoaIdentity, identity)
      assert.equal(input.organizationId, organizationId)
      assert.equal(input.userId, userId)
      return allowed && input.teamId === teamId && input.selectedTeamId === teamId
    },
  } })
  const frames: string[] = []
  const sent: WsEventMessage[] = []
  const connection: UserSseConnection = { kind: 'user', organizationId, userId, teamId, uoaIdentity: identity,
    scopes, channelIds: new Set(), hydrating: false, lastEventId: 0n, pending: [],
    response: { once: () => undefined, write: (frame) => { frames.push(frame); return true } } }
  delivery.userSseConnections.add(connection)
  delivery.wsConnections.add({ organizationId, userId, teamId, uoaIdentity: identity, scopes,
    close: () => undefined, send: (value) => { sent.push(value) } })
  for (let index = 0; index < 5_000; index += 1) await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(frames.length, 5_000)
  assert.equal(sent.length, 5_000)
  assert.equal(checks, 2, 'one team question per distinct connection, not per event')
  allowed = false
  now += REALTIME_ENTITLEMENT_TTL_MS + 1
  await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(frames.length, 5_000)
  assert.equal(sent.length, 5_000)
  assert.equal(checks, 4, 'retained org/recipient addressing cannot outlive team revocation')
})

test('missing selected team fails closed while auth control and unrelated routing avoid ordinary authority work', async () => {
  let checks = 0
  const revoked: string[] = []
  const delivery = createWsNotificationDelivery({ onSessionRevoked: (id) => { revoked.push(id) }, entitlements: {
    canAccessTeamEvent: async () => { checks += 1; return true },
  } })
  delivery.wsConnections.add({ organizationId, userId, scopes, close: () => undefined,
    send: () => assert.fail('missing team must not deliver') })
  await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(checks, 0)
  delivery.wsConnections.clear()
  delivery.wsConnections.add({ organizationId, userId, teamId, scopes, close: () => undefined,
    send: () => assert.fail('another user is not addressed') })
  await delivery.deliverNotification({ kind: 'ws', message, scopes: [{ kind: 'user', organizationId,
    userId: parseUserId('70000000-0000-4000-8000-000000000799') }] })
  assert.equal(checks, 0, 'cheap routing precedes any team/UOA lookup')
  await delivery.deliverNotification({ kind: 'auth', scopes: [], sessionId: 'revoked-session' })
  assert.deepEqual(revoked, ['revoked-session'])
  assert.equal(checks, 0)
})

test('an explicit recipient cannot skip an original dashboard scope', async () => {
  const dashboardId = parseDashboardId('70000000-0000-4000-8000-000000000705')
  let checks = 0
  let allowed = false
  const question = {
    connectionScopes: scopes, notificationScopes: [...scopes, { kind: 'dashboard' as const, dashboardId }],
    canAccessAgent: async () => true, canAccessChannel: async () => true, canAccessOrganization: async () => true,
    canAccessDashboard: async (id: string) => { assert.equal(id, dashboardId); checks += 1; return allowed },
  }
  assert.equal(await shouldDeliverWsNotification(question), false)
  allowed = true
  assert.equal(await shouldDeliverWsNotification(question), true)
  assert.equal(checks, 2)
})

test('retirement while direct executor custody is held refuses the late result', async () => {
  const hold = deferred()
  const entered = deferred()
  let resourceChecks = 0
  const authorization = createWsDeliveryAuthorization({ entitlements: {
    canAccessTeamEvent: async () => true,
    canAccessExecutorEvent: async () => { resourceChecks += 1; entered.release(); await hold.promise; return true },
  } })
  const connection = { organizationId, userId, teamId, scopes }
  const result = authorization.shouldDeliverEvent({ ...connection, close: () => undefined, send: () => undefined },
    message, scopes)
  assert.equal(await result, true, 'ordinary hints do not ask executor custody')
  const executorConnection = { ...connection, close: () => undefined, send: () => undefined }
  const pending = authorization.shouldDeliverEvent(executorConnection, {
    ...message, event: 'executor.status.changed', data: { executorId: randomUUID(), status: 'online',
      lastSeenAt: null, statusDetail: null, updatedAt: new Date(0).toISOString(), removed: false },
  }, scopes)
  await entered.promise
  assert.equal(resourceChecks, 1)
  authorization.disposeConnection(executorConnection)
  hold.release()
  assert.equal(await pending, false)
})

test('concurrent WS delivery shares one held team question but checks executor custody for every event', async () => {
  const hold = deferred()
  const entered = deferred()
  let teamChecks = 0
  let executorChecks = 0
  let sent = 0
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async () => { teamChecks += 1; entered.release(); await hold.promise; return true },
    canAccessExecutorEvent: async () => { executorChecks += 1; return true },
  } })
  delivery.wsConnections.add({ organizationId, userId, teamId, scopes, close: () => undefined,
    send: () => { sent += 1 } })
  const status: WsEventMessage = { ...message, event: 'executor.status.changed',
    data: { executorId: randomUUID(), status: 'online', lastSeenAt: null, statusDetail: null,
      updatedAt: new Date(0).toISOString(), removed: false } }
  const pending = Array.from({ length: 20 }, () => delivery.deliverNotification({ kind: 'ws', message: status, scopes }))
  await entered.promise
  try {
    assert.equal(teamChecks, 1, 'concurrent notifications of one connection must not multiply the same fresh UOA question')
    assert.equal(executorChecks, 0)
  } finally { hold.release(); await Promise.all(pending) }
  assert.equal(sent, 20)
  assert.equal(executorChecks, 20, 'pending team sharing must not cache direct executor custody')
})

test('pending entitlement questions remain independent by key and failed questions retry', async () => {
  const a = deferred()
  const b = deferred()
  const enteredA = deferred()
  const enteredB = deferred()
  const questions: string[] = []
  const gate = createEntitlementGate(async (key) => {
    questions.push(key)
    if (key === 'a') { enteredA.release(); await a.promise }
    else { enteredB.release(); await b.promise }
    return true
  })
  const first = gate('a')
  let secondSettled = false
  const second = gate('b').then((value) => { secondSettled = true; return value })
  await Promise.all([enteredA.promise, enteredB.promise])
  assert.deepEqual(questions, ['a', 'b'])
  a.release()
  assert.equal(await first, true)
  assert.equal(secondSettled, false, 'one key must not release a different pending authority question')
  b.release()
  assert.equal(await second, true)

  let reject!: (error: Error) => void
  const failure = new Promise<void>((_resolve, fail) => { reject = fail })
  const entered = deferred()
  let failing = true
  let attempts = 0
  const retry = createEntitlementGate(async () => {
    attempts += 1
    if (failing) { entered.release(); await failure }
    return true
  })
  const pending = [retry('same'), retry('same')]
  await entered.promise
  reject(new Error('controlled authority transport failure'))
  const outcomes = await Promise.allSettled(pending)
  assert.ok(outcomes.every((outcome) => outcome.status === 'rejected'))
  assert.equal(attempts, 1, 'concurrent callers share failure, not separate authority requests')
  failing = false
  assert.equal(await retry('same'), true)
  assert.equal(attempts, 2, 'a rejected question cannot poison the retry window')
})

test('issuance expiry starts a new question and an older held result cannot replace its verdict', async () => {
  const hold = deferred()
  const entered = deferred()
  let now = 0
  let attempts = 0
  const gate = createEntitlementGate(async () => {
    attempts += 1
    if (attempts === 1) { entered.release(); await hold.promise; return true }
    return false
  }, { now: () => now })
  const prior = gate('same')
  await entered.promise
  now = REALTIME_ENTITLEMENT_TTL_MS + 1
  assert.equal(await gate('same'), false, 'expired in-flight work cannot block a fresh authority question')
  hold.release()
  assert.equal(await prior, false, 'an issuance-expired result is no longer proof for delivery')
  assert.equal(await gate('same'), false)
  assert.equal(attempts, 2, 'late old completion cannot overwrite the newer negative receipt')
})

test('retired concurrent WS deliveries write nothing after their shared team question settles', async () => {
  const hold = deferred()
  const entered = deferred()
  let teamChecks = 0
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessTeamEvent: async () => { teamChecks += 1; entered.release(); await hold.promise; return true },
  } })
  const connection = { organizationId, userId, teamId, scopes, close: () => undefined,
    send: () => assert.fail('retired shared verdict must never write') }
  delivery.wsConnections.add(connection)
  const pending = Array.from({ length: 20 }, () => delivery.deliverNotification({ kind: 'ws', message, scopes }))
  await entered.promise
  delivery.disposeConnection(connection)
  hold.release()
  await Promise.all(pending)
  assert.equal(teamChecks, 1)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('original recipient plus resource scopes preserve selected-team authority on every delivery lane', async (t) => {
  // Local-authority fixture only. Real session admission/UOA transport are a
  // separate proof; these are the actual production database predicates.
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `PERF07 original scopes ${randomUUID()}` } })
  const teams: string[] = []
  let readerId: string | undefined
  t.after(async () => {
    try {
      await prisma.project.updateMany({ where: { organizationId: org.id }, data: { teamId: null } })
      await prisma.team.deleteMany({ where: { id: { in: teams } } })
      await prisma.organization.delete({ where: { id: org.id } })
      if (readerId) await prisma.user.delete({ where: { id: readerId } })
    } finally { await prisma.$disconnect() }
  })
  const reader = await prisma.user.create({ data: {
    displayName: 'Local two-team reader', email: `${randomUUID()}@local.test`,
  } })
  readerId = reader.id
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: reader.id } })
  const room = async (name: string) => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name } })
    const team = await prisma.team.create({ data: { projectId: project.id, name,
      members: { create: { userId: reader.id } } } })
    teams.push(team.id)
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
      teamId: team.id, label: name, visibility: 'private', members: { create: { userId: reader.id } } } })
    return { team, channel }
  }
  const a = await room('A')
  const b = await room('B')
  assert.ok(await getChannelIfMember(prisma, reader.id, org.id, a.channel.id, a.team.id))
  assert.ok(await getChannelIfMember(prisma, reader.id, org.id, b.channel.id, b.team.id), 'B is a real joined room')
  assert.equal(await getChannelIfMember(prisma, reader.id, org.id, b.channel.id, a.team.id), null,
    'joining B does not make it readable while A is selected')
  const entitlements = createRealtimeDeliveryEntitlements(prisma)
  assert.equal(await entitlements.canAccessTeamEvent?.({ organizationId: org.id, userId: reader.id,
    teamId: b.team.id, selectedTeamId: b.team.id }), true, 'B membership is current, not revoked')
  const audience: WsScope = { kind: 'user', organizationId: parseOrganizationId(org.id), userId: parseUserId(reader.id) }
  const channelA: WsScope = { kind: 'channel', channelId: parseChannelId(a.channel.id) }
  const channelB: WsScope = { kind: 'channel', channelId: parseChannelId(b.channel.id) }
  const teamScope = (id: string): WsScope => ({ kind: 'team', organizationId: parseOrganizationId(org.id),
    teamId: parseTeamId(id) })
  const preview = (channel: string, content: string): WsEventMessage => ({ type: 'event', event: 'message.new',
    ts: new Date(0).toISOString(), data: buildMessageEnvelope({ channelId: channel, threadId: randomUUID(),
      message: { id: randomUUID(), userId: reader.id, role: 'user', content } }) })
  const hint: WsEventMessage = { ...message, data: { userId: reader.id, alertIds: [] } }
  const cases: { scopes: WsScope[]; message: WsEventMessage }[] = [
    { scopes: [audience, channelB], message: preview(b.channel.id, 'forbidden B preview') },
    { scopes: [audience, teamScope(b.team.id)], message: hint },
    { scopes: [audience, channelA, channelB], message: preview(b.channel.id, 'forbidden sibling preview') },
    { scopes: [{ ...audience, userId: parseUserId(randomUUID()) }, channelA], message: preview(a.channel.id, 'wrong reader') },
    { scopes: [channelA, teamScope(b.team.id)], message: preview(a.channel.id, 'forbidden contradictory team preview') },
    { scopes: [channelA], message: preview(a.channel.id, 'ordinary A preview') },
    { scopes: [audience, teamScope(a.team.id), channelA], message: preview(a.channel.id, 'entitled A preview') },
    { scopes: [audience], message: hint },
    { scopes: [{ kind: 'organization', organizationId: parseOrganizationId(org.id) }, audience], message: hint },
  ]
  const access = createChannelViewerAccess(prisma)
  for (const lane of ['ws', 'live', 'replay', 'pending', 'pending-idless'] as const) {
    const frames: string[] = []
    const delivery = createWsNotificationDelivery({ entitlements,
      canAccessChannelEvent: access.canAccessChannelRealtimeEvent,
      canAccessDashboardEvent: access.canAccessDashboardRealtimeEvent })
    const connection: UserSseConnection = { kind: 'user', organizationId: org.id, userId: reader.id, teamId: a.team.id,
      scopes: [audience, channelA], channelIds: new Set([a.channel.id]), hydrating: lane.startsWith('pending'),
      lastEventId: 0n, pending: [], response: { once: () => undefined,
        write: (frame) => { frames.push(frame); return true } } }
    if (lane === 'ws') delivery.wsConnections.add({ ...connection, close: () => undefined,
      send: (event) => { frames.push(JSON.stringify(event)) } })
    else delivery.userSseConnections.add(connection)
    for (const [index, item] of cases.entries()) {
      if (lane === 'replay') await delivery.deliverUserReplayEvent(connection, {
        id: BigInt(index + 1), channelId: item.scopes.find((scope) => scope.kind === 'channel')?.channelId ?? null,
        recipientUserId: item.scopes.find((scope) => scope.kind === 'user')?.userId ?? null, eventType: item.message.event,
        payload: item.message, createdAt: new Date(0), deliveryRouting: createRealtimeDeliveryRouting(item.scopes),
      })
      else await delivery.deliverNotification({ kind: 'ws', ...item,
        ...(lane === 'pending-idless' ? {} : { eventId: String(index + 1) }) })
    }
    if (lane.startsWith('pending')) {
      assert.equal(frames.length, 0)
      assert.equal(lane === 'pending' ? connection.pending.length : connection.pendingLive?.length, 8,
        'only the addressed original audiences enter the pending drain')
      if (lane === 'pending') assert.deepEqual(connection.pending[0]?.deliveryRouting,
        createRealtimeDeliveryRouting(cases[0]!.scopes))
      await delivery.finishUserHydration(connection)
    }
    assert.equal(frames.length, 4, `${lane}: only the two A previews and two existing recipient hints are delivered`)
    assert.equal(frames.some((frame) => frame.includes('forbidden') || frame.includes('wrong reader')), false, lane)
    assert.equal(frames.filter((frame) => frame.includes('entitled A preview')).length, 1, lane)
    assert.equal(frames.filter((frame) => frame.includes('ordinary A preview')).length, 1, lane)
    if (lane !== 'ws') assert.equal(connection.lastEventId, lane === 'pending-idless' ? 0n : 9n)
  }
})

test('retirement during team or channel proof neither writes nor starts a later thread resource check', async () => {
  for (const stage of ['team', 'channel'] as const) {
    const hold = deferred()
    const entered = deferred()
    let channelChecks = 0
    const authorization = createWsDeliveryAuthorization({ entitlements: {
      canAccessTeamEvent: async () => {
        if (stage === 'team') { entered.release(); await hold.promise }
        return true
      },
    }, canAccessChannelEvent: async () => {
      channelChecks += 1
      if (stage === 'channel') { entered.release(); await hold.promise }
      return true
    } })
    const connection: ThreadSseConnection = { kind: 'thread', threadId: 'thread', channelId,
      viewer: { organizationId, userId, teamId, uoaIdentity: identity }, hydrating: false,
      lastSequence: 0, pending: [], saturated: false,
      response: { once: () => undefined, write: () => assert.fail('retired proof cannot write') } }
    const verdict = authorization.threadConnectionStillEntitled(connection)
    await entered.promise
    authorization.disposeConnection(connection)
    hold.release()
    assert.equal(await verdict, false)
    assert.equal(channelChecks, stage === 'team' ? 0 : 1)
    assert.equal(await authorization.threadConnectionStillEntitled(connection), false)
    assert.equal(channelChecks, stage === 'team' ? 0 : 1, 'retired callbacks cannot recreate an authorization lifetime')
    const trusted = { ...connection, viewer: null }
    assert.equal(await authorization.threadConnectionStillEntitled(trusted), true, 'trusted internal path stays explicit')
  }
})
