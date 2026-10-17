import assert from 'node:assert/strict'
import test from 'node:test'
import type { BudgetAlertDispatchJobPayload } from '@nessie/schemas'
import { handleBudgetAlertDispatch } from '../src/control/budget-alert-dispatch.js'
import {
  ENCRYPTION_KEY_RING,
  type Marker,
  type FakeState,
  makeFakePrisma,
  recordingSenders,
  teamPayload,
  tok,
} from './budget-alert-dispatch-fixture.js'

test('team budget alerts notify only live organization admins who belong to that team', async () => {
  const state: FakeState = {
    orgMembers: [
      { userId: 'owner-1', role: 'owner', deactivatedAt: null },
      { userId: 'admin-1', role: 'admin', deactivatedAt: null },
      { userId: 'owner-gone', role: 'owner', deactivatedAt: new Date() },
      { userId: 'plain', role: 'member', deactivatedAt: null },
    ],
    teamMembers: [
      { userId: 'owner-1', role: 'admin' }, // also an org owner — must dedupe
      { userId: 'team-mgr', role: 'admin' },
      { userId: 'team-plain', role: 'member' },
    ],
    teamUsers: ['owner-1', 'team-mgr', 'team-plain'],
    projectMembers: [],
    users: [
      { id: 'owner-1', preferences: null },
      { id: 'admin-1', preferences: null },
      { id: 'team-mgr', preferences: null },
    ],
    tokens: [tok('owner-1'), tok('admin-1'), tok('team-mgr')],
  }
  const { senders, apnsCalls } = recordingSenders()

  const summary = await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    teamPayload(),
  )

  const notified = apnsCalls.map((c) => c.token).sort()
  assert.deepEqual(notified, ['device-owner-1'])
  assert.equal(summary.sent, 1)
})

test('respects push preferences (pushEnabled=false is suppressed)', async () => {
  const state: FakeState = {
    orgMembers: [{ userId: 'owner-1', role: 'owner', deactivatedAt: null }],
    teamMembers: [{ userId: 'team-mgr', role: 'admin' }],
    teamUsers: ['owner-1', 'team-mgr'],
    projectMembers: [],
    users: [
      { id: 'owner-1', preferences: { pushEnabled: false } },
      { id: 'team-mgr', preferences: null },
    ],
    tokens: [tok('owner-1'), tok('team-mgr')],
  }
  const { senders, apnsCalls } = recordingSenders()

  await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    teamPayload(),
  )

  assert.deepEqual(apnsCalls.map((c) => c.token), [])
})

test('org-scoped budget notifies owners and admins', async () => {
  const state: FakeState = {
    orgMembers: [
      { userId: 'owner-1', role: 'owner', deactivatedAt: null },
      { userId: 'admin-1', role: 'admin', deactivatedAt: null },
      { userId: 'plain', role: 'member', deactivatedAt: null },
    ],
    teamMembers: [],
    projectMembers: [],
    users: [
      { id: 'owner-1', preferences: null },
      { id: 'admin-1', preferences: null },
    ],
    tokens: [tok('owner-1'), tok('admin-1')],
  }
  const { senders, apnsCalls } = recordingSenders()

  await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    { ...teamPayload(), scopeType: 'organization', scopeId: 'org-1', scopeLabel: 'Acme' },
  )

  assert.deepEqual(apnsCalls.map((c) => c.token).sort(), ['device-admin-1', 'device-owner-1'])
})

test('bound budget alerts use active UOA admins and never read local admin rows', async () => {
  const state = ownersState({
    markers: [marker({ scopeType: 'organization', scopeId: 'org-1' })],
    externalOrgId: 'uoa-org-1',
    orgMembers: [{ userId: 'stale-local-admin', role: 'owner', deactivatedAt: null }],
    principals: [{ userId: 'live-admin', uoaSub: 'uoa-live-admin' }],
    users: [{ id: 'live-admin', preferences: null }],
    noPushCredentials: true,
  })
  const prisma = makeFakePrisma(state)

  await handleBudgetAlertDispatch({
    prisma,
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    notificationRoster: {
      uoaConfigured: true,
      readOrganization: async () => ({
        items: [{ uoaSub: 'uoa-live-admin', orgRole: 'owner', status: 'ACTIVE' }],
        meta: { hasMore: false },
      }),
    },
  }, { ...teamPayload(), scopeType: 'organization', scopeId: 'org-1', periodStart: PERIOD_START })

  assert.equal(state.localMembershipReads ?? 0, 0)
  assert.deepEqual((state.alerts ?? []).map(({ userId }) => userId), ['live-admin'])
})

test('bound team and project budgets intersect live admins with the exact owning team', async () => {
  for (const scope of [
    { scopeType: 'team' as const, scopeId: 'team-1' },
    { scopeType: 'project' as const, scopeId: 'project-1' },
  ]) {
    const state = ownersState({
      externalOrgId: 'uoa-org-1',
      externalTeamId: 'uoa-team-1',
      principals: [
        { userId: 'live-admin', uoaSub: 'uoa-live-admin' },
        { userId: 'other-team-admin', uoaSub: 'uoa-other-admin' },
      ],
      users: [
        { id: 'live-admin', preferences: null },
        { id: 'other-team-admin', preferences: null },
      ],
      markers: [marker({ scopeType: scope.scopeType, scopeId: scope.scopeId })],
      noPushCredentials: true,
    })
    const teamsRead: string[] = []
    await handleBudgetAlertDispatch({
      prisma: makeFakePrisma(state),
      encryptionKeyRing: ENCRYPTION_KEY_RING,
      notificationRoster: {
        uoaConfigured: true,
        readOrganization: async () => ({
          items: [
            { uoaSub: 'uoa-live-admin', orgRole: 'admin', status: 'ACTIVE' },
            { uoaSub: 'uoa-other-admin', orgRole: 'owner', status: 'ACTIVE' },
          ],
          meta: { hasMore: false },
        }),
        readTeam: async (team) => {
          teamsRead.push(team.externalTeamId)
          return {
            items: [{ uoaSub: 'uoa-live-admin', teamRole: 'admin', status: 'ACTIVE' }],
            meta: { hasMore: false },
          }
        },
      },
    }, { ...teamPayload(), ...scope, periodStart: PERIOD_START })
    assert.deepEqual(teamsRead, ['uoa-team-1'])
    assert.deepEqual((state.alerts ?? []).map(({ userId }) => userId), ['live-admin'])
  }
})

test('bound budget alert roster outage propagates without writing a false empty-success alert', async () => {
  const state = ownersState({ externalOrgId: 'uoa-org-1', noPushCredentials: true })
  await assert.rejects(() => handleBudgetAlertDispatch({
    prisma: makeFakePrisma(state),
    encryptionKeyRing: ENCRYPTION_KEY_RING,
    notificationRoster: {
      uoaConfigured: true,
      readOrganization: async () => { throw new Error('UOA unavailable') },
    },
  }, { ...teamPayload(), scopeType: 'organization', scopeId: 'org-1', periodStart: PERIOD_START }), /UOA unavailable/)
  assert.deepEqual(state.alerts ?? [], [])
})

test('legacy bound budget payload labels are discarded before push delivery', async () => {
  const state = ownersState({
    externalOrgId: 'uoa-org-1',
    principals: [{ userId: 'live-admin', uoaSub: 'uoa-admin' }],
    users: [{ id: 'live-admin', preferences: null }],
    tokens: [tok('live-admin')],
  })
  const { senders, apnsPayloads } = recordingSenders()
  await handleBudgetAlertDispatch({
    prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING,
    notificationRoster: {
      uoaConfigured: true,
      readOrganization: async () => ({
        items: [{ uoaSub: 'uoa-admin', orgRole: 'admin', status: 'ACTIVE' }],
        meta: { hasMore: false },
      }),
    },
    senders,
    retryDelayMs: () => 0,
  }, {
    ...teamPayload(),
    scopeType: 'organization',
    scopeId: 'org-1',
    scopeLabel: 'Copied UOA organization',
    scopeName: 'Copied UOA organization',
    reason: 'Copied UOA organization exceeded budget',
  })
  assert.equal(apnsPayloads.length, 1)
  assert.doesNotMatch(apnsPayloads[0]?.title ?? '', /Copied UOA/u)
  assert.doesNotMatch(apnsPayloads[0]?.body ?? '', /Copied UOA/u)
})

test('budget alerts include the Ops usage deep link in native payloads', async () => {
  const state: FakeState = {
    orgMembers: [{ userId: 'owner-1', role: 'owner', deactivatedAt: null }],
    teamMembers: [],
    projectMembers: [],
    users: [{ id: 'owner-1', preferences: null }],
    tokens: [tok('owner-1')],
  }
  const { senders, apnsPayloads } = recordingSenders()

  await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    { ...teamPayload(), scopeType: 'organization', scopeId: 'org-1', scopeLabel: 'Acme' },
  )

  assert.equal(apnsPayloads[0]?.data?.url, '/admin/usage')
})

test('budget push copy follows local-account language and never reads a UOA preference mirror', async () => {
  const state: FakeState = {
    orgMembers: [
      { userId: 'local-owner', role: 'owner', deactivatedAt: null },
      { userId: 'uoa-owner', role: 'owner', deactivatedAt: null },
      { userId: 'invalid-owner', role: 'owner', deactivatedAt: null },
    ],
    teamMembers: [],
    teamUsers: ['local-owner', 'uoa-owner', 'invalid-owner'],
    projectMembers: [],
    users: [
      { id: 'local-owner', preferences: { language: 'cs' } },
      { id: 'uoa-owner', preferences: { language: 'es' }, uoaSub: 'uoa-subject' },
      { id: 'invalid-owner', preferences: { language: 'pt-BR' } },
    ],
    tokens: [tok('local-owner'), tok('uoa-owner'), tok('invalid-owner')],
  }
  const { senders, apnsPayloads } = recordingSenders()

  await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 },
    teamPayload(),
  )

  assert.match(apnsPayloads[0]?.title ?? '', /Upozornění na rozpočet/u)
  assert.match(apnsPayloads[0]?.body ?? '', /tento měsíc/u)
  assert.match(apnsPayloads[1]?.title ?? '', /^Budget alert — Team Squad/u)
  assert.match(apnsPayloads[1]?.body ?? '', /this month/u)
  assert.equal(apnsPayloads[2]?.title, apnsPayloads[1]?.title)
  assert.equal(apnsPayloads[2]?.body, apnsPayloads[1]?.body)
})

// Plan §10.9: budget alerts reach the bell. The row is written for every active
// owner before any push, so it does not depend on a registered device or on the
// owner's push preferences — those silence the push, never the row.
const PERIOD_START = '2026-09-01T00:00:00.000Z'
const marker = (over: Partial<Marker> = {}): Marker => ({
  id: 'marker-1',
  organizationId: 'org-1',
  scopeType: 'team',
  scopeId: 'team-1',
  periodStart: new Date(PERIOD_START),
  kind: 'threshold',
  ...over,
})
const ownersState = (over: Partial<FakeState> = {}): FakeState => ({
  markers: [marker()],
  orgMembers: [
    { userId: 'owner-1', role: 'owner', deactivatedAt: null },
    { userId: 'owner-2', role: 'owner', deactivatedAt: null },
    { userId: 'owner-gone', role: 'owner', deactivatedAt: new Date() },
    { userId: 'admin-1', role: 'admin', deactivatedAt: null },
  ],
  teamMembers: [],
  teamUsers: ['owner-1', 'owner-2', 'admin-1'],
  projectMembers: [],
  users: [
    { id: 'owner-1', preferences: { pushEnabled: false } },
    { id: 'owner-2', preferences: null },
  ],
  tokens: [tok('owner-2')],
  ...over,
})

test('every active owner and admin gets a bell row, even with pushes off and no devices', async () => {
  const state = ownersState({ noPushCredentials: true })
  const summary = await handleBudgetAlertDispatch(
    { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, retryDelayMs: () => 0 },
    { ...teamPayload(), periodStart: PERIOD_START },
  )

  assert.equal(summary.sent, 0)
  assert.deepEqual(
    (state.alerts ?? []).map((row) => [row.userId, row.kind, row.budgetAlertId]).sort(),
    [
      ['admin-1', 'budget_alert', 'marker-1'],
      ['owner-1', 'budget_alert', 'marker-1'], ['owner-2', 'budget_alert', 'marker-1'],
    ],
  )
  assert.deepEqual(
    [...new Set((state.alerts ?? []).map((row) => row.eventKey))],
    [`budget-alert:team:team-1:${PERIOD_START}:threshold`],
  )
})

test('a redelivered job writes no second row, and the push goes only where allowed', async () => {
  const state = ownersState()
  const { senders, apnsCalls } = recordingSenders()
  const deps = { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, senders, retryDelayMs: () => 0 }
  await handleBudgetAlertDispatch(deps, { ...teamPayload(), periodStart: PERIOD_START })
  await handleBudgetAlertDispatch(deps, { ...teamPayload(), periodStart: PERIOD_START })

  assert.equal(state.alerts?.length, 3)
  // owner-1 turned pushes off: a bell row, no push. owner-2 is pushed.
  assert.ok(apnsCalls.length > 0)
  assert.ok(apnsCalls.every((call) => call.token === 'device-owner-2'))
})

test('no bell row without the marker the enqueue claimed', async () => {
  // A job from a replica of the previous build names no window, so it cannot
  // name its marker; a marker in another organisation is never this job's.
  const cases: Array<{ payload: BudgetAlertDispatchJobPayload; markers: Marker[] }> = [
    { payload: teamPayload(), markers: [marker()] },
    { payload: { ...teamPayload(), periodStart: PERIOD_START }, markers: [marker({ organizationId: 'org-2' })] },
    { payload: { ...teamPayload(), periodStart: PERIOD_START, kind: 'blocked' }, markers: [marker()] },
  ]
  for (const { payload, markers } of cases) {
    const state = ownersState({ markers, noPushCredentials: true })
    await handleBudgetAlertDispatch(
      { prisma: makeFakePrisma(state), encryptionKeyRing: ENCRYPTION_KEY_RING, retryDelayMs: () => 0 },
      payload,
    )
    assert.deepEqual(state.alerts ?? [], [])
  }
})
