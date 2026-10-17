import crypto from 'node:crypto'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import type { ApnsCredentials, PushPayload, PushResult, PushTarget } from '@nessie/push'
import type { BudgetAlertDispatchJobPayload } from '@nessie/schemas'
import { type BudgetAlertDispatchPrisma } from '../src/control/budget-alert-dispatch.js'
import type { PushSenders } from '../src/control/push-delivery-core.js'

const AUTH_SECRET = 'test-auth-secret'
export const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
  legacyKey: AUTH_SECRET,
} as const

export const encrypt = (plaintext: string) => encryptWithKeyRing(
  ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, plaintext,
)

type OrgMember = { userId: string; role: 'owner' | 'admin' | 'member'; deactivatedAt: Date | null }
type ScopeMember = { userId: string; role: 'owner' | 'admin' | 'member' }

export type Marker = {
  id: string
  organizationId: string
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
  userId: string
}

export type FakeState = {
  // The `budget_alerts` markers the enqueue claimed, and the bell rows written.
  markers?: Marker[]
  alerts?: WrittenAlert[]
  // No APNs/FCM credentials and no Web Push: nothing can be pushed.
  noPushCredentials?: boolean
  externalOrgId?: string | null
  externalTeamId?: string | null
  teamUsers?: string[]
  projectTeamId?: string | null
  principals?: Array<{ userId: string; uoaSub: string }>
  localMembershipReads?: number
  orgMembers: OrgMember[]
  teamMembers: ScopeMember[]
  projectMembers: ScopeMember[]
  users: Array<{ id: string; preferences: unknown; uoaSub?: string | null }>
  tokens: Array<{ id: string; userId: string; token: string; platform: 'ios' | 'android' }>
}

export const makeFakePrisma = (state: FakeState): BudgetAlertDispatchPrisma =>
  ({
    // The exactly-once claim (`push_send_claims`). A fresh fake always wins it;
    // the losing side is proved against the real unique index in
    // `test/db/push-dispatch-idempotency.test.ts`.
    $executeRaw: async () => 1,
    budgetAlert: {
      findUnique: async ({
        where,
      }: {
        where: { scopeType_scopeId_periodStart_kind: Omit<Marker, 'id' | 'organizationId'> }
      }) => {
        const key = where.scopeType_scopeId_periodStart_kind
        return (state.markers ?? []).find((marker) =>
          marker.scopeType === key.scopeType
          && marker.scopeId === key.scopeId
          && marker.kind === key.kind
          && marker.periodStart.getTime() === key.periodStart.getTime()) ?? null
      },
    },
    organization: {
      findUnique: async () => ({ externalOrgId: state.externalOrgId ?? null }),
    },
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => where.id === 'team-1'
        ? { id: 'team-1', externalOrgId: state.externalOrgId ?? null,
          externalTeamId: state.externalTeamId ?? null,
          project: { organization: { externalOrgId: state.externalOrgId ?? null } } }
        : null,
    },
    project: {
      findFirst: async ({ where }: { where: { id: string } }) => where.id === 'project-1'
        ? { teamId: state.projectTeamId ?? 'team-1', teams: [],
          organization: { externalOrgId: state.externalOrgId ?? null } }
        : null,
    },
    organizationPrincipal: {
      findMany: async ({ where }: { where: { uoaSub: { in: string[] } } }) =>
        (state.principals ?? []).filter(({ uoaSub }) => where.uoaSub.in.includes(uoaSub)),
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
      findMany: async () => state.noPushCredentials ? [] : [
        {
          provider: 'apns',
          secretRef: 'secret_push_apns',
          apnsKeyId: 'KEY123',
          apnsTeamId: 'TEAM123',
          apnsTopic: 'com.example.app',
          apnsEnvironment: 'production',
        },
      ],
    },
    mcpOAuthSecret: {
      findUnique: async ({ where }: { where: { ref: string } }) =>
        where.ref === 'secret_push_apns'
          ? { ref: 'secret_push_apns', ...encrypt('-----P8-----') }
          : null,
    },
    organizationMember: {
      findMany: async ({
        where,
      }: {
        where: { deactivatedAt: null; role: { in: string[] } }
      }) => {
        state.localMembershipReads = (state.localMembershipReads ?? 0) + 1
        return state.orgMembers
          .filter((m) => m.deactivatedAt === null && where.role.in.includes(m.role))
          .map((m) => ({ userId: m.userId }))
      },
    },
    teamMember: {
      findMany: async ({ where }: { where: { teamId?: string; userId?: { in: string[] } } }) =>
        (state.teamUsers ?? [])
          .filter((userId) => !where.userId || where.userId.in.includes(userId))
          .map((userId) => ({ userId })),
    },
    projectMember: {
      findMany: async ({ where }: { where: { role: { in: string[] } } }) =>
        state.projectMembers
          .filter((m) => where.role.in.includes(m.role))
          .map((m) => ({ userId: m.userId })),
    },
    user: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        state.users.filter((u) => where.id.in.includes(u.id)),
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

export const recordingSenders = (): {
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

export const teamPayload = (): BudgetAlertDispatchJobPayload => ({
  organizationId: 'org-1',
  scopeType: 'team',
  scopeId: 'team-1',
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

export const tok = (userId: string): FakeState['tokens'][number] => ({
  id: `tok-${userId}`,
  userId,
  token: `device-${userId}`,
  platform: 'ios',
})
