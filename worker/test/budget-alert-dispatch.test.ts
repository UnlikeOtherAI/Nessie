import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import type {
  ApnsCredentials,
  PushPayload,
  PushResult,
  PushTarget,
} from '@nessie/push'
import type { BudgetAlertDispatchJobPayload } from '@nessie/schemas'
import { installPersonalSettingsRelay } from '@nessie/runtime'
import { installOriginalAuthorityEnvironment, runWithOriginalWorkerClaim } from '../src/run/original-authority.test-support.js'
import { originalBudgetAlertDispatchFixture, withOriginalBudgetAlertDispatchFixture } from './helpers/budget-alert-dispatch-fixture.js'
import {
  handleBudgetAlertDispatch,
  type BudgetAlertDispatchPrisma,
} from '../src/control/budget-alert-dispatch.js'
import type { PushSenders } from '../src/control/push-delivery-core.js'

const AUTH_SECRET = 'test-auth-secret'
const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
  legacyKey: AUTH_SECRET,
} as const

const encrypt = (plaintext: string) => encryptWithKeyRing(
  ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, plaintext,
)

type DirectoryMember = {
  userId: string
  organizationRole: 'owner' | 'admin' | 'member'
  teamRole: 'owner' | 'admin' | 'member'
}

type Marker = {
  id: string
  organizationId: string
  teamId: string
  scopeType: string
  scopeId: string
  periodStart: Date
  kind: string
}

type WrittenAlert = {
  budgetAlertId: string
  eventKey: string
  kind: string
  organizationId: string
  teamId: string
  userId: string
}

type FakeState = {
  // The `budget_alerts` markers the enqueue claimed, and the bell rows written.
  markers?: Marker[]
  alerts?: WrittenAlert[]
  // No APNs/FCM credentials and no Web Push: nothing can be pushed.
  noPushCredentials?: boolean
  directoryMembers: DirectoryMember[]
  localPreferences: Array<{ userId: string; preferences: unknown }>
  tokens: Array<{ id: string; userId: string; token: string; platform: 'ios' | 'android' }>
}

const makeFakePrisma = (state: FakeState): BudgetAlertDispatchPrisma =>
  ({
    // The exactly-once claim (`push_send_claims`). A fresh fake always wins it;
    // the losing side is proved against the real unique index in
    // `test/db/push-dispatch-idempotency.test.ts`.
    $executeRaw: async () => 1,
    budgetAlert: {
      findUnique: async ({
        where,
      }: {
        where: { organizationId_teamId_scopeType_scopeId_periodStart_kind: Omit<Marker, 'id'> }
      }) => {
        const key = where.organizationId_teamId_scopeType_scopeId_periodStart_kind
        return (state.markers ?? []).find((marker) =>
          marker.organizationId === key.organizationId
          && marker.teamId === key.teamId
          && marker.scopeType === key.scopeType
          && marker.scopeId === key.scopeId
          && marker.kind === key.kind
          && marker.periodStart.getTime() === key.periodStart.getTime()) ?? null
      },
    },
    userAlert: {
      // Mirrors `skipDuplicates` over the (user_id, event_key) unique index.
      createMany: async ({ data }: { data: WrittenAlert[] }) => {
        state.alerts ??= []
        let count = 0
        for (const row of data) {
          if (state.alerts.some((a) => a.userId === row.userId && a.eventKey === row.eventKey)) continue
          state.alerts.push(row)
          count += 1
        }
        return { count }
      },
    },
    pushCredential: {
      findMany: async () => {
        return state.noPushCredentials ? [] : [
          {
            provider: 'apns',
            secretRef: 'secret_push_apns',
            apnsKeyId: 'KEY123',
            apnsTeamId: 'TEAM123',
            apnsTopic: 'com.example.app',
            apnsEnvironment: 'production',
          },
        ]
      },
    },
    mcpOAuthSecret: {
      findUnique: async ({ where }: { where: { ref: string } }) => {
        return where.ref === 'secret_push_apns'
          ? { ref: 'secret_push_apns', ...encrypt('-----P8-----') }
          : null
      },
    },
    organizationMember: { findMany: async () => { throw new Error('Budget recipients must come from live Team authority.') } },
    user: {
      findMany: async () => { throw new Error('Budget preferences must not come from a User profile mirror.') },
    },
    deviceToken: {
      findMany: async ({
        where,
      }: {
        where: { organizationId: string; userId: { in: string[] } }
      }) =>
        state.tokens.filter((t) => where.userId.in.includes(t.userId)),
      deleteMany: async () => ({ count: 0 }),
    },
    pushDelivery: {
      create: async ({ data }: { data: unknown }) => ({ id: crypto.randomUUID(), ...(data as object) }),
    },
    userPushSurfacePresence: {
      findMany: async () => [],
    },
    webPushSubscription: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
  }) as unknown as BudgetAlertDispatchPrisma

const recordingSenders = (): {
  senders: PushSenders
  apnsCalls: PushTarget[]
  apnsPayloads: PushPayload[]
} => {
  const apnsCalls: PushTarget[] = []
  const apnsPayloads: PushPayload[] = []
  const ok: PushResult = { ok: true, status: 200, deadToken: false }
  const senders: PushSenders = {
    sendApns: async (_c: ApnsCredentials, target: PushTarget, payload: PushPayload) => {
      apnsCalls.push(target)
      apnsPayloads.push(payload)
      return ok
    },
    sendFcm: async () => ok,
  }
  return { senders, apnsCalls, apnsPayloads }
}

const ORGANIZATION_ID = '30000000-0000-4000-8000-000000000001'
const TEAM_ID = '30000000-0000-4000-8000-000000000002'
const ACTOR_ID = '30000000-0000-4000-8000-000000000003'
const OWNER_ID = '30000000-0000-4000-8000-000000000004'
const ADMIN_ID = '30000000-0000-4000-8000-000000000005'
const PLAIN_ID = '30000000-0000-4000-8000-000000000007'
const TEAM_MANAGER_ID = '30000000-0000-4000-8000-000000000008'
const UOA_OWNER_ID = '30000000-0000-4000-8000-000000000010'
const INVALID_OWNER_ID = '30000000-0000-4000-8000-000000000011'
const SECOND_OWNER_ID = '30000000-0000-4000-8000-000000000012'

installOriginalAuthorityEnvironment()
installPersonalSettingsRelay({ settings: null, keyRing: ENCRYPTION_KEY_RING })

const teamPayload = (): BudgetAlertDispatchJobPayload => ({
  organizationId: ORGANIZATION_ID,
  scopeType: 'team',
  scopeId: TEAM_ID,
  kind: 'threshold',
  period: 'monthly',
  scopeLabel: 'Team Squad',
  scopeName: 'Squad',
  percentUsed: 85,
  reason: 'Team Squad has used 85% — $85.00 of $100.00 this month.',
  spentUsd: 85,
  costLimitUsd: 100,
  spentTokens: 850,
  tokenLimit: 1000,
})

const tok = (userId: string): FakeState['tokens'][number] => ({
  id: `tok-${userId}`,
  userId,
  token: `device-${userId}`,
  platform: 'ios',
})

const member = (userId: string, organizationRole: DirectoryMember['organizationRole']): DirectoryMember => ({
  userId, organizationRole, teamRole: 'member',
})

const stateFor = (input: {
  members: DirectoryMember[]
  tokenUserIds?: string[]
  preferences?: Array<{ userId: string; preferences: unknown }>
  markers?: Marker[]
  noPushCredentials?: boolean
}): FakeState => ({
  directoryMembers: input.members,
  localPreferences: input.preferences ?? [],
  tokens: (input.tokenUserIds ?? []).map(tok),
  ...(input.markers ? { markers: input.markers } : {}),
  ...(input.noPushCredentials ? { noPushCredentials: true } : {}),
})

const withBudgetAuthority = <T>(
  state: FakeState,
  payload: BudgetAlertDispatchJobPayload,
  body: () => Promise<T>,
): Promise<T> => {
  const recipients = new Map(state.directoryMembers.map((row) => [row.userId, row]))
  const preferences = new Map(state.localPreferences.map((row) => [row.userId, row.preferences]))
  const receipts = new Map<string, { userId: string; sessionId: string; scopeGeneration: string }>()
  const context = {
    actorContext: {
      actor: { actorId: ACTOR_ID, actorType: 'user' as const },
      tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    },
    channel: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
  }
  return runWithOriginalWorkerClaim(context, () => withOriginalBudgetAlertDispatchFixture(
    originalBudgetAlertDispatchFixture({
      authorUserId: ACTOR_ID, organizationId: ORGANIZATION_ID, payload, teamId: TEAM_ID,
    }),
    body,
  ), (operation, input) => {
    if (operation === 'auth_get_local_directory_profile' && input['purpose'] === 'current_team_roster') {
      return { members: [...recipients.values()].map((row) => ({ ...row,
        displayName: row.userId, email: null })) }
    }
    if (operation === 'auth_get_local_directory_profile' && input['purpose'] === 'current_team_descriptor') {
      return { name: 'Fixture Team' }
    }
    if (operation === 'auth_begin_purpose_capability' && input['purpose'] === 'local_notification_recipient') {
      const userId = input['userId']
      if (typeof userId !== 'string' || !recipients.has(userId)) return null
      const id = crypto.randomUUID()
      const sessionId = crypto.randomUUID()
      const scopeGeneration = '1'
      receipts.set(id, { userId, sessionId, scopeGeneration })
      return { id, fence: 'a'.repeat(64), expiresAt: Date.now() + 60_000, userId, sessionId,
        scopeGeneration, organizationId: ORGANIZATION_ID, teamId: TEAM_ID,
      // Only the declared local account has a preference row. The UOA-shaped
      // and invalid-language fixtures must not leak their fake profile values.
      preferences: userId === OWNER_ID ? preferences.get(userId) ?? {} : {} }
    }
    if (operation === 'auth_begin_purpose_capability' && input['purpose'] === 'admit_local_notification_recipient') {
      const receipt = typeof input['receiptId'] === 'string' ? receipts.get(input['receiptId']) : undefined
      if (!receipt || input['receiptFence'] !== 'a'.repeat(64)) return null
      return { organizationId: ORGANIZATION_ID, teamId: TEAM_ID, principalKind: 'user',
        principalId: receipt.userId, subjectVersion: '1', authorityKind: 'human_session',
        authorityRef: receipt.sessionId, authorityFence: receipt.scopeGeneration,
        evidenceDigest: 'b'.repeat(64), externalOrganizationId: null, externalTeamId: null,
        uoaSubject: null, uoaTokenVersion: null, localOrganizationRole: 'member', localTeamRole: 'member',
        sourceMode: 'interactive', expiresAt: Date.now() + 60_000 }
    }
    return undefined
  })
}

test('notifies active organisation owners and admins for a team budget', async () => {
  const state = stateFor({ members: [member(OWNER_ID, 'owner'), member(ADMIN_ID, 'admin'),
    member(PLAIN_ID, 'member'), member(TEAM_MANAGER_ID, 'member')],
  tokenUserIds: [OWNER_ID, ADMIN_ID, TEAM_MANAGER_ID] })
  const { senders, apnsCalls } = recordingSenders()

  const payload = teamPayload()
  const summary = await withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    payload,
  ))

  assert.deepEqual(apnsCalls.map((c) => c.token).sort(), [`device-${OWNER_ID}`, `device-${ADMIN_ID}`])
  assert.equal(summary.sent, 2)
})

test('respects push preferences (pushEnabled=false is suppressed)', async () => {
  const state = stateFor({
    members: [member(OWNER_ID, 'owner'), member(TEAM_MANAGER_ID, 'member')],
    tokenUserIds: [OWNER_ID, TEAM_MANAGER_ID],
    preferences: [{ userId: OWNER_ID, preferences: { pushEnabled: false } }],
  })
  const { senders, apnsCalls } = recordingSenders()

  const payload = teamPayload()
  await withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    payload,
  ))

  assert.deepEqual(apnsCalls.map((c) => c.token), [])
})

test('org-scoped budget notifies owners and admins', async () => {
  const state = stateFor({ members: [member(OWNER_ID, 'owner'), member(ADMIN_ID, 'admin'), member(PLAIN_ID, 'member')],
    tokenUserIds: [OWNER_ID, ADMIN_ID] })
  const { senders, apnsCalls } = recordingSenders()

  const payload = { ...teamPayload(), scopeType: 'organization' as const, scopeId: ORGANIZATION_ID, scopeLabel: 'Acme' }
  await withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    payload,
  ))

  assert.deepEqual(apnsCalls.map((c) => c.token).sort(), [`device-${OWNER_ID}`, `device-${ADMIN_ID}`])
})

test('budget alerts include the Ops usage deep link in native payloads', async () => {
  const state = stateFor({ members: [member(OWNER_ID, 'owner')], tokenUserIds: [OWNER_ID] })
  const { senders, apnsPayloads } = recordingSenders()

  const payload = { ...teamPayload(), scopeType: 'organization' as const, scopeId: ORGANIZATION_ID, scopeLabel: 'Acme' }
  await withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    payload,
  ))

  assert.equal(apnsPayloads[0]?.data?.url, '/admin/usage')
})

test('budget push copy follows local-account language and never reads a UOA preference mirror', async () => {
  const state = stateFor({ members: [member(OWNER_ID, 'owner'), member(UOA_OWNER_ID, 'owner'),
    member(INVALID_OWNER_ID, 'owner')], tokenUserIds: [OWNER_ID, UOA_OWNER_ID, INVALID_OWNER_ID],
  preferences: [
    { userId: OWNER_ID, preferences: { language: 'cs' } },
    { userId: UOA_OWNER_ID, preferences: { language: 'es' } },
    { userId: INVALID_OWNER_ID, preferences: { language: 'pt-BR' } },
  ] })
  const { senders, apnsPayloads } = recordingSenders()

  const payload = teamPayload()
  await withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    payload,
  ))

  assert.match(apnsPayloads[0]?.title ?? '', /Upozornění na rozpočet/u)
  assert.match(apnsPayloads[0]?.body ?? '', /tento měsíc/u)
  assert.match(apnsPayloads[1]?.title ?? '', /^Budget alert — Team Squad/u)
  assert.match(apnsPayloads[1]?.body ?? '', /this month/u)
  assert.equal(apnsPayloads[2]?.title, apnsPayloads[1]?.title)
  assert.equal(apnsPayloads[2]?.body, apnsPayloads[1]?.body)
})

// Budget alerts reach the bell. Rows are written before pushes, so push
// preference and endpoint state never control the durable in-app alert.
const PERIOD_START = '2026-09-01T00:00:00.000Z'
const marker = (over: Partial<Marker> = {}): Marker => ({
  id: 'marker-1', organizationId: ORGANIZATION_ID, teamId: TEAM_ID, scopeType: 'team', scopeId: TEAM_ID,
  periodStart: new Date(PERIOD_START), kind: 'threshold', ...over,
})
const ownersState = (over: Partial<FakeState> = {}): FakeState => ({
  markers: [marker()],
  directoryMembers: [member(OWNER_ID, 'owner'), member(SECOND_OWNER_ID, 'owner'),
    member(ADMIN_ID, 'admin')],
  localPreferences: [{ userId: OWNER_ID, preferences: { pushEnabled: false } }],
  tokens: [tok(SECOND_OWNER_ID)],
  ...over,
})

const runAlert = (state: FakeState, payload: BudgetAlertDispatchJobPayload,
  senders?: PushSenders) => withBudgetAuthority(state, payload, () => handleBudgetAlertDispatch({
    prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING,
    ...(senders ? { senders } : {}), retryDelayMs: () => 0,
  }, payload))

test('every active owner and admin gets a bell row, even with pushes off and no devices', async () => {
  const state = ownersState({ noPushCredentials: true })
  const summary = await runAlert(state, { ...teamPayload(), periodStart: PERIOD_START })

  assert.equal(summary.sent, 0)
  assert.deepEqual(
    (state.alerts ?? []).map((row) => [row.userId, row.kind, row.budgetAlertId]).sort(),
    [
      [OWNER_ID, 'budget_alert', 'marker-1'], [ADMIN_ID, 'budget_alert', 'marker-1'],
      [SECOND_OWNER_ID, 'budget_alert', 'marker-1'],
    ],
  )
  assert.deepEqual(
    [...new Set((state.alerts ?? []).map((row) => row.eventKey))],
    [`budget-alert:team:${TEAM_ID}:${PERIOD_START}:threshold`],
  )
})

test('a redelivered job writes no second row, and the push goes only where allowed', async () => {
  const state = ownersState()
  const { senders, apnsCalls } = recordingSenders()
  const payload = { ...teamPayload(), periodStart: PERIOD_START }
  await runAlert(state, payload, senders)
  await runAlert(state, payload, senders)

  assert.equal(state.alerts?.length, 3)
  assert.ok(apnsCalls.length > 0)
  assert.ok(apnsCalls.every((call) => call.token === `device-${SECOND_OWNER_ID}`))
})

test('no bell row without the marker the enqueue claimed', async () => {
  const cases: Array<{ payload: BudgetAlertDispatchJobPayload; markers: Marker[] }> = [
    { payload: teamPayload(), markers: [marker()] },
    { payload: { ...teamPayload(), periodStart: PERIOD_START }, markers: [marker({ organizationId: '30000000-0000-4000-8000-000000000099' })] },
    { payload: { ...teamPayload(), periodStart: PERIOD_START, kind: 'blocked' }, markers: [marker()] },
  ]
  for (const { payload, markers } of cases) {
    const state = ownersState({ markers, noPushCredentials: true })
    await runAlert(state, payload)
    assert.deepEqual(state.alerts ?? [], [])
  }
})
