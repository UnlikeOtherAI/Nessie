import { makeFakePrisma as makePushFixture } from './push-dispatch-test-support.js'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import type { PushPayload, PushResult, PushTarget } from '@nessie/push'
import {
  handlePushDispatch,
  type PushDispatchPrisma,
  type PushSenders,
} from '../src/control/push-dispatch.js'
import type { ApnsCredentials, FcmCredentials } from '@nessie/push'

const AUTH_SECRET = 'test-auth-secret'
const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
  legacyKey: AUTH_SECRET,
} as const
const OK: PushResult = { ok: true, status: 200, deadToken: false, messageId: 'provider-id' }

type CredRow = {
  provider: 'apns' | 'fcm'
  secretRef: string
  apnsKeyId: string | null
  apnsTeamId: string | null
  apnsTopic: string | null
  apnsEnvironment: 'sandbox' | 'production' | null
}

type TokenRow = {
  id: string
  userId: string
  token: string
  platform: 'ios' | 'android'
}

type SecretRow = { ref: string; ciphertext: string; iv: string; authTag: string }
type DeliveryRow = {
  organizationId: string
  userId: string
  messageId: string | null
  provider: 'apns' | 'fcm'
  status: 'sent' | 'failed' | 'dead'
  errorCode: string | null
  attempts: number
}

type FakeState = {
  creds: CredRow[]
  tokens: TokenRow[]
  deleted: string[]
  deliveries: DeliveryRow[]
  secrets: SecretRow[]
}

const encrypt = (plaintext: string): Omit<SecretRow, 'ref'> =>
  encryptWithKeyRing(ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, plaintext)

const apnsCred = (): CredRow => ({
  provider: 'apns',
  secretRef: 'secret_push_apns',
  apnsKeyId: 'KEY123',
  apnsTeamId: 'TEAM123',
  apnsTopic: 'com.example.app',
  apnsEnvironment: 'production',
})

const fcmCred = (): CredRow => ({
  provider: 'fcm',
  secretRef: 'secret_push_fcm',
  apnsKeyId: null,
  apnsTeamId: null,
  apnsTopic: null,
  apnsEnvironment: null,
})

const baseState = (tokens: TokenRow[], creds: CredRow[] = [apnsCred(), fcmCred()]): FakeState => ({
  creds,
  tokens,
  deleted: [],
  deliveries: [],
  secrets: [
    { ref: 'secret_push_apns', ...encrypt('-----P8-----') },
    { ref: 'secret_push_fcm', ...encrypt('{"type":"service_account"}') },
  ],
})

const makeFakePrisma = (state: FakeState): PushDispatchPrisma => makePushFixture({ ...state,
  channel: { label: 'General' }, members: state.tokens.map(token => ({ userId: token.userId, muted: false })),
  users: state.tokens.map(token => ({ id: token.userId, preferences: null })),
})

const sequenceSenders = (sequences: Record<string, PushResult[]>): {
  calls: Map<string, number>
  senders: PushSenders
} => {
  const calls = new Map<string, number>()
  const next = async (target: PushTarget): Promise<PushResult> => {
    calls.set(target.token, (calls.get(target.token) ?? 0) + 1)
    return sequences[target.token]?.shift() ?? OK
  }
  return {
    calls,
    senders: {
      sendApns: async (_c: ApnsCredentials, target: PushTarget, _p: PushPayload) =>
        next(target),
      sendFcm: async (_c: FcmCredentials, target: PushTarget, _p: PushPayload) =>
        next(target),
    },
  }
}

const payload = () => ({
  messageId: crypto.randomUUID(),
  authorUserId: crypto.randomUUID(),
  channelId: 'channel-1',
  threadId: 'thread-1',
  organizationId: 'org-1',
  contentSnippet: 'hello world',
  mentionUserIds: [],
})

const dispatch = (
  state: FakeState,
  senders: PushSenders,
) =>
  handlePushDispatch(
    {
      prisma: makeFakePrisma(state),
      encryptionKeyRing: ENCRYPTION_KEY_RING,
      retryDelayMs: () => 0,
      senders,
    },
    payload(),
  )

test('retries a transient FCM failure and records the successful final outcome', async () => {
  const state = baseState([
    { id: 'android-1', userId: crypto.randomUUID(), token: 'fcm-1', platform: 'android' },
  ])
  const { calls, senders } = sequenceSenders({
    'fcm-1': [
      { ok: false, status: 503, deadToken: false, error: 'UNAVAILABLE' },
      OK,
    ],
  })

  const summary = await dispatch(state, senders)

  assert.equal(calls.get('fcm-1'), 2)
  assert.deepEqual(summary, { sent: 1, failed: 0, pruned: 0 })
  assert.deepEqual(state.deliveries.map((delivery) => ({
    provider: delivery.provider,
    status: delivery.status,
    attempts: delivery.attempts,
    errorCode: delivery.errorCode,
  })), [{ provider: 'fcm', status: 'sent', attempts: 2, errorCode: null }])
})

test('records failed after exhausting transient retry attempts', async () => {
  const state = baseState([
    { id: 'android-1', userId: crypto.randomUUID(), token: 'fcm-1', platform: 'android' },
  ])
  const { calls, senders } = sequenceSenders({
    'fcm-1': [
      { ok: false, status: 0, deadToken: false, error: 'network down' },
      { ok: false, status: 0, deadToken: false, error: 'network down' },
      { ok: false, status: 0, deadToken: false, error: 'network down' },
    ],
  })

  const summary = await dispatch(state, senders)

  assert.equal(calls.get('fcm-1'), 3)
  assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 0 })
  assert.equal(state.deliveries[0]?.status, 'failed')
  assert.equal(state.deliveries[0]?.attempts, 3)
  assert.equal(state.deliveries[0]?.errorCode, 'network down')
})

test('does not retry dead tokens and records the dead delivery before pruning', async () => {
  const state = baseState([
    { id: 'ios-dead', userId: crypto.randomUUID(), token: 'apns-dead', platform: 'ios' },
  ])
  const { calls, senders } = sequenceSenders({
    'apns-dead': [
      { ok: false, status: 410, deadToken: true, error: 'Unregistered' },
    ],
  })

  const summary = await dispatch(state, senders)

  assert.equal(calls.get('apns-dead'), 1)
  assert.deepEqual(summary, { sent: 0, failed: 1, pruned: 1 })
  assert.deepEqual(state.deleted, ['ios-dead'])
  assert.deepEqual(state.deliveries.map((delivery) => ({
    provider: delivery.provider,
    status: delivery.status,
    attempts: delivery.attempts,
    errorCode: delivery.errorCode,
  })), [{ provider: 'apns', status: 'dead', attempts: 1, errorCode: 'Unregistered' }])
})

test('records one delivery row for each final token outcome', async () => {
  const state = baseState([
    { id: 'ios-ok', userId: crypto.randomUUID(), token: 'apns-ok', platform: 'ios' },
    { id: 'fcm-fail', userId: crypto.randomUUID(), token: 'fcm-fail', platform: 'android' },
    { id: 'ios-dead', userId: crypto.randomUUID(), token: 'apns-dead', platform: 'ios' },
  ])
  const { senders } = sequenceSenders({
    'apns-ok': [OK],
    'fcm-fail': [
      { ok: false, status: 400, deadToken: false, error: 'INVALID_ARGUMENT' },
    ],
    'apns-dead': [
      { ok: false, status: 410, deadToken: true, error: 'Unregistered' },
    ],
  })

  const summary = await dispatch(state, senders)

  assert.deepEqual(summary, { sent: 1, failed: 2, pruned: 1 })
  assert.deepEqual(
    state.deliveries.map((delivery) => delivery.status).sort(),
    ['dead', 'failed', 'sent'],
  )
  assert.equal(state.deliveries.length, 3)
  assert.equal(new Set(state.deliveries.map((delivery) => delivery.organizationId)).size, 1)
})

test('APNs timeout is not retried immediately and the next notification can complete', async () => {
  const state = baseState([{ id: 'ios-1', userId: crypto.randomUUID(), token: 'apns-1', platform: 'ios' }])
  const { calls, senders } = sequenceSenders({ 'apns-1': [
    { ok: false, status: 0, deadToken: false, error: 'APNs request timed out' }, OK,
  ] })
  assert.deepEqual(await dispatch(state, senders), { sent: 0, failed: 1, pruned: 0 })
  assert.equal(calls.get('apns-1'), 1)
  assert.deepEqual(await dispatch(state, senders), { sent: 1, failed: 0, pruned: 0 })
})

for (const platform of ['ios', 'android'] as const) test(
  `${platform} dispatch stops after cancellation during parallel recipient preparation`, async () => {
  const state = baseState([
    { id: 'device-1', userId: crypto.randomUUID(), token: 'token-1', platform },
    { id: 'device-2', userId: crypto.randomUUID(), token: 'token-2', platform },
  ])
  const controller = new AbortController()
  let attempts = 0
  const send = async (
    _creds: ApnsCredentials | FcmCredentials, _target: PushTarget, _payload: PushPayload, signal?: AbortSignal,
  ): Promise<PushResult> => {
    attempts += 1
    assert.equal(signal, controller.signal)
    controller.abort(new Error('worker drain'))
    return { ok: false, status: 0, deadToken: false, error: 'aborted' }
  }
  await assert.rejects(handlePushDispatch({ prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING,
    signal: controller.signal, senders: { sendFcm: send, sendApns: send },
  }, payload()), /worker drain/)
  assert.equal(attempts, 1)
  assert.deepEqual(state.deleted, [], 'cancellation is not evidence of an invalid token')
})
