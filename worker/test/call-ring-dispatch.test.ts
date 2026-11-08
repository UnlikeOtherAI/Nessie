import assert from 'node:assert/strict'
import test from 'node:test'
import { createECDH } from 'node:crypto'
import type { WebPushSubscription } from '@prisma/client'
import { callActionSubscriptionDigest, verifyCallActionToken } from '@nessie/team-admin'
import { WebPushClient } from '@nessie/push'

import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import type { ApnsCredentials, PushPayload, PushResult, PushTarget } from '@nessie/push'

import {
  handleCallRingDispatch,
  type CallRingDispatchPrisma,
} from '../src/control/call-ring-dispatch.js'

const AUTH_SECRET = 'call-ring-test-secret'
const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
  legacyKey: AUTH_SECRET,
} as const
const ids = {
  call: '00000000-0000-4000-8000-000000000001',
  channel: '00000000-0000-4000-8000-000000000002',
  organization: '00000000-0000-4000-8000-000000000003',
  user: '00000000-0000-4000-8000-000000000004',
  team: '00000000-0000-4000-8000-000000000005',
}

const ringPrisma = (encrypted: ReturnType<typeof encryptWithKeyRing>,
  subscription?: WebPushSubscription): CallRingDispatchPrisma => ({
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    channel: { findFirst: async () => ({ projectId: 'project-1', visibility: 'private', type: 'standard',
      members: [{ id: 'channel-member' }] }) },
    project: { findUnique: async () => ({ teamId: ids.team, teams: [] }) },
    teamMember: { findFirst: async () => ({ id: 'team-member' }) },
    // The exactly-once claim (`push_send_claims`); a fresh fake always wins it.
    $executeRaw: async () => 1,
    call: {
      findUnique: async () => ({
        channel: { id: ids.channel, label: 'General', organizationId: ids.organization },
        id: ids.call, channelId: ids.channel, startedById: ids.user, startedAt: new Date('2026-09-01T09:00:00.000Z'),
        invites: [{ id: ids.call, state: 'ringing' }],
        meetingUri: 'https://meet.example.test/abc-defg-hij',
        revision: 7,
        ringExpiresAt: new Date('2026-09-01T10:00:00.000Z'),
        startedBy: { id: 'caller' },
        status: 'ringing',
      }),
    },
    channelMember: { findFirst: async () => ({ id: 'channel-member' }) },
    deviceToken: {
      deleteMany: async () => ({ count: 0 }),
      findMany: async () => subscription ? [] : [{ id: 'device', platform: 'ios', token: 'native-token', userId: ids.user,
        organizationId: ids.organization, uoaIdentity: null, inactiveAt: null }],
      findUnique: async () => ({ id: 'device', platform: 'ios', token: 'native-token', userId: ids.user,
        organizationId: ids.organization, uoaIdentity: null, inactiveAt: null }),
    },
    mcpOAuthSecret: {
      findUnique: async () => ({ ref: 'push-secret', ...encrypted }),
    },
    organizationMember: { findFirst: async () => ({ id: 'organization-member', role: 'member' }) },
    pushCredential: {
      findMany: async () => subscription ? [] : [{
        apnsEnvironment: 'production',
        apnsKeyId: 'KEY',
        apnsTeamId: 'TEAM',
        apnsTopic: 'works.nessie.app',
        provider: 'apns',
        secretRef: 'push-secret',
      }],
    },
    pushDelivery: { create: async () => ({ id: 'delivery' }) },
    user: {
      findMany: async () => [{ id: ids.user, preferences: {}, uoaSub: null }],
      findUnique: async () => ({ preferences: {}, uoaSub: null }),
      findFirst: async () => ({ displayName: 'Caller' }),
    },
    // A ring must skip every surface-presence check. Throwing covers the
    // pre-fanout and per-native-token bypasses; this test has no web delivery.
    userPushSurfacePresence: { findMany: async () => { throw new Error('ring checked foreground surface') } },
    webPushSubscription: { findMany: async () => subscription ? [subscription] : [],
      findUnique: async () => subscription, deleteMany: async () => ({ count: 0 }) },
  } as unknown as CallRingDispatchPrisma)

test('a ring bypasses foreground surface suppression and native payloads never carry the meeting URL', async () => {
  const encrypted = encryptWithKeyRing(ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, '-----P8-----')
  const nativePayloads: PushPayload[] = []
  const prisma = ringPrisma(encrypted)

  const summary = await handleCallRingDispatch({
    authSecret: AUTH_SECRET, encryptionKeyRing: ENCRYPTION_KEY_RING,
    now: () => new Date('2026-09-01T09:00:00.000Z'),
    prisma,
    retryDelayMs: () => 0,
    senders: {
      sendApns: async (_credentials: ApnsCredentials, _target: PushTarget,
        payload: PushPayload): Promise<PushResult> => {
        nativePayloads.push(payload)
        return { deadToken: false, ok: true, status: 200 }
      },
      sendFcm: async () => ({ deadToken: false, ok: true, status: 200 }),
    },
  }, { callId: ids.call, userId: ids.user })

  assert.deepEqual(summary, { failed: 0, pruned: 0, sent: 1 })
  assert.equal(nativePayloads.length, 1)
  const payload = nativePayloads[0]!
  assert.equal(payload.data?.callId, ids.call)
  assert.equal(payload.data?.path, `/channels/${ids.channel}?incomingCall=${ids.call}`)
  assert.equal(payload.data?.revision, '7')
  assert.equal(payload.data?.version, '1')
  assert.ok(!Object.values(payload.data ?? {}).some((value) => value.includes('https://')))
  assert.equal(payload.data?.meetingUri, undefined)
})

test('a queued ring does not reach an invitee who has already responded', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    channel: { findFirst: async () => ({ projectId: 'project-1', visibility: 'private', type: 'standard',
      members: [{ id: 'channel-member' }] }) },
    project: { findUnique: async () => ({ teamId: 'team-1', teams: [] }) },
    teamMember: { findFirst: async () => ({ id: 'team-member' }) },
    // The exactly-once claim (`push_send_claims`); a fresh fake always wins it.
    $executeRaw: async () => 1,
    call: {
      findUnique: async () => ({
        channel: { id: ids.channel, label: 'General', organizationId: ids.organization },
        id: ids.call, channelId: ids.channel, startedById: ids.user, startedAt: new Date('2026-09-01T09:00:00.000Z'),
        invites: [{ state: 'declined' }],
        meetingUri: 'https://meet.example.test/abc-defg-hij',
        revision: 7,
        ringExpiresAt: new Date('2026-09-01T10:00:00.000Z'),
        startedBy: { id: 'caller' },
        status: 'ringing',
      }),
    },
    channelMember: { findFirst: async () => ({ id: 'channel-member' }) },
    organizationMember: { findFirst: async () => ({ id: 'organization-member', role: 'member' }) },
    user: { findUnique: async () => ({ preferences: {} }) },
  } as unknown as CallRingDispatchPrisma

  const summary = await handleCallRingDispatch({
    authSecret: AUTH_SECRET, encryptionKeyRing: ENCRYPTION_KEY_RING,
    now: () => new Date('2026-09-01T09:00:00.000Z'),
    prisma,
  }, { callId: ids.call, userId: ids.user })

  assert.deepEqual(summary, { failed: 0, pruned: 0, sent: 0 })
})


test('browser actions are issued after admission for the exact original registration and contain no meeting URI', async t => {
  const at = new Date('2026-09-01T09:00:00.000Z')
  const subscription: WebPushSubscription = { id: '00000000-0000-4000-8000-000000000006',
    organizationId: ids.organization, userId: ids.user, endpoint: 'https://push.example/registration',
    p256dh: 'fixture-key', auth: 'fixture-secret', uoaIdentity: null, inactiveAt: null,
    userAgent: null, createdAt: at, lastSeenAt: at }
  const encrypted = encryptWithKeyRing(ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, 'fixture')
  const prisma = ringPrisma(encrypted, subscription)
  const vapid = createECDH('prime256v1')
  // Keep the leading zero: ECDH.getPrivateKey() strips it, but VAPID requires all 32 bytes.
  const privateKey = Buffer.alloc(32, 1)
  privateKey[0] = 0
  vapid.setPrivateKey(privateKey)
  const publicKey = vapid.getPublicKey().toString('base64url')
  const sent: PushPayload[] = []
  t.mock.method(WebPushClient.prototype, 'send', async (_target, payload) => {
    sent.push(payload)
    return { ok: true, status: 201, deadToken: false }
  })
  const result = await handleCallRingDispatch({ prisma, authSecret: AUTH_SECRET,
    encryptionKeyRing: ENCRYPTION_KEY_RING, now: () => at,
    webPush: { publicKey, privateKey: privateKey.toString('base64url'), subject: 'mailto:ops@example.test' },
  }, { callId: ids.call, userId: ids.user })
  assert.deepEqual(result, { failed: 0, pruned: 0, sent: 1 })
  const payload = sent[0]!
  assert.equal(payload.data?.meetingUri, undefined)
  assert.ok(!JSON.stringify(payload.data).includes('https://meet.'))
  assert.ok(payload.body.includes('Caller'), 'names come from the admitted recipient projection')
  const claims = verifyCallActionToken(payload.data!.acceptToken!, AUTH_SECRET, at)
  assert.equal(claims?.endpointId, subscription.id)
  assert.equal(claims?.sourceDigest, callActionSubscriptionDigest(subscription))
  assert.equal(claims?.teamId, ids.team)
  assert.equal(claims?.revision, 7)
  assert.equal(claims?.inviteId, ids.call)
  assert.equal(claims?.expiresAt, Date.parse('2026-09-01T10:00:00Z') / 1000)
})
