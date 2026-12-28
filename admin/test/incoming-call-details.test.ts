import assert from 'node:assert/strict'
import test from 'node:test'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { agentMessageDisplayText } from '../src/i18n/agent-failure-notice.js'
import { parseChannelId, parseUserId } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { QueryClient } from '@tanstack/react-query'
import { readChannelCall, refreshChannelCall } from '../src/facades/calls/active-call-cache.js'
import { callKeys } from '../src/facades/calls/keys.js'
import {
  callResponseFailure, mapAcceptResponse, presentStartCallFailure, startCallFailureCode,
} from '../src/facades/calls/call-presentation.js'
import {
  hasRingingInvite, initialIncomingCallState, liveIncomingCalls, liveInvitation,
  meetingHasEnded, reduceIncomingCallEvent,
} from '../src/facades/calls/incoming-call-reducer.js'
import { readIncomingCallDetails } from '../src/facades/calls/incoming-call-details.js'

const now = Date.parse('2026-10-18T12:00:00Z')
const signal = { callId: '11111111-1111-4111-8111-111111111111',
  channelId: parseChannelId('22222222-2222-4222-8222-222222222222'), revision: 4 }
const userId = '33333333-3333-4333-8333-333333333333'
const callerId = '44444444-4444-4444-8444-444444444444'

test('call start refusals open the appropriate account settings only for account problems', () => {
  for (const [code, connection] of [
    ['GOOGLE_ACCOUNT_AMBIGUOUS', 'google'], ['TEAMS_LINK_FAILED', 'microsoft'],
    ['MICROSOFT_ACCOUNT_AMBIGUOUS', 'microsoft'], ['ACTIVE_CALL_EXISTS', null], ['MEET_LINK_FAILED', null],
  ] as const) {
    const failure = startCallFailureCode(new ApiClientError('refused', code, 409))
    assert.equal(failure, code)
    assert.equal(presentStartCallFailure(failure).connection, connection)
  }
  const offline = startCallFailureCode(new TypeError('offline'))
  assert.ok(offline)
  assert.equal(presentStartCallFailure(offline).connection, null)
  assert.equal(presentStartCallFailure('GOOGLE_ACCOUNT_AMBIGUOUS').settingsLabel, 'page.title')
  assert.equal(presentStartCallFailure('MICROSOFT_ACCOUNT_AMBIGUOUS').settingsLabel, 'microsoftPage.manage')
  assert.equal(presentStartCallFailure('GOOGLE_NOT_CONNECTED').settingsLabel, undefined)
  assert.equal(presentStartCallFailure('MICROSOFT_NOT_CONNECTED').settingsLabel, undefined)
})

const call = { id: signal.callId, channelId: signal.channelId, channelName: 'Design', roomId: null,
  provider: 'jitsi', meetingUri: 'https://meet.example/room', status: 'ringing', startedById: callerId,
  startedByDisplayName: null, startedAt: '2026-10-18T12:00:00Z', ringExpiresAt: '2026-10-18T12:00:45Z',
  endedAt: null, revision: 4, participants: [], invites: [{ userId, displayName: null,
    state: 'ringing', respondedAt: null }] }

test('a transient poll failure keeps the last meeting, but a definitive loss of access removes it', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const queryKey = callKeys.forChannel(signal.channelId)
  const poll = (error: Error) => client.fetchQuery({
    queryKey, queryFn: () => readChannelCall(async () => { throw error }),
  })
  try {
    client.setQueryData(queryKey, call)
    for (const error of [new TypeError('offline'), new ApiClientError('busy', undefined, 503)]) {
      await assert.rejects(poll(error), error)
      assert.deepEqual(client.getQueryData(queryKey), call)
    }
    for (const status of [401, 403, 404, 410]) {
      client.setQueryData(queryKey, call)
      await poll(new ApiClientError('unavailable', undefined, status))
      assert.equal(client.getQueryData(queryKey), null)
    }
    client.setQueryData(queryKey, call)
    await client.fetchQuery({ queryKey, queryFn: () => readChannelCall(async () => null) })
    assert.equal(client.getQueryData(queryKey), null)
  } finally {
    client.clear()
  }
})

test('a completed call stops offering Join before the next read and cannot clear a newer call', () => {
  const client = new QueryClient()
  const key = callKeys.forChannel(signal.channelId)
  const current = { id: call.id, channelId: signal.channelId, revision: 4 }
  for (const status of ['cancelled', 'ended', 'declined', 'missed'] as const) {
    client.setQueryData(key, call)
    refreshChannelCall(client, { ...current, status, revision: 3 })
    assert.deepEqual(client.getQueryData(key), call)
    refreshChannelCall(client, { ...current, status, id: 'previous-call' })
    assert.deepEqual(client.getQueryData(key), call)
    refreshChannelCall(client, { ...current, status, revision: 5 })
    assert.equal(client.getQueryData(key), null)
  }
  client.clear()
})

test('a recipient read supplies a live meeting target without inventing an unavailable caller name', async () => {
  const incoming = await readIncomingCallDetails(signal, userId, async () => call, () => now)
  assert.equal(incoming?.caller.displayName, null)
  assert.equal(incoming?.meetingUri, call.meetingUri)
})

test('a notification or retry expires even without a live ring or a later stream frame', async () => {
  const incoming = await readIncomingCallDetails(signal, userId, async () => call, () => now)
  assert.ok(incoming)
  const state = initialIncomingCallState()
  assert.equal(liveInvitation(state, incoming, now + 44_999), incoming)
  assert.equal(liveInvitation(state, incoming, now + 45_000), null)
  const cancelled = reduceIncomingCallEvent(state, { currentUserId: userId, eventId: '3', now,
    event: { event: 'call.updated', data: { ...signal, revision: 5, status: 'cancelled' } } })
  assert.equal(liveInvitation(cancelled, incoming, now), null)
})

test('an answer can offer Join until the meeting itself ends, including after a late response', async () => {
  const incoming = await readIncomingCallDetails(signal, userId, async () => call, () => now)
  assert.ok(incoming)
  const answered = { event: 'call.invite.updated' as const,
    data: { callId: incoming.callId, userId: parseUserId(userId), revision: 5, state: 'accepted' as const } }
  let state = reduceIncomingCallEvent(initialIncomingCallState(), { currentUserId: userId, now,
    eventId: '1', event: answered })
  assert.equal(liveInvitation(state, incoming, now), null)
  assert.equal(meetingHasEnded(state, incoming), false)
  state = reduceIncomingCallEvent(state, { currentUserId: userId, now, eventId: '2',
    event: { event: 'call.updated', data: { ...signal, revision: 6, status: 'ended' } } })
  state = reduceIncomingCallEvent(state, { currentUserId: userId, now, eventId: '3',
    event: { ...answered, data: { ...answered.data, revision: 6 } } })
  assert.equal(meetingHasEnded(state, incoming), true)
  assert.equal(meetingHasEnded(state, { ...incoming, revision: 7 }), false)
  assert.equal(meetingHasEnded(state, { ...incoming, callId: '55555555-5555-4555-8555-555555555555' }), false)
})

test('a second verified invitation cannot silence the first and survives its dismissal', async () => {
  const first = await readIncomingCallDetails(signal, userId, async () => call, () => now)
  assert.ok(first)
  const second = { ...first, callId: '55555555-5555-4555-8555-555555555555',
    channelId: parseChannelId('66666666-6666-4666-8666-666666666666'), expiresAt: new Date(now + 50_000).toISOString() }
  let state = initialIncomingCallState()
  assert.equal(hasRingingInvite(liveIncomingCalls(state, now), first), false, 'a push alone is silent')
  for (const [index, data] of [first, second].entries()) {
    state = reduceIncomingCallEvent(state, { currentUserId: userId, now, eventId: String(index + 1),
      event: { event: 'call.incoming', data } })
  }
  state = reduceIncomingCallEvent(state, { currentUserId: userId, now, eventId: '3',
    event: { event: 'call.updated', data: { ...signal, revision: 3, status: 'cancelled' } } })
  assert.equal(hasRingingInvite(liveIncomingCalls(state, now), first), true, 'an older revision cannot stop it')
  state = reduceIncomingCallEvent(state, { currentUserId: userId, now, eventId: '4',
    event: { event: 'call.updated', data: { ...signal, revision: 5, status: 'cancelled' } } })
  assert.equal(hasRingingInvite(liveIncomingCalls(state, now), first), false)
  assert.equal(hasRingingInvite(liveIncomingCalls(state, now), second), true)
  assert.equal(hasRingingInvite(liveIncomingCalls(state, now + 51_000), second), false)
})

test('transport failures retry the action the person chose and never imply a successful answer', () => {
  assert.equal(mapAcceptResponse(undefined), 'open')
  for (const error of [new TypeError('offline'), new ApiClientError('unavailable', 'UNAVAILABLE', 503)]) {
    assert.equal(callResponseFailure(error, 'accept'), 'retry')
    assert.equal(callResponseFailure(error, 'decline'), 'retryDecline')
  }
  assert.equal(callResponseFailure(new ApiClientError('ended', 'CALL_NO_LONGER_RINGING', 409), 'decline'), 'missed')
})

test('stale, ended, foreign, answered and expired calls cannot ring from a refresh hint', async () => {
  for (const patch of [{ revision: 3 }, { status: 'ended' }, { id: callerId },
    { channelId: callerId }, { invites: [] }, { invites: [{ ...call.invites[0], state: 'accepted' }] },
    { ringExpiresAt: '2026-10-18T11:59:59Z' }]) {
    assert.equal(await readIncomingCallDetails(signal, userId, async () => ({ ...call, ...patch }), () => now), null)
  }
})

test('malformed responses and unsafe provider targets cannot enter the call dialog', async () => {
  for (const response of [null, {}, { ...call, participants: null },
    { ...call, meetingUri: 'javascript:alert(1)' }, { ...call, startedByDisplayName: { copied: true } }]) {
    assert.equal(await readIncomingCallDetails(signal, userId, async () => response, () => now), null)
  }
})

test('an unavailable recipient read remains unavailable instead of reusing a publisher payload', async () => {
  await assert.rejects(readIncomingCallDetails(signal, userId, async () => { throw new Error('unavailable') }),
    /unavailable/)
})


test('an unrelated newer frame cannot discard a delayed authorized ring, while its own terminal revision does', async () => {
  const incoming = await readIncomingCallDetails(signal, userId, async () => call, () => now)
  assert.ok(incoming)
  let state = reduceIncomingCallEvent(initialIncomingCallState(), { currentUserId: userId, eventId: '18', now,
    event: { event: 'call.updated', data: { callId: callerId, channelId: signal.channelId,
      revision: 5, status: 'ended' } } })
  const hydrate = { currentUserId: userId, eventId: '17', now,
    event: { event: 'call.incoming' as const, data: incoming } }
  state = reduceIncomingCallEvent(state, hydrate)
  assert.equal(state.calls.get(signal.callId)?.caller.displayName, null)
  assert.equal(state.lastEventId, 18n)
  state = reduceIncomingCallEvent(state, { currentUserId: userId, eventId: '19', now,
    event: { event: 'call.updated', data: { callId: signal.callId, channelId: signal.channelId,
      revision: 5, status: 'cancelled' } } })
  assert.equal(reduceIncomingCallEvent(state, hydrate).calls.has(signal.callId), false)
})


test('structural missed-call notices use existing translations without rendering a historical copied name', async () => {
  await initializeLocalization()
  const previousLanguage = i18n.resolvedLanguage ?? i18n.language
  try {
    for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
      await i18n.changeLanguage(language)
      const text = agentMessageDisplayText({ role: 'assistant', metadata: { kind: 'call_missed' },
        content: 'Missed call from Historical copied name' })
      assert.equal(text, i18n.t('incomingCall.missed', { ns: 'channels' }))
      assert.doesNotMatch(text, /Historical copied name|incomingCall\.missed/)
    }
    assert.equal(agentMessageDisplayText({ role: 'user', metadata: { kind: 'call_missed' },
      content: 'Authored text' }), 'Authored text')
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})
