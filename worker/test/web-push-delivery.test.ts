import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type {
  PushPayload,
  PushResult,
  WebPushCredentials,
  WebPushTarget,
} from '@nessie/push'
import type { SafeFetchOptions } from '@nessie/runtime'
import { installOriginalAuthorityEnvironment } from '../src/run/original-authority.test-support.js'
import { isActiveWorkerTeamMember } from '../src/authority/team-directory.js'
import {
  deliverWebPush,
  type WebPushDeliveryPrisma,
  type WebPushSender,
} from '../src/control/web-push-delivery.js'
import type { PushDispatchDeps } from '../src/control/push-dispatch.js'
import {
  type FakeState as PushDispatchFixtureState,
  ENCRYPTION_KEY_RING,
  installPushRecipientRelay,
  member,
  payload as pushJob,
  registerPushDispatchFixtureState,
  withOriginalPushDispatchAuthority,
  PUSH_TEST_ORGANIZATION_ID,
  PUSH_TEST_TEAM_ID,
  PUSH_TEST_USER_2_ID,
} from './push-dispatch-test-support.js'

const CREDS: WebPushCredentials = {
  publicKey: 'pub',
  privateKey: 'priv',
  subject: 'mailto:ops@example.com',
}

const RECIPIENT_ID = PUSH_TEST_USER_2_ID
installOriginalAuthorityEnvironment()
installPushRecipientRelay()

type SubRow = {
  id: string
  organizationId: string
  userId: string
  endpoint: string
  p256dh: string
  auth: string
}

type DeliveryRow = {
  organizationId: string
  userId: string
  messageId: string | null
  provider: string
  status: 'sent' | 'failed' | 'dead'
  errorCode: string | null
  attempts: number
}

type FakeState = {
  subs: SubRow[]
  deleted: string[]
  deliveries: DeliveryRow[]
}

const makeFakePrisma = (state: FakeState): WebPushDeliveryPrisma =>
  ({
    // The exactly-once claim (`push_send_claims`). A fresh fake always wins it;
    // the losing side is proved against a real unique index in
    // `test/db/push-dispatch-idempotency.test.ts`.
    $executeRaw: async () => 1,
    webPushSubscription: {
      findMany: async ({ where }: { where: { organizationId: string; userId: { in: string[] } } }) =>
        state.subs.filter((s) => where.organizationId === s.organizationId && where.userId.in.includes(s.userId)),
      deleteMany: async ({ where }: { where: { id: { in: string[] }; organizationId: string } }) => {
        const deleted = state.subs
          .filter((subscription) => where.organizationId === subscription.organizationId
          && where.id.in.includes(subscription.id))
          .map((subscription) => subscription.id)
        state.deleted.push(...deleted)
        return { count: deleted.length }
      },
    },
    pushDelivery: {
      create: async ({ data }: { data: DeliveryRow }) => {
        state.deliveries.push(data)
        return { id: crypto.randomUUID(), createdAt: new Date(), ...data }
      },
    },
  }) as unknown as WebPushDeliveryPrisma

const recordingSender = (): {
  sender: WebPushSender
  calls: { target: WebPushTarget; payload: PushPayload }[]
  results: Map<string, PushResult>
} => {
  const calls: { target: WebPushTarget; payload: PushPayload }[] = []
  const results = new Map<string, PushResult>()
  const ok: PushResult = { ok: true, status: 201, deadToken: false }
  const sender: WebPushSender = async (_c, target, payload) => {
    calls.push({ target, payload })
    return results.get(target.endpoint) ?? ok
  }
  return { sender, calls, results }
}

const sub = (id: string, userId: string, organizationId = PUSH_TEST_ORGANIZATION_ID): SubRow => ({
  id,
  organizationId,
  userId,
  endpoint: `https://push.example.com/${id}`,
  p256dh: `p256dh-${id}`,
  auth: `auth-${id}`,
})

const basePayload: PushPayload = {
  title: 'General',
  body: 'hello world',
  data: { channelId: 'channel-1', threadId: 'thread-1', messageId: 'msg-1' },
  collapseId: 'channel-1',
}

const input = (state: FakeState, sender?: WebPushSender) => ({
  prisma: makeFakePrisma(state),
  creds: CREDS,
  recipientIds: [RECIPIENT_ID],
  payload: basePayload,
  organizationId: PUSH_TEST_ORGANIZATION_ID,
  messageId: 'msg-1',
  notificationKey: 'push:message:msg-1',
  deepLinkUrl: '/channels/channel-1/threads/thread-1/replies/msg-1',
  ...(sender ? { sender } : {}),
  now: () => new Date(),
})

const deliverWithOriginalAuthority = async (
  state: FakeState,
  delivery: Parameters<typeof deliverWebPush>[0],
) => {
  const directoryUsers = [...new Set(state.subs.map((subscription) => subscription.userId))]
  const fixtureState: PushDispatchFixtureState = {
    creds: [],
    members: directoryUsers.map((userId) => member(userId)),
    users: directoryUsers.map((id) => ({ id, preferences: null })),
    tokens: [],
    secrets: [],
    channel: { label: 'General', teamId: PUSH_TEST_TEAM_ID },
    deleted: [],
  }
  registerPushDispatchFixtureState(delivery.prisma as object, fixtureState)
  const deps = { prisma: delivery.prisma, encryptionKeyRing: ENCRYPTION_KEY_RING }
  const job = pushJob(delivery.recipientIds.length > 0
    ? { recipientUserIds: delivery.recipientIds }
    : {})
  return withOriginalPushDispatchAuthority(deps as PushDispatchDeps, job, () => deliverWebPush({
    ...delivery,
    admission: {
      kind: 'human', preferenceKind: 'messages',
      revalidateRecipient: async (userId) => isActiveWorkerTeamMember(PUSH_TEST_ORGANIZATION_ID, userId),
    },
  }))
}

test('delivers to a recipient subscription with a deep-link url', async () => {
  const state: FakeState = { subs: [sub('s1', RECIPIENT_ID)], deleted: [], deliveries: [] }
  const { sender, calls } = recordingSender()
  const summary = await deliverWithOriginalAuthority(state, input(state, sender))

  assert.deepEqual(summary, { sent: 1, failed: 0, pruned: 0 })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]!.target, {
    endpoint: 'https://push.example.com/s1',
    p256dh: 'p256dh-s1',
    auth: 'auth-s1',
  })
  assert.equal(calls[0]!.payload.data?.url, '/channels/channel-1/threads/thread-1/replies/msg-1')
  assert.equal(calls[0]!.payload.data?.channelId, 'channel-1')
  assert.equal(calls[0]!.payload.title, 'General')
  assert.deepEqual(state.deliveries, [{
    organizationId: PUSH_TEST_ORGANIZATION_ID,
    userId: RECIPIENT_ID,
    messageId: 'msg-1',
    provider: 'webpush',
    status: 'sent',
    errorCode: null,
    attempts: 1,
  }])
})

test('prunes a subscription the push service reports gone (410)', async () => {
  const state: FakeState = { subs: [sub('s1', RECIPIENT_ID)], deleted: [], deliveries: [] }
  const { sender, results } = recordingSender()
  results.set('https://push.example.com/s1', {
    ok: false,
    status: 410,
    deadToken: true,
    error: 'Gone',
  })
  const summary = await deliverWithOriginalAuthority(state, input(state, sender))

  assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 1 })
  assert.deepEqual(state.deleted, ['s1'])
  assert.equal(state.deliveries[0]!.status, 'dead')
  assert.equal(state.deliveries[0]!.errorCode, 'Gone')
})

test('never sends or prunes a matching endpoint enrolled in another organization', async () => {
  const state: FakeState = {
    subs: [sub('org-1-subscription', RECIPIENT_ID), sub('org-2-subscription', RECIPIENT_ID, '00000000-0000-4000-8000-000000000099')],
    deleted: [],
    deliveries: [],
  }
  const { sender, results, calls } = recordingSender()
  results.set('https://push.example.com/org-1-subscription', {
    ok: false,
    status: 410,
    deadToken: true,
    error: 'Gone',
  })

  const summary = await deliverWithOriginalAuthority(state, input(state, sender))

  assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 1 })
  assert.deepEqual(calls.map((call) => call.target.endpoint), ['https://push.example.com/org-1-subscription'])
  assert.deepEqual(state.deleted, ['org-1-subscription'])
})

test('a thrown sender is recorded as a non-dead failure, not pruned', async () => {
  const state: FakeState = { subs: [sub('s1', RECIPIENT_ID)], deleted: [], deliveries: [] }
  const sender: WebPushSender = async () => {
    throw new Error('network down')
  }
  const summary = await deliverWithOriginalAuthority(state, input(state, sender))

  assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 0 })
  assert.deepEqual(state.deleted, [])
  assert.equal(state.deliveries[0]!.status, 'failed')
  assert.equal(state.deliveries[0]!.errorCode, 'network down')
})

test('a cross-origin 307 redirect is never followed and fails the delivery', async () => {
  // The default sender dials through safeFetch with redirect following refused:
  // a push service answering a redirect must not cause the credentialed POST to
  // be replayed at another origin. Exercise the real seam end-to-end by
  // omitting `sender` and stubbing the underlying global fetch.
  const state: FakeState = {
    subs: [{
      id: 's1',
      organizationId: PUSH_TEST_ORGANIZATION_ID,
      userId: RECIPIENT_ID,
      endpoint: 'https://push.example.com/wp/sub-1',
      p256dh: `p256dh-s1`,
      auth: `auth-s1`,
    }],
    deleted: [],
    deliveries: [],
  }
  // The default sender runs the real WebPushClient, so both the VAPID keys and
  // the subscription need well-formed P-256 material (any valid pair will do).
  const vapid = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const vapidPubJwk = vapid.publicKey.export({ format: 'jwk' }) as { x: string; y: string }
  const vapidPrivJwk = vapid.privateKey.export({ format: 'jwk' }) as { d: string }
  const creds: WebPushCredentials = {
    publicKey: Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(vapidPubJwk.x, 'base64url'),
      Buffer.from(vapidPubJwk.y, 'base64url'),
    ]).toString('base64url'),
    privateKey: Buffer.from(vapidPrivJwk.d, 'base64url').toString('base64url'),
    subject: 'mailto:ops@example.com',
  }
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
  state.subs[0]!.p256dh = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]).toString('base64url')
  state.subs[0]!.auth = Buffer.from('0123456789abcdef').toString('base64url')

  const fetchCalls: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.redirect, 'manual', 'the pinned transport must not follow redirects')
    fetchCalls.push(String(input))
    return new Response(null, {
      status: 307,
      headers: { location: 'https://attacker.example.com/collect' },
    })
  }) as typeof globalThis.fetch
  const options: SafeFetchOptions = { resolveHost: async () => ['93.184.216.34'] }

  try {
    const base = input(state)
    const summary = await deliverWithOriginalAuthority(state, { ...base, creds, fetchOptions: options })

    assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 0 })
    assert.deepEqual(
      fetchCalls,
      ['https://push.example.com/wp/sub-1'],
      'only the original endpoint is dialed — the 307 target is never requested',
    )
    assert.deepEqual(state.deleted, [])
    assert.equal(state.deliveries[0]!.status, 'failed')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('no-ops when there are no recipients or no subscriptions', async () => {
  const { sender, calls } = recordingSender()
  const empty: FakeState = { subs: [], deleted: [], deliveries: [] }
  const a = await deliverWithOriginalAuthority(empty, { ...input(empty, sender), recipientIds: [] })
  const b = await deliverWithOriginalAuthority(empty, input(empty, sender))

  assert.deepEqual(a, { sent: 0, failed: 0, pruned: 0 })
  assert.deepEqual(b, { sent: 0, failed: 0, pruned: 0 })
  assert.equal(calls.length, 0)
})
