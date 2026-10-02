import crypto from 'node:crypto'
import { UserPreferencesSchema, type PushDispatchJobPayload } from '@nessie/schemas'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing, installPersonalSettingsRelay,
} from '@nessie/runtime'
import type { PushPayload, PushResult, PushTarget } from '@nessie/push'
import { handlePushDispatch as handlePushDispatchUnderTest,
  type PushDispatchDeps, type PushDispatchPrisma, type PushSenders } from '../src/control/push-dispatch.js'
import {
  runWithOriginalPushDispatchClaim,
} from '../src/run/original-authority.test-support.js'
import { originalPushNotificationFixture } from '../src/run/original-mcp-execution.test-support.js'
import type {
  ApnsCredentials,
  FcmCredentials,
} from '@nessie/push'

const AUTH_SECRET = 'test-auth-secret'
const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
  legacyKey: AUTH_SECRET,
} as const

export const installPushRecipientRelay = (): void => {
  installPersonalSettingsRelay({ keyRing: ENCRYPTION_KEY_RING, settings: null })
}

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
  apnsEnvironment?: 'sandbox' | 'production'
}

type SecretRow = { ref: string; ciphertext: string; iv: string; authTag: string }
type MemberRow = { userId: string; muted: boolean }
type UserRow = { id: string; preferences: unknown; displayName?: string; uoaSub?: string }
type DeliveryRow = {
  organizationId: string
  userId: string
  messageId: string | null
  provider: 'apns' | 'fcm'
  status: 'sent' | 'failed' | 'dead'
  errorCode: string | null
  attempts: number
}
type SurfaceViewer = {
  channelId: string | null
  kind: 'channel' | 'ops_usage'
  rootMessageId: string | null
  threadId: string | null
  userId: string
}

const encrypt = (plaintext: string): Omit<SecretRow, 'ref'> =>
  encryptWithKeyRing(ENCRYPTION_KEY_RING, AT_REST_SECRET_PURPOSE.pushCredential, plaintext)

type FakeMessage = {
  userId?: string | null
  content?: string
  isAnnouncement?: boolean
  deletedAt?: Date | null
  agent: { name: string } | null
  agentId: string | null
  basisScopes: { scopeId: string; scopeType: string }[]
  user: { displayName: string } | null
}

export const PUSH_TEST_TEAM_ID = '00000000-0000-4000-8000-000000000011'
export const PUSH_TEST_CHANNEL_ID = '00000000-0000-4000-8000-000000000021'
export const PUSH_TEST_THREAD_ID = '00000000-0000-4000-8000-000000000022'
export const PUSH_TEST_THREAD_2_ID = '00000000-0000-4000-8000-000000000023'
export const PUSH_TEST_MESSAGE_ID = '00000000-0000-4000-8000-000000000024'
export const PUSH_TEST_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000010'
export const PUSH_TEST_ROOT_A_ID = '00000000-0000-4000-8000-000000000025'
export const PUSH_TEST_ROOT_B_ID = '00000000-0000-4000-8000-000000000026'
export const PUSH_TEST_ROOT_1_ID = '00000000-0000-4000-8000-000000000027'
export const PUSH_TEST_ROOT_2_ID = '00000000-0000-4000-8000-000000000028'
export const PUSH_TEST_AUTHOR_ID = '00000000-0000-4000-8000-000000000013'
export const PUSH_TEST_USER_2_ID = '00000000-0000-4000-8000-000000000014'
export const PUSH_TEST_USER_3_ID = '00000000-0000-4000-8000-000000000015'
export const PUSH_TEST_ASKING_USER_ID = '00000000-0000-4000-8000-000000000016'
export const PUSH_TEST_OTHER_USER_ID = '00000000-0000-4000-8000-000000000017'
export const PUSH_TEST_COLLEAGUE_ID = '00000000-0000-4000-8000-000000000018'
export const PUSH_TEST_DEACTIVATED_GRANTOR_ID = '00000000-0000-4000-8000-000000000019'
export const PUSH_TEST_AGENT_ID = '00000000-0000-4000-8000-000000000020'

export type FakeState = {
  creds: CredRow[]
  members: MemberRow[]
  /** Extra active members in the exact team roster, distinct from channel membership. */
  teamDirectoryUsers?: string[]
  users?: UserRow[]
  tokens: TokenRow[]
  secrets: SecretRow[]
  channel: {
    label: string
    teamId?: string
    project?: { channelRoot: boolean }
    systemChannelType?: string | null
    type?: 'dm' | 'standard'
  } | null
  message?: FakeMessage | null
  announcementDeliveries?: { recipientUserId: string | null; recipientUoaSub: string | null }[]
  disclosureGrants?: { grantedByUserId: string }[]
  activeOrganizationMemberIds?: string[]
  deleted: string[]
  deliveries?: DeliveryRow[]
  unreadAttentionCount?: number
  unreadMessageCount?: number
  surfaceViewers?: SurfaceViewer[]
  recipientRequests?: string[][]
}

const member = (userId: string, muted = false): MemberRow => ({ userId, muted })
const fakeStates = new WeakMap<object, FakeState>()

export const registerPushDispatchFixtureState = (prisma: object, state: FakeState): void => {
  fakeStates.set(prisma, state)
}

const makeFakePrisma = (state: FakeState): PushDispatchPrisma => {
  const prisma = ({
    // The exactly-once claim (`push_send_claims`). A fresh fake always wins it;
    // the losing side is proved against the real unique index in
    // `test/db/push-dispatch-idempotency.test.ts`.
    $executeRaw: async () => 1,
    agent: {
      findMany: async () => [],
    },
    pushCredential: {
      findMany: async () => state.creds,
    },
    channelMember: {
      findFirst: async ({ where }: { where: { channelId: string; userId: string } }) => {
        if (where.channelId !== PUSH_TEST_CHANNEL_ID || typeof where.userId !== 'string') {
          throw new Error('Undeclared channel membership selector.')
        }
        const found = state.members.find((entry) => entry.userId === where.userId)
        return found ? { muted: found.muted } : null
      },
      findMany: async ({ where }: {
        where: { userId: string | { in?: string[]; not?: string } }
      }) => {
        if (typeof where.userId === 'string') {
          return state.members
            .filter((member) => member.userId === where.userId)
            .map((member) => ({ channelId: PUSH_TEST_CHANNEL_ID, ...member }))
        }
        return state.members.filter((member) =>
          where.userId.in
            ? where.userId.in.includes(member.userId)
            : member.userId !== where.userId.not,
        )
      },
    },
    deviceToken: {
      findMany: async ({
        where,
      }: {
        where: { organizationId: string; userId: { in: string[] } }
      }) =>
        state.tokens.filter((token) => where.userId.in.includes(token.userId)),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        state.deleted.push(...where.id.in)
        state.tokens = state.tokens.filter((t) => !where.id.in.includes(t.id))
        return { count: where.id.in.length }
      },
    },
    channel: {
      findUnique: async () => state.channel
        ? { teamId: PUSH_TEST_TEAM_ID, project: { channelRoot: true }, ...state.channel }
        : null,
    },
    announcementDelivery: {
      findMany: async () => state.announcementDeliveries ?? [],
      findFirst: async ({ where }: { where: { messageId: string; OR: Array<Record<string, unknown>> } }) => {
        if (where.messageId !== PUSH_TEST_MESSAGE_ID || !Array.isArray(where.OR)) {
          throw new Error('Undeclared frozen announcement delivery selector.')
        }
        const delivery = (state.announcementDeliveries ?? []).find((entry) => where.OR.some((selector) =>
          ('recipientUserId' in selector && selector.recipientUserId === entry.recipientUserId)
          || ('recipientUoaSub' in selector && selector.recipientUoaSub === entry.recipientUoaSub)))
        return delivery ? { id: 'declared-announcement-delivery' } : null
      },
    },
    message: {
      findUnique: async () => ({
        content: 'hello world',
        deletedAt: null,
        ...(state.message ?? {
          agent: null,
          agentId: null,
          basisScopes: [],
          userId: PUSH_TEST_AUTHOR_ID,
          user: (() => {
            const author = (state.users ?? []).find((entry) => entry.id === PUSH_TEST_AUTHOR_ID)
            return author ? { displayName: author.displayName ?? author.id } : null
          })(),
        }),
      }),
    },
    teamMember: { findMany: async () => [], count: async () => 1 },
    projectMember: { findMany: async () => [] },
    organizationMember: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        state.activeOrganizationMemberIds === undefined
        || state.activeOrganizationMemberIds.includes(where.userId)
          ? { id: 'active-membership' }
          : null,
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    productAccountLink: { findUnique: async () => null },
    disclosureGrant: { findMany: async () => state.disclosureGrants ?? [] },
    scopeDisclosureGrant: { findMany: async () => [] },
    mcpOAuthSecret: {
      findUnique: async ({ where }: { where: { ref: string } }) =>
        state.secrets.find((s) => s.ref === where.ref) ?? null,
    },
    user: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; uoaSub?: { in: string[] } } }) => {
        const users = state.users ?? state.members.map((m) => ({ id: m.userId, preferences: null }))
        return users.filter((user) => where.id?.in.includes(user.id)
          || (where.uoaSub && 'uoaSub' in user && user.uoaSub
            && where.uoaSub.in.includes(user.uoaSub)))
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const user = (state.users ?? []).find((entry) => entry.id === where.id)
        return user ? { displayName: user.displayName ?? user.id } : null
      },
    },
    pushDelivery: {
      create: async ({ data }: { data: DeliveryRow }) => {
        state.deliveries?.push(data)
        return { id: crypto.randomUUID(), createdAt: new Date(), ...data }
      },
    },
    $queryRaw: async () => [{ unread_count: state.unreadMessageCount ?? 0 }],
    userAlert: {
      count: async () => state.unreadAttentionCount ?? 0,
    },
    userPushSurfacePresence: {
      findMany: async ({ where }: {
        where: {
          channelId: string | null
          rootMessageId: string | null
          surfaceKind: string
          threadId: string | null
          userId: { in: string[] }
        }
      }) =>
        (state.surfaceViewers ?? [])
          .filter((viewer) =>
            where.userId.in.includes(viewer.userId)
            && viewer.kind === where.surfaceKind
            && viewer.channelId === where.channelId
            && viewer.rootMessageId === where.rootMessageId
            && viewer.threadId === where.threadId,
          )
          .map((viewer) => ({ userId: viewer.userId })),
    },
  }) as unknown as PushDispatchPrisma
  registerPushDispatchFixtureState(prisma as object, state)
  return prisma
}

export const withOriginalPushDispatchAuthority = async <T>(
  deps: PushDispatchDeps,
  job: PushDispatchJobPayload,
  body: () => Promise<T>,
) => {
  const state = fakeStates.get(deps.prisma as object)
  if (!state) throw new Error('Push dispatch unit needs its declared fake state.')
  const actorId = job.authorUserId ?? job.recipientUserIds?.[0] ?? state.members[0]?.userId
  if (!actorId) throw new Error('Push dispatch unit needs the source author or addressed user.')
  const teamId = state.channel?.teamId ?? PUSH_TEST_TEAM_ID
  const allowedRecipients = new Set(job.recipientUserIds ?? [
    ...state.members.map(({ userId }) => userId).filter((userId) => userId !== job.authorUserId),
    ...(state.teamDirectoryUsers ?? []).filter((userId) => userId !== job.authorUserId),
    ...job.mentionUserIds.filter((userId) => userId !== job.authorUserId),
  ])
  const receipts = new Map<string, { userId: string; sessionId: string; scopeGeneration: string }>()
  let swallowedControlRefusal: string | undefined
  const context = {
    actor: { actorId, actorType: 'user' as const },
    tenant: { organizationId: job.organizationId, teamId },
  }
  const source = originalPushNotificationFixture({ payload: job, teamId, authorUserId: actorId,
    recipientUserIds: [...allowedRecipients], unreadMessageCount: state.unreadMessageCount,
    unreadAttentionCount: state.unreadAttentionCount })
  const result = await runWithOriginalPushDispatchClaim({
    actorContext: context,
    channel: { organizationId: job.organizationId, teamId },
  },
    source, body, (operation, input) => {
      if (operation === 'auth_begin_purpose_capability' && input.purpose === 'local_notification_recipient') {
        const userId = input.userId
        if (typeof userId === 'string') state.recipientRequests?.push([userId])
        if (typeof userId !== 'string' || !allowedRecipients.has(userId)) {
          swallowedControlRefusal ??= 'unregistered test recipient'
          return null
        }
        const id = crypto.randomUUID()
        const sessionId = crypto.randomUUID()
        const scopeGeneration = '1'
        receipts.set(id, { userId, sessionId, scopeGeneration })
        return { id, fence: 'a'.repeat(64), expiresAt: Date.now() + 60_000,
          userId, sessionId, scopeGeneration, organizationId: job.organizationId, teamId,
          preferences: UserPreferencesSchema.parse(state.users?.find((user) => user.id === userId)?.preferences ?? {}) }
      }
      if (operation === 'auth_begin_purpose_capability' && input.purpose === 'admit_local_notification_recipient') {
        const receipt = typeof input.receiptId === 'string' ? receipts.get(input.receiptId) : undefined
        if (!receipt || input.receiptFence !== 'a'.repeat(64)) {
          swallowedControlRefusal ??= 'recipient receipt did not match the admitted registration'
          return null
        }
        return { organizationId: job.organizationId, teamId, principalKind: 'user', principalId: receipt.userId,
          subjectVersion: '1', authorityKind: 'human_session', authorityRef: receipt.sessionId,
          authorityFence: receipt.scopeGeneration, evidenceDigest: 'b'.repeat(64),
          externalOrganizationId: null, externalTeamId: null, uoaSubject: null, uoaTokenVersion: null,
          localOrganizationRole: 'member', localTeamRole: 'member', sourceMode: 'interactive',
          expiresAt: Date.now() + 60_000 }
      }
      if (operation !== 'auth_get_local_directory_profile') {
        swallowedControlRefusal ??= `${operation}:${String(input.purpose ?? '')}`
        return undefined
      }
      if (input.purpose === 'current_team_descriptor') return { name: state.channel?.label ?? 'Team' }
      if (input.purpose !== 'current_team_roster') {
        swallowedControlRefusal ??= `auth_get_local_directory_profile:${String(input.purpose ?? '')}`
        return undefined
      }
      const users = new Set([
        ...state.members.map(({ userId }) => userId), ...(state.teamDirectoryUsers ?? []),
        ...(job.authorUserId ? [job.authorUserId] : []),
      ])
      return { members: [...users].map((userId) => ({
        userId, displayName: state.users?.find((user) => user.id === userId)?.displayName ?? userId,
        teamRole: 'member', organizationRole: 'member', email: null,
      })) }
  })
  if (swallowedControlRefusal) throw new Error(`Push fixture did not declare control evidence: ${swallowedControlRefusal}`)
  return result
}

const handlePushDispatchWithOriginalAuthority = async (
  deps: PushDispatchDeps,
  job: PushDispatchJobPayload,
) => withOriginalPushDispatchAuthority(deps, job, () => handlePushDispatchUnderTest(deps, job))

const recordingSenders = (): {
  senders: PushSenders
  apnsCalls: PushTarget[]
  fcmCalls: PushTarget[]
  apnsPayloads: PushPayload[]
  apnsCredentials: ApnsCredentials[]
  fcmPayloads: PushPayload[]
  results: Map<string, PushResult>
} => {
  const apnsCalls: PushTarget[] = []
  const fcmCalls: PushTarget[] = []
  const apnsPayloads: PushPayload[] = []
  const apnsCredentials: ApnsCredentials[] = []
  const fcmPayloads: PushPayload[] = []
  const results = new Map<string, PushResult>()
  const okResult: PushResult = { ok: true, status: 200, deadToken: false }
  const senders: PushSenders = {
    sendApns: async (credentials: ApnsCredentials, target, p: PushPayload) => {
      apnsCalls.push(target)
      apnsPayloads.push(p)
      apnsCredentials.push(credentials)
      return results.get(target.token) ?? okResult
    },
    sendFcm: async (_c: FcmCredentials, target, p: PushPayload) => {
      fcmCalls.push(target)
      fcmPayloads.push(p)
      return results.get(target.token) ?? okResult
    },
  }
  return { senders, apnsCalls, fcmCalls, apnsPayloads, apnsCredentials, fcmPayloads, results }
}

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

const apnsSecret = (): SecretRow => ({ ref: 'secret_push_apns', ...encrypt('-----P8-----') })
const fcmSecret = (): SecretRow => ({
  ref: 'secret_push_fcm',
  ...encrypt('{"type":"service_account"}'),
})

const payload = (over: Record<string, unknown> = {}) => ({
  messageId: PUSH_TEST_MESSAGE_ID,
  authorUserId: PUSH_TEST_AUTHOR_ID,
  channelId: PUSH_TEST_CHANNEL_ID,
  threadId: PUSH_TEST_THREAD_ID,
  organizationId: PUSH_TEST_ORGANIZATION_ID,
  contentSnippet: 'hello world',
  mentionUserIds: [],
  ...over,
})


export {
  ENCRYPTION_KEY_RING,
  apnsCred,
  apnsSecret,
  fcmCred,
  fcmSecret,
  makeFakePrisma,
  handlePushDispatchWithOriginalAuthority,
  member,
  payload,
  recordingSenders,
}
