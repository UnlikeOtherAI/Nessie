import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { personalGuestBookingKey, personalGuestBookingToolAllowed } from '../src/personal-guest-booking.js'
import { resolvePersonalVoiceGuest } from '../src/personal-voice-guest-authority.js'

const binding = { callId: 'call', callerSubject: 'guest', callerTokenVersion: 2,
  ownerSubject: 'owner', bindingRevision: 3, responderId: 'agent', allocationId: 'allocation' }
const input = { organizationId: 'org', teamId: 'team', binding, active: true }
const call = { id: 'call', direction: 'inbound', callerAccessScope: 'personal_guest', callerSubject: 'guest',
  callerTokenVersion: 2, agentId: 'agent', allocationId: 'allocation', bindingRevision: 3,
  billingReservationId: 'reservation', billingState: 'reserved', proofState: 'registered_caller_id',
  createdAt: new Date(), endedAt: null, streamSid: 'stream', callerProofExpiresAt: new Date(Date.now() + 60_000),
  fromNumber: '+447700900123' }
const allocation = { personalOwnerSub: 'owner', voiceBinding: { agentId: 'agent', revision: 3, inboundEnabled: true } }
const fixture = (changedCall = {}, changedAllocation = {}) => ({
  phoneCall: { findFirst: async (query: { where: unknown }) => {
    assert.deepEqual(query.where, { id: 'call', organizationId: 'org', teamId: 'team' })
    return { ...call, ...changedCall }
  } },
  smsAllocation: { findFirst: async (query: { where: unknown }) => {
    assert.deepEqual(query.where, { id: 'allocation', endedAt: null,
      endpoint: { organizationId: 'org', teamId: 'team' } })
    return { ...allocation, ...changedAllocation }
  } },
}) as unknown as PrismaClient

test('voice guest authority refuses owner scope, changed subject/revision, expired or ended live calls', async () => {
  for (const changed of [{ callerAccessScope: 'personal_owner' }, { callerSubject: 'other' },
    { callerTokenVersion: 4 }, { bindingRevision: 4 }, { endedAt: new Date() },
    { callerProofExpiresAt: new Date(0) }, { billingReservationId: null }]) {
    assert.equal(await resolvePersonalVoiceGuest(fixture(changed), input, {
      admission: async () => { assert.fail('must not consult or expose owner data') },
    }), null)
  }
})

test('voice guest authority rechecks UOA and never accepts revoked guest or removed owner', async () => {
  for (const status of ['no_match', 'pending', 'ambiguous', 'owner_inactive'] as const) {
    let checked = false
    assert.equal(await resolvePersonalVoiceGuest(fixture(), input, { admission: async request => {
      checked = true
      assert.deepEqual(request, { organizationId: 'org', teamId: 'team', callId: 'call',
        number: '+447700900123', ownerSubject: 'owner' })
      return { status, authentication: 'none' }
    } }), null)
    assert.equal(checked, true)
  }
})

test('ended call review still requires fresh UOA rather than inheriting its old admission', async () => {
  let checked = false
  assert.equal(await resolvePersonalVoiceGuest(fixture({ endedAt: new Date(), billingState: 'settled',
    callerProofExpiresAt: new Date(0) }), { ...input, active: false }, { admission: async () => {
    checked = true; return { status: 'no_match', authentication: 'none' }
  } }), null)
  assert.equal(checked, true)
})

test('voice booking keys bind the provider tool call and cannot collide with SMS booking keys', () => {
  const origin = { ...binding, kind: 'voice' as const, toolCallId: 'provider-call' }
  assert.equal(personalGuestBookingKey(origin), personalGuestBookingKey(origin))
  assert.notEqual(personalGuestBookingKey(origin), personalGuestBookingKey({ ...origin, callId: 'other-call' }))
  assert.notEqual(personalGuestBookingKey(origin), personalGuestBookingKey({ ...origin, toolCallId: 'other-tool' }))
  assert.notEqual(personalGuestBookingKey(origin), personalGuestBookingKey({ kind: 'sms',
    receiptId: 'call', delegateRevision: 'revision' }))
})

test('voice and SMS share exact booking confinement and reject private event access or attendee additions', () => {
  const booking = { title: 'Appointment', start: '2026-10-22T12:00:00Z', end: '2026-10-22T12:30:00Z' }
  assert.equal(personalGuestBookingToolAllowed('calendar_event_create', booking, booking), true)
  assert.equal(personalGuestBookingToolAllowed('calendar_event_create', { ...booking, attendees: ['private'] }, booking), false)
  assert.equal(personalGuestBookingToolAllowed('calendar_event_list', {}, booking), false)
  assert.equal(personalGuestBookingToolAllowed('calendar_event_create', { ...booking, title: 'Changed' }, booking), false)
})

test('owner review can finish after hangup only while exact guest, owner, team and responder remain authorised', async () => {
  const ownerUserId = '11111111-1111-4111-8111-111111111111'
  const db = { ...fixture({ endedAt: new Date(), billingState: 'settled' }),
    user: { findUnique: async () => ({ id: ownerUserId }) },
    channel: { findFirst: async () => ({ id: 'home', projectId: 'project', agentBindings: [{ agentId: 'pa' }] }) },
    agent: { findFirst: async () => ({ id: 'agent' }) },
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    team: { findFirst: async () => ({ externalOrgId: 'org', externalTeamId: 'team' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'owner', uoaTokenVersion: 5 }) },
  } as unknown as PrismaClient
  const admission = async () => ({ status: 'admitted' as const, authentication: 'registered_caller_id' as const,
    assurance: 'registered_caller_id' as const, possession_verified_this_call: false as const,
    subject: 'guest', tokenVersion: 2, ownerActive: true as const, organisationId: 'org', teamId: 'team', callId: 'call',
    issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() })
  const ownerAccess = async () => ({ status: 'allowed', entitlements: { kind: 'uoa', teamIds: ['team'] } }) as never
  const result = await resolvePersonalVoiceGuest(db, { ...input, active: false }, { admission, ownerAccess })
  assert.equal(result?.home.ownerUserId, ownerUserId)
  assert.equal(result?.ownerIdentity.subject, 'owner')
  assert.equal(await resolvePersonalVoiceGuest(db, { ...input, active: false }, {
    admission, ownerAccess: async () => ({ status: 'denied' }) as never,
  }), null)
  assert.equal(await resolvePersonalVoiceGuest(db, { ...input, active: false }, {
    admission: async () => ({ ...await admission(), tokenVersion: 3 }), ownerAccess,
  }), null)
})

test('booking retries preserve original source and exact arguments without creating another owner run', async () => {
  const { requestPersonalGuestBooking } = await import('../src/personal-guest-booking.js')
  const ownerUserId = '11111111-1111-4111-8111-111111111111'
  const booking = { title: 'Appointment', start: new Date(Date.now() + 3_600_000).toISOString(),
    end: new Date(Date.now() + 7_200_000).toISOString() }
  const origin = { ...binding, kind: 'voice' as const, toolCallId: 'tool' }
  const saved = { ...binding, toolCallId: 'tool', allocationId: 'allocation', responderId: 'agent', agentId: 'pa', booking }
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    team: { findFirst: async () => ({ externalOrgId: 'org', externalTeamId: 'team' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'owner', uoaTokenVersion: 1 }) },
    user: { findUnique: async () => ({ id: ownerUserId }) },
    channel: { findFirst: async () => ({ id: 'home', projectId: null, agentBindings: [{ agentId: 'pa' }] }) },
    smsOperation: { findUnique: async () => ({ kind: 'personal_voice_booking', input: saved }) },
    $executeRaw: async (query: TemplateStringsArray) => {
      assert.match(query.join(''), /pg_advisory_xact_lock/); return 1
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  } as unknown as PrismaClient
  const request = { organizationId: 'org', teamId: 'team', allocationId: 'allocation', numberId: 'number',
    ownerUserId, agentId: 'pa', responderId: 'agent', grantorUserId: ownerUserId,
    channelId: 'home', projectId: null, origin, booking, authorize: async () => true }
  assert.deepEqual(await requestPersonalGuestBooking(db, request), {
    status: 'awaiting_owner', requestId: personalGuestBookingKey(origin),
  })
  await assert.rejects(requestPersonalGuestBooking(db, { ...request,
    booking: { ...booking, title: 'Changed' } }), { code: 'GUEST_BOOKING_BINDING_CHANGED' })
  await assert.rejects(requestPersonalGuestBooking(db, { ...request,
    origin: { ...origin, ownerSubject: 'other' } }), { code: 'GUEST_BOOKING_BINDING_CHANGED' })
})

test('shared booking preserves existing SMS idempotency keys', () => {
  assert.equal(personalGuestBookingKey({ kind: 'sms', receiptId: 'receipt', delegateRevision: 'revision' }),
    '73ec2826-c149-59c8-8199-21589ec614bc')
})
