import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { CallRecordSchema, ChannelRecordSchema, parseUserId, type CallIncomingEvent } from '@nessie/schemas'
import { createIncomingCallReader, readInvitedIncomingCall } from '../src/facades/calls/incoming-call-reader.js'
import { asIncomingCall } from '../src/facades/calls/call-presentation.js'
import { createIncomingCallRecovery } from '../src/facades/calls/incoming-call-recovery.js'
import { initialIncomingCallState, reconcileIncomingCallSnapshot,
  reduceIncomingCallEvent } from '../src/facades/calls/incoming-call-reducer.js'
import type { IncomingCallRead } from '../src/facades/calls/incoming-call-reader.js'
import { createCallPresentationReceipts } from '../src/facades/calls/call-presentation-receipts.js'

const user = parseUserId('70000000-0000-4000-8000-000000000011')
const id = '70000000-0000-4000-8000-000000000012'
const channelId = '70000000-0000-4000-8000-000000000013'
const call = CallRecordSchema.parse({ id, channelId, channelName: 'current room', roomId: null,
  provider: 'jitsi', meetingUri: 'https://meet.example.test/current', status: 'ringing',
  startedById: user, startedByDisplayName: 'current caller', startedAt: new Date().toISOString(),
  ringExpiresAt: new Date(Date.now() + 60_000).toISOString(), endedAt: null, revision: 3,
  participants: [], invites: [{ userId: user, displayName: 'local invitee', state: 'ringing', respondedAt: null }] })
const announcement = { ...asIncomingCall(call)!, channelName: 'unverified announcement',
  meetingUri: 'https://meet.example.test/unverified' }
const channel = ChannelRecordSchema.parse({ id: channelId, label: 'current room', type: 'standard',
  visibility: 'public', organizationId: id, projectId: id, projectName: 'project', teamId: id,
  teamName: 'selected', defaultThreadId: id, viewerCanManage: false, viewerCanManageAgents: false,
  viewerIsMember: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
const unsupported = () => new ApiClientError('Route GET:/api/calls/incoming not found', 'NOT_FOUND', 404)
const fixture = (route: (path: string) => unknown | Promise<unknown>, announcements = () => [announcement],
  presentation?: { current: () => CallIncomingEvent | null; version: () => number }) => {
  const paths: string[] = []
  const signals: (AbortSignal | undefined)[] = []
  const api: Pick<ApiClient, 'get'> = { get: async (path, schema, options) => {
    paths.push(path)
    signals.push(options?.signal)
    const raw = await route(path)
    if (!schema) throw new Error('Every compatibility response must use its owning schema')
    const parsed = schema.safeParse(raw)
    if (!parsed.success) throw new Error(`Invalid fixture for ${path}`)
    return parsed.data
  } }
  const signal = new AbortController().signal
  return { api, read: createIncomingCallReader({ api, userId: user, announcements,
    presented: presentation?.current, presentationVersion: presentation?.version }), paths, signals, signal }
}
const oldRoute = (path: string) => {
  if (path === '/api/calls/incoming') throw unsupported()
  if (path === `/api/channels/${channelId}`) return { access: 'full', channel, viewerIsMember: true }
  if (path === `/api/channels/${channelId}/call`) return call
  assert.fail(`Unexpected compatibility request ${path}`)
}

test('old API verifies an announced ring through joined channel and current call reads before presentation', async () => {
  const f = fixture(oldRoute)
  const first = await f.read(f.signal)
  assert.deepEqual(first.calls, [asIncomingCall(call)])
  assert.equal(first.calls[0]?.meetingUri, call.meetingUri, 'never present the unverified announcement body')
  assert.deepEqual(first.checkedCallIds, new Set([id]))
  assert.deepEqual(f.paths, ['/api/calls/incoming', `/api/channels/${channelId}`, `/api/channels/${channelId}/call`])
  await f.read(f.signal)
  assert.equal(f.paths.filter((path) => path === '/api/calls/incoming').length, 1,
    'one exact unsupported receipt selects the lifetime-scoped compatibility path')
  assert.ok(f.signals.every((signal) => signal === f.signal))
})

test('old API cold attach discovers no unknown calls, then a live announcement can be verified', async () => {
  let announcements: CallIncomingEvent[] = []
  const f = fixture(oldRoute, () => announcements)
  assert.deepEqual((await f.read(f.signal)).calls, [])
  assert.deepEqual(f.paths, ['/api/calls/incoming'])
  announcements = [announcement]
  assert.equal((await f.read(f.signal)).calls.length, 1)
  assert.equal(f.paths.length, 3)
})

test('only the exact route-missing receipt permits fallback; authority/resource refusals remain terminal', async () => {
  for (const failure of [new ApiClientError('Unauthorized', 'UNAUTHORIZED', 401),
    new ApiClientError('Forbidden', 'FORBIDDEN', 403), new ApiClientError('Record not found', 'NOT_FOUND', 404),
    new ApiClientError('Route GET:/api/calls/incoming not found', 'FORBIDDEN', 404)]) {
    const f = fixture(() => { throw failure })
    await assert.rejects(f.read(f.signal), (error) => error === failure)
    assert.equal(f.paths.length, 1)
  }
  for (const status of [401, 403]) {
    const refusal = new ApiClientError('Resource refused', 'NOT_FOUND', status)
    const f = fixture((path) => path === '/api/calls/incoming' ? oldRoute(path) : Promise.reject(refusal))
    await assert.rejects(f.read(f.signal), (error) => error === refusal)
    assert.equal(f.paths.length, 2, 'a channel refusal cannot fall through to a call body')
  }
})

test('one old API resource refusal retires checked A while entitled B continues through the real recovery reducer', async () => {
  const other = CallRecordSchema.parse({ ...call, id: '70000000-0000-4000-8000-000000000022',
    channelId: '70000000-0000-4000-8000-000000000023' })
  for (const status of [403, 404]) {
    const f = fixture((path) => {
      if (path === `/api/channels/${channelId}/call`) {
        throw new ApiClientError('Call resource refused', status === 403 ? 'CHANNEL_FORBIDDEN' : 'CHANNEL_NOT_FOUND', status)
      }
      if (path === `/api/channels/${other.channelId}`) {
        return { access: 'full', channel: { ...channel, id: other.channelId }, viewerIsMember: true }
      }
      if (path === `/api/channels/${other.channelId}/call`) return other
      return oldRoute(path)
    }, () => [announcement, asIncomingCall(other)!])
    let state = initialIncomingCallState()
    for (const data of [announcement, asIncomingCall(other)!]) state = reduceIncomingCallEvent(state,
      { event: { event: 'call.incoming', data }, currentUserId: user, now: Date.now() })
    let applied!: (result: IncomingCallRead) => void
    let refused!: (error: Error) => void
    const complete = new Promise<IncomingCallRead>((resolve, reject) => { applied = resolve; refused = reject })
    const recovery = createIncomingCallRecovery({ isCurrent: () => true, version: () => state.version,
      load: f.read, apply: (result, startedVersion) => {
        state = reconcileIncomingCallSnapshot(state, {
          ...result, startedVersion, currentUserId: user, now: Date.now(),
        })
        applied(result)
      }, retire: () => refused(new Error('A resource-specific refusal must not retire B')) })
    try {
      recovery.connected({ openedAt: Date.now(), resumed: false })
      const result = await complete
      assert.deepEqual(result.checkedCallIds, new Set([id, other.id]))
      assert.deepEqual([...state.calls.keys()], [other.id])
      assert.equal(state.calls.get(other.id)?.meetingUri, other.meetingUri)
      assert.equal(f.paths.filter((path) => path.endsWith(`/channels/${channelId}/call`)).length, 1)
      assert.ok(f.paths.includes(`/api/channels/${other.channelId}/call`))
    } finally { recovery.dispose() }
  }
})

test('public visibility, inherited Clients membership and a retired invite cannot resurrect a ring', async () => {
  for (const projection of [
    { access: 'full', channel: { ...channel, viewerIsMember: false }, viewerIsMember: false },
    { access: 'limited', id: channelId, label: 'current room', description: null, visibility: 'public',
      members: [], projectName: 'project', teamName: 'selected' },
    { access: 'full', channel: { ...channel, systemChannelType: 'client_channel', scope: 'clients',
      projectId: null, projectName: null }, viewerIsMember: true },
  ]) {
    const f = fixture((path) => {
      if (path.endsWith('/members')) return []
      if (path === `/api/channels/${channelId}`) return projection
      return oldRoute(path)
    })
    assert.deepEqual((await f.read(f.signal)).calls, [])
    assert.equal(f.paths.some((path) => path.endsWith('/call')), false)
  }
  for (const current of [null, { ...call, id: channelId }, { ...call, status: 'ended' },
    { ...call, invites: [{ ...call.invites[0]!, state: 'accepted' }] },
    { ...call, ringExpiresAt: new Date(0).toISOString() }]) {
    const f = fixture((path) => path.endsWith('/call') ? current : oldRoute(path))
    const result = await f.read(f.signal)
    assert.deepEqual(result.calls, [])
    assert.deepEqual(result.checkedCallIds, new Set([id]))
  }
})

test('current API uses one complete read and preserves its ordinary failures', async () => {
  const f = fixture(() => [asIncomingCall(call)])
  const result = await f.read(f.signal)
  assert.equal(result.checkedCallIds, undefined)
  assert.equal(result.calls.length, 1)
  assert.deepEqual(f.paths, ['/api/calls/incoming'])
})

test('push intents reuse joined-current-invite proof; only explicit Accept may resume an accepted live call', async () => {
  const accepted = { ...call, status: 'active', ringExpiresAt: new Date(0).toISOString(),
    invites: [{ ...call.invites[0]!, state: 'accepted' }] }
  const f = fixture((path) => path.endsWith('/call') ? accepted : oldRoute(path))
  const reference = { api: f.api, userId: user, channelId, callId: id }
  assert.equal(await readInvitedIncomingCall(reference, f.signal), null)
  assert.equal((await readInvitedIncomingCall({ ...reference, allowAccepted: true }, f.signal))?.callId, id)
  assert.equal(f.paths.includes('/api/calls/incoming'), false, 'an explicit intent uses existing exact resource reads')
  const denied = fixture((path) => path === `/api/channels/${channelId}`
    ? { access: 'full', channel, viewerIsMember: false } : oldRoute(path))
  assert.equal(await readInvitedIncomingCall({ ...reference, api: denied.api, allowAccepted: true },
    denied.signal), null)
  assert.equal(denied.paths.length, 1, 'Accept intent cannot bypass joined membership')
})

test('a delayed A response from a retired attempt cannot verify A or continue into B', async () => {
  const controller = new AbortController()
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let started!: () => void
  const requested = new Promise<void>((resolve) => { started = resolve })
  const f = fixture((path) => {
    if (path === `/api/channels/${channelId}`) { started(); return held.then(() => oldRoute(path)) }
    return oldRoute(path)
  }, () => [announcement, { ...announcement, callId: '70000000-0000-4000-8000-000000000022' }])
  const reading = f.read(controller.signal)
  await requested
  controller.abort()
  release()
  await assert.rejects(reading,
    (error) => error instanceof DOMException && error.name === 'AbortError')
  assert.deepEqual(f.paths, ['/api/calls/incoming', `/api/channels/${channelId}`])
})

test('one attach reader verifies an accepted local A outside the ringing list while retaining ringing B', async () => {
  const other = asIncomingCall({ ...call, id: '70000000-0000-4000-8000-000000000022' })!
  const accepted = { ...call, status: 'active', revision: 4, ringExpiresAt: new Date(0).toISOString(),
    invites: [{ ...call.invites[0]!, state: 'accepted' }] }
  const receipts = createCallPresentationReceipts()
  const visible = { ...announcement }
  const receipt = receipts.capture(visible.callId)
  const f = fixture((path) => {
    if (path === '/api/calls/incoming') return [other]
    if (path.endsWith('/call')) return accepted
    return oldRoute(path)
  }, () => [], { current: () => visible, version: receipts.version })
  const result = await f.read(f.signal)
  assert.deepEqual(result.calls, [other], 'accepted A never becomes a ringing-list entry')
  assert.equal(result.presentation?.reference, visible)
  assert.deepEqual(result.presentation?.call, asIncomingCall(accepted))
  assert.equal(result.receiptVersion, receipts.version())
  assert.equal(receipt.isCurrent(), true)
  assert.deepEqual(f.paths, ['/api/calls/incoming', `/api/channels/${channelId}`, `/api/channels/${channelId}/call`])
  receipt.release()
})

test('presented-call denial fences old A operations without retiring B or a newer A proof', async () => {
  const other = asIncomingCall({ ...call, id: '70000000-0000-4000-8000-000000000022' })!
  for (const status of [403, 404]) {
    const receipts = createCallPresentationReceipts()
    const oldA = receipts.capture(id)
    const validB = receipts.capture(other.callId)
    let release!: () => void
    let started!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const requested = new Promise<void>((resolve) => { started = resolve })
    const f = fixture((path) => {
      if (path === '/api/calls/incoming') return [other]
      if (path.endsWith('/call')) {
        started()
        return held.then(() => { throw new ApiClientError('Exact A refused',
          status === 403 ? 'CHANNEL_FORBIDDEN' : 'NOT_FOUND', status) })
      }
      return oldRoute(path)
    }, () => [], { current: () => announcement, version: receipts.version })
    const pending = f.read(f.signal)
    await requested
    const newerA = receipts.capture(id)
    release()
    const result = await pending
    assert.deepEqual(result.calls, [other])
    assert.equal(result.presentation?.call, null)
    receipts.retire(id, result.receiptVersion)
    assert.equal(oldA.isCurrent(), false, 'a late Accept/intent result with the old receipt cannot reopen A')
    assert.equal(validB.isCurrent(), true)
    assert.equal(newerA.isCurrent(), true, 'a read cannot retire operations which began after its receipt')
    receipts.retire()
    assert.equal(validB.isCurrent(), false, 'account/team retirement still invalidates every active operation')
    assert.equal(newerA.isCurrent(), false)
  }
})

test('exact presentation verification reuses a complete current ring and preserves scope-level refusals', async () => {
  const receipts = createCallPresentationReceipts()
  const presentation = { current: () => announcement, version: receipts.version }
  const f = fixture(() => [asIncomingCall(call)], () => [], presentation)
  assert.deepEqual((await f.read(f.signal)).presentation?.call, asIncomingCall(call))
  assert.deepEqual(f.paths, ['/api/calls/incoming'], 'a current ring needs no duplicate resource requests')
  for (const failure of [new ApiClientError('Unauthorized', 'UNAUTHORIZED', 401),
    new ApiClientError('Selected team retired', 'UOA_SELECTED_TEAM_REQUIRED', 403)]) {
    const denied = fixture((path) => path === '/api/calls/incoming' ? [] : Promise.reject(failure),
      () => [], presentation)
    await assert.rejects(denied.read(denied.signal), (error) => error === failure)
    assert.equal(denied.paths.length, 2, 'scope refusal cannot fall through to another call resource')
  }
})

test('a held exact presentation read cannot escape its retired connection signal', async () => {
  let release!: () => void
  let started!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  const requested = new Promise<void>((resolve) => { started = resolve })
  const f = fixture((path) => {
    if (path === '/api/calls/incoming') return []
    if (path.endsWith('/call')) { started(); return held.then(() => call) }
    return oldRoute(path)
  }, () => [], { current: () => announcement, version: () => 0 })
  const controller = new AbortController()
  const reading = f.read(controller.signal)
  await requested
  controller.abort()
  release()
  await assert.rejects(reading, (error) => error instanceof DOMException && error.name === 'AbortError')
})
