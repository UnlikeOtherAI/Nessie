import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { listLiveTeamPeopleWithNames, type UoaRosterDeps } from '@nessie/team-admin'

import {
  advanceUoaLocalSessionBinding,
  prepareUoaLocalSessionBindingRoster,
  resolveUoaLocalSessionContext,
} from '../../src/services/uoa-session-context.js'

export const USER_ID = '00000000-0000-4000-8000-000000000001'
export const IDENTITY = {
  organizationId: 'uoa-org',
  subject: 'uoa-user',
  teamId: 'uoa-team',
  tokenVersion: 7,
} as const

export const withUoaRosterEnvironment = async <T>(operation: () => Promise<T>): Promise<T> => {
  const keys = [
    'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CONFIG_URL', 'UOA_DOMAIN', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
  ]
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  Object.assign(process.env, {
    UOA_BASE_URL: 'https://uoa.example.test',
    UOA_CLIENT_SECRET: 'session-context-test-secret',
    UOA_CONFIG_JWT_KID: `session-context-${randomUUID()}`,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(keyPair.privateKey.export({
      format: 'pem', type: 'pkcs8',
    })).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.example.test/config',
    UOA_DOMAIN: 'nessie.example.test',
    UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://app.example.test/auth/uoa/callback',
  })
  try {
    return await operation()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

export class FakeBindingPrisma {
  teamAvailable = true
  expectedOrganizationId = IDENTITY.organizationId
  expectedTeamId = IDENTITY.teamId
  link = {
    activeOrgId: IDENTITY.organizationId,
    activeTeamId: IDENTITY.teamId,
    id: '00000000-0000-4000-8000-000000000010',
    metadata: { retained: 'value' },
    status: 'linked',
    uoaSub: IDENTITY.subject,
    uoaTokenVersion: IDENTITY.tokenVersion,
  }
  siblingLinks = [
    {
      id: '00000000-0000-4000-8000-000000000011',
      metadata: { retained: 'sibling-one' },
      productSlug: 'deep-water',
      uoaTokenVersion: IDENTITY.tokenVersion as number | null,
    },
    {
      id: '00000000-0000-4000-8000-000000000012',
      metadata: { retained: 'sibling-two' },
      productSlug: 'deepsignal',
      uoaTokenVersion: IDENTITY.tokenVersion as number | null,
    },
  ]

  // Local membership rows, so the UOA role projection can be observed.
  orgRole = 'owner'
  liveOrgRole: string | null = 'owner'
  projectRole = 'member'
  teamRole = 'member'
  otherActiveOwnerIds: string[] = []

  // The org row backing the projection's floor decision: per-UOA-org
  // Organizations (externalOrgId set) take the claim as complete; a legacy
  // null-externalOrgId org keeps the last-owner floor.
  organizationExternalOrgId: string | null = IDENTITY.organizationId

  readonly organization = {
    findUnique: async (input: { where: { externalOrgId?: string; id?: string } }) => ({
      externalOrgId: input.where.id === '00000000-0000-4000-8000-000000000040'
        || input.where.externalOrgId === IDENTITY.organizationId
        ? this.organizationExternalOrgId
        : null,
      id: '00000000-0000-4000-8000-000000000040',
    }),
  }

  readonly userAlert = {
    deleteMany: async () => ({ count: 0 }),
    upsert: async () => undefined,
  }

  readonly team = {
    // No organisation-wide team exists in these fixtures.
    findMany: async () => [],
    findFirst: async (input: {
      where: {
        externalOrgId?: string
        externalTeamId?: string
        id?: string
        project: {
          organization?: { externalOrgId: string }
          organizationId?: string
        }
      }
    }) => {
      if (input.where.id !== undefined) {
        assert.equal(input.where.id, '00000000-0000-4000-8000-000000000020')
        assert.equal(
          input.where.project.organizationId,
          '00000000-0000-4000-8000-000000000040',
        )
      } else {
        assert.equal(input.where.externalOrgId, this.expectedOrganizationId)
        assert.equal(input.where.externalTeamId, this.expectedTeamId)
        // Organizations map 1:1 to UOA organisations: the binding must require
        // the team's Organization to carry the session's external org id, so a
        // team is never reachable through a foreign org.
        assert.equal(
          input.where.project.organization?.externalOrgId,
          this.expectedOrganizationId,
        )
      }
      if (!this.teamAvailable) return null
      return {
        externalOrgId: this.expectedOrganizationId,
        externalTeamId: this.expectedTeamId,
        id: '00000000-0000-4000-8000-000000000020',
        projectId: '00000000-0000-4000-8000-000000000030',
        project: {
          id: '00000000-0000-4000-8000-000000000030',
          organizationId: '00000000-0000-4000-8000-000000000040',
          organization: { externalOrgId: this.expectedOrganizationId },
        },
      }
    },
  }

  readonly organizationPrincipal = {
    findMany: async (input: { where: {
      organization?: { externalOrgId?: { not?: null } }
      uoaSub?: { in: string[] }
      userId?: string | { in: string[] }
    } }) => {
      const organizationMatches = !input.where.organization
        || input.where.organization.externalOrgId?.not === null
      const matchesSubject = input.where.uoaSub?.in.includes(IDENTITY.subject) ?? false
      const matchesUser = typeof input.where.userId === 'string'
        ? input.where.userId === USER_ID
        : input.where.userId?.in.includes(USER_ID) ?? false
      return organizationMatches && (matchesSubject || matchesUser)
        ? [{ organizationId: '00000000-0000-4000-8000-000000000040',
          userId: USER_ID, uoaSub: IDENTITY.subject,
          organization: { externalOrgId: this.organizationExternalOrgId } }]
        : []
    },
  }

  // The revocation half of the projection reads which bound rows this user
  // holds and withdraws the ones UOA no longer asserts, so the fake has to own
  // those rows rather than answer a shape (`reconcileUoaAuthority`).
  boundTeamMemberships = [{
    team: {
      externalTeamId: IDENTITY.teamId as string,
      id: '00000000-0000-4000-8000-000000000020',
      projectId: '00000000-0000-4000-8000-000000000030',
      project: {
        id: '00000000-0000-4000-8000-000000000030',
        teamId: null,
        organization: { externalOrgId: IDENTITY.organizationId as string },
      },
      projects: [],
    },
  }]
  organizationDeactivatedAt: Date | null = null

  readonly organizationMember = {
    findMany: async () => (this.organizationDeactivatedAt
      ? []
      : [{ organizationId: '00000000-0000-4000-8000-000000000040' }]),
    findUnique: async () => ({ role: this.orgRole }),
    updateMany: async (input: {
      data: { deactivatedAt?: Date; role?: string }
    }) => {
      if (input.data.deactivatedAt !== undefined) {
        this.organizationDeactivatedAt = input.data.deactivatedAt
        return { count: 1 }
      }
      if (input.data.role !== undefined) {
        this.orgRole = input.data.role
      }
      return { count: 1 }
    },
  }

  readonly projectMember = {
    deleteMany: async () => ({ count: 0 }),
    updateMany: async (input: { data: { role: string } }) => {
      this.projectRole = input.data.role
      return { count: 1 }
    },
  }

  readonly teamMember = {
    count: async () => this.boundTeamMemberships.length,
    deleteMany: async (input: { where: { teamId: { in: string[] } } }) => {
      const removed = new Set(input.where.teamId.in)
      this.boundTeamMemberships = this.boundTeamMemberships.filter(
        (membership) => !removed.has(membership.team.id),
      )
      return { count: removed.size }
    },
    // Both reads in the reconcile select through `team`, so one shape answers
    // them: the rows this user still holds.
    findMany: async () => this.boundTeamMemberships,
    updateMany: async (input: { data: { role: string } }) => {
      this.teamRole = input.data.role
      return { count: 1 }
    },
  }

  // The active-owner FOR UPDATE lock behind the projection's last-owner floor.
  async $queryRaw(): Promise<Array<{ user_id: string }>> {
    return [
      ...(this.orgRole === 'owner' ? [{ user_id: USER_ID }] : []),
      ...this.otherActiveOwnerIds.map((user_id) => ({ user_id })),
    ]
  }

  readonly productAccountLink = {
    findUnique: async (input: {
      where: {
        organizationId_userId_productSlug: {
          organizationId: string
          productSlug: string
          userId: string
        }
      }
    }) => {
      assert.deepEqual(input.where.organizationId_userId_productSlug, {
        organizationId: '00000000-0000-4000-8000-000000000040',
        productSlug: 'nessie',
        userId: USER_ID,
      })
      return { ...this.link }
    },
    findMany: async () => [
      { ...this.link, productSlug: 'nessie' },
      ...this.siblingLinks.map((link) => ({ ...link })),
    ],
    updateMany: async (input: {
      where: { id: string }
      data: {
        activeOrgId?: string
        activeTeamId?: string
        metadata?: unknown
        uoaTokenVersion: number
      }
    }) => {
      if (input.where.id === this.link.id) {
        this.link.uoaTokenVersion = input.data.uoaTokenVersion
        if (input.data.activeOrgId) this.link.activeOrgId = input.data.activeOrgId
        if (input.data.activeTeamId) this.link.activeTeamId = input.data.activeTeamId
        if (input.data.metadata) this.link.metadata = input.data.metadata as typeof this.link.metadata
        return { count: 1 }
      }
      for (const link of this.siblingLinks) {
        if (input.where.id !== link.id) continue
        link.uoaTokenVersion = input.data.uoaTokenVersion
        if (input.data.metadata) link.metadata = input.data.metadata as typeof link.metadata
        return { count: 1 }
      }
      return { count: 0 }
    },
  }

  readonly readTeamPeople: typeof listLiveTeamPeopleWithNames = async (_prisma, input) => {
    assert.equal(input.organizationId, '00000000-0000-4000-8000-000000000040')
    assert.equal(input.teamId, '00000000-0000-4000-8000-000000000020')
    assert.equal(input.userId, USER_ID)
    assert.equal(input.uoaIdentity?.subject, IDENTITY.subject)
    return this.liveOrgRole === null ? [] : [{
      userId: USER_ID,
      displayName: 'Live member',
      email: 'live@example.test',
      orgRole: this.liveOrgRole,
      teamRole: 'member',
    }]
  }

  readonly rosterDeps: UoaRosterDeps = {
    fetchImpl: async () => Response.json({
      data: this.liveOrgRole === null ? [] : [{
        subject: IDENTITY.subject,
        status: 'ACTIVE',
        orgRole: this.liveOrgRole,
        teamRole: 'member',
        identity: { displayName: 'Live member' },
      }],
      meta: { hasMore: false },
    }),
    resolveHost: async () => ['8.8.8.8'],
    uoaConfigured: true,
  }

  async $transaction<T>(operation: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return operation(this.asClient())
  }

  asClient(): PrismaClient {
    return this as unknown as PrismaClient
  }
}

export const resolveContext = (fake: FakeBindingPrisma, identity = IDENTITY) =>
  resolveUoaLocalSessionContext(fake.asClient(), { identity, userId: USER_ID }, fake.readTeamPeople)

export const advanceContext = (
  fake: FakeBindingPrisma,
  input: Parameters<typeof advanceUoaLocalSessionBinding>[1],
) => withUoaRosterEnvironment(() => advanceUoaLocalSessionBinding(fake.asClient(), input, fake.rosterDeps))

export const preparedRoster = async (
  fake: FakeBindingPrisma,
  identity = IDENTITY,
  previousIdentity = IDENTITY,
) => prepareUoaLocalSessionBindingRoster(fake.asClient(), {
  identity,
  previousIdentity,
  userId: USER_ID,
}, fake.rosterDeps)
