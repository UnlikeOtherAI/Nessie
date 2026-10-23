import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import {
  advanceUoaLocalSessionBinding as advanceBinding,
  advanceUoaLocalSessionBindingInTransaction as advanceBindingInTransaction,
  resolveUoaLocalSessionContext as resolveBinding,
  UoaLocalSessionBindingError,
} from '../src/services/uoa-session-context.js'

const USER_ID = '00000000-0000-4000-8000-000000000001'
const IDENTITY = {
  organizationId: 'uoa-org',
  subject: 'uoa-user',
  teamId: 'uoa-team',
  tokenVersion: 7,
} as const

const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() }
Object.assign(process.env, {
  UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
  UOA_CLIENT_SECRET: settings.clientSecret, UOA_CONFIG_JWT_KID: settings.kid,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
})
const liveDeps = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => new Response(
  JSON.stringify({ org: { org_id: IDENTITY.organizationId, org_role: 'owner', teams: [IDENTITY.teamId],
    team_roles: { [IDENTITY.teamId]: 'member' } } }), { status: 200 }) }
const proofTeam = (identity: typeof IDENTITY | { organizationId: string; teamId: string }): ExternalAuthTeam => ({
  activeOrgId: identity.organizationId, activeTeamId: identity.teamId, orgRole: 'owner',
  teamIds: [identity.teamId], teamRoles: { [identity.teamId]: 'member' },
})
const resolveUoaLocalSessionContext = (prisma: Parameters<typeof resolveBinding>[0],
  input: Parameters<typeof resolveBinding>[1]) => resolveBinding(prisma, input, liveDeps)
const advanceUoaLocalSessionBinding = (prisma: Parameters<typeof advanceBinding>[0],
  input: Parameters<typeof advanceBinding>[1]) => advanceBinding(prisma,
  { ...input, team: proofTeam(input.nextIdentity) })
const advanceUoaLocalSessionBindingInTransaction = (prisma: Parameters<typeof advanceBindingInTransaction>[0],
  input: Parameters<typeof advanceBindingInTransaction>[1]) => advanceBindingInTransaction(prisma,
  { ...input, team: proofTeam(input.nextIdentity) })

class FakeBindingPrisma {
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
  projectRole = 'member'
  teamRole = 'member'
  otherActiveOwnerIds: string[] = []

  // The org row backing the projection's floor decision: per-UOA-org
  // Organizations (externalOrgId set) take the claim as complete; a legacy
  // null-externalOrgId org keeps the last-owner floor.
  organizationExternalOrgId: string | null = IDENTITY.organizationId

  readonly organization = {
    findUnique: async () => ({
      externalOrgId: this.organizationExternalOrgId,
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
        externalOrgId: string
        externalTeamId: string
        project: { organization: { externalOrgId: string } }
      }
    }) => {
      assert.equal(input.where.externalOrgId, this.expectedOrganizationId)
      assert.equal(input.where.externalTeamId, this.expectedTeamId)
      assert.equal('members' in input.where, false, 'canonical session binding cannot require a copied membership')
      // Organizations map 1:1 to UOA organisations: the binding must require
      // the team's Organization to carry the session's external org id, so a
      // team is never reachable through a foreign org.
      assert.equal(
        input.where.project.organization.externalOrgId,
        this.expectedOrganizationId,
      )
      if (!this.teamAvailable) return null
      return {
        id: '00000000-0000-4000-8000-000000000020',
        projectId: '00000000-0000-4000-8000-000000000030',
        project: {
          id: '00000000-0000-4000-8000-000000000030',
          organizationId: '00000000-0000-4000-8000-000000000040',
          organization: { members: [{ role: this.orgRole }] },
        },
      }
    },
  }

  // The revocation half of the projection reads which bound rows this user
  // holds and withdraws the ones UOA no longer asserts, so the fake has to own
  // those rows rather than answer a shape (`reconcileUoaMembershipProjection`).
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

  async $transaction<T>(operation: (tx: PrismaClient) => Promise<T>): Promise<T> {
    return operation(this.asClient())
  }

  asClient(): PrismaClient {
    return this as unknown as PrismaClient
  }
}

test('resolves the exact UOA-bound Nessie team and live role', async () => {
  const fake = new FakeBindingPrisma()

  assert.deepEqual(
    await resolveUoaLocalSessionContext(fake.asClient(), {
      identity: IDENTITY,
      userId: USER_ID,
    }),
    {
      organizationId: '00000000-0000-4000-8000-000000000040',
      projectId: '00000000-0000-4000-8000-000000000030',
      role: 'owner',
      teamId: '00000000-0000-4000-8000-000000000020',
    },
  )
})

test('keeps another team family valid when account-link last-seen metadata changes', async () => {
  const fake = new FakeBindingPrisma()
  fake.link.activeOrgId = 'last-seen-other-org'
  fake.link.activeTeamId = 'last-seen-other-team'

  const context = await resolveUoaLocalSessionContext(fake.asClient(), {
    identity: IDENTITY,
    userId: USER_ID,
  })

  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

test('rejects first-membership fallback and stable-link epoch drift', async () => {
  const missingTeam = new FakeBindingPrisma()
  missingTeam.teamAvailable = false
  await assert.rejects(
    resolveUoaLocalSessionContext(missingTeam.asClient(), {
      identity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )

  const staleLink = new FakeBindingPrisma()
  staleLink.link.uoaTokenVersion = 6
  await assert.rejects(
    resolveUoaLocalSessionContext(staleLink.asClient(), {
      identity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
})

test('legacy binding advances every exact first-party link to the same monotonic epoch', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = { ...IDENTITY, tokenVersion: 8 }

  const context = await advanceUoaLocalSessionBinding(fake.asClient(), {
    nextIdentity,
    previousIdentity: IDENTITY,
    userId: USER_ID,
  })

  assert.equal(fake.link.uoaTokenVersion, 8)
  assert.deepEqual(fake.siblingLinks.map((link) => link.uoaTokenVersion), [8, 8])
  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
  assert.deepEqual(
    await resolveUoaLocalSessionContext(fake.asClient(), {
      identity: nextIdentity,
      userId: USER_ID,
    }),
    context,
  )
})

test('concurrent replay accepts an already-advanced epoch', async () => {
  const fake = new FakeBindingPrisma()
  fake.link.uoaTokenVersion = 8
  const context = await advanceUoaLocalSessionBinding(fake.asClient(), {
    nextIdentity: { ...IDENTITY, tokenVersion: 8 },
    previousIdentity: IDENTITY,
    userId: USER_ID,
  })

  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

// Estate rule: a successor proving the same subject and a non-regressed epoch
// is ADOPTED even when it names a different team, because a drift is how
// a committed switch (or a UOA-side team change) surfaces on the next
// refresh. Refusing made a successful switch look like a logout.
test('a verified legacy explicit switch can advance its product binding', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = {
    ...IDENTITY,
    organizationId: 'uoa-org-drifted',
    teamId: 'uoa-team-drifted',
    tokenVersion: 8,
  }
  fake.expectedOrganizationId = nextIdentity.organizationId
  fake.expectedTeamId = nextIdentity.teamId

  const context = await advanceUoaLocalSessionBindingInTransaction(
    fake.asClient() as never,
    { nextIdentity, previousIdentity: IDENTITY, userId: USER_ID },
  )

  // The local binding is re-derived from the successor's own team and the
  // last-seen metadata follows it.
  assert.equal(fake.link.uoaTokenVersion, 8)
  assert.equal(fake.link.activeOrgId, nextIdentity.organizationId)
  assert.equal(fake.link.activeTeamId, nextIdentity.teamId)
  assert.equal(context.teamId, '00000000-0000-4000-8000-000000000020')
})

test('a legacy switch target without a local mapping still fails closed', async () => {
  const fake = new FakeBindingPrisma()
  const nextIdentity = {
    ...IDENTITY,
    organizationId: 'uoa-org-unmapped',
    teamId: 'uoa-team-unmapped',
    tokenVersion: 8,
  }
  fake.expectedOrganizationId = nextIdentity.organizationId
  fake.expectedTeamId = nextIdentity.teamId
  fake.teamAvailable = false

  await assert.rejects(
    advanceUoaLocalSessionBindingInTransaction(
      fake.asClient() as never,
      { nextIdentity, previousIdentity: IDENTITY, userId: USER_ID },
    ),
    UoaLocalSessionBindingError,
  )
})

// The two checks that actually prove identity stay strictly enforced: a
// changed subject or a regressed authentication epoch is never adopted.
test('a changed subject or a regressed epoch is still refused', async () => {
  const changedSubject = new FakeBindingPrisma()
  await assert.rejects(
    advanceUoaLocalSessionBinding(changedSubject.asClient(), {
      nextIdentity: { ...IDENTITY, subject: 'someone-else', tokenVersion: 8 },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(changedSubject.link.uoaTokenVersion, IDENTITY.tokenVersion)

  const regressedEpoch = new FakeBindingPrisma()
  await assert.rejects(
    advanceUoaLocalSessionBinding(regressedEpoch.asClient(), {
      nextIdentity: { ...IDENTITY, tokenVersion: 6 },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(regressedEpoch.link.uoaTokenVersion, IDENTITY.tokenVersion)

  // A drift carrying either violation is refused for that reason, never
  // adopted because the team check is gone.
  const both = new FakeBindingPrisma()
  both.expectedOrganizationId = 'uoa-org-drifted'
  both.expectedTeamId = 'uoa-team-drifted'
  await assert.rejects(
    advanceUoaLocalSessionBinding(both.asClient(), {
      nextIdentity: {
        organizationId: 'uoa-org-drifted',
        subject: 'someone-else',
        teamId: 'uoa-team-drifted',
        tokenVersion: 8,
      },
      previousIdentity: IDENTITY,
      userId: USER_ID,
    }),
    UoaLocalSessionBindingError,
  )
  assert.equal(both.link.uoaTokenVersion, IDENTITY.tokenVersion)
})

test('legacy explicit binding uses verified role without changing local roles or product grants', async () => {
  const fake = new FakeBindingPrisma()
  const before = { org: fake.orgRole, team: fake.teamRole, project: fake.projectRole }
  await advanceUoaLocalSessionBinding(fake.asClient(), {
    nextIdentity: { ...IDENTITY, tokenVersion: 8 }, previousIdentity: IDENTITY, userId: USER_ID,
  })
  assert.deepEqual({ org: fake.orgRole, team: fake.teamRole, project: fake.projectRole }, before)
})

test('proof-bearing binding cannot change original ID, selected scope or epoch', async () => {
  const original = { ...IDENTITY, assuranceCredentialId: '00000000-0000-4000-8000-000000000004' }
  for (const change of [{ teamId: 'different-team' }, { organizationId: 'different-org' },
    { tokenVersion: 8 }, { assuranceCredentialId: '00000000-0000-4000-8000-000000000005' }]) {
    const fake = new FakeBindingPrisma()
    await assert.rejects(advanceBindingInTransaction(fake.asClient(), {
      previousIdentity: original, nextIdentity: { ...original, ...change }, userId: USER_ID,
    }), UoaLocalSessionBindingError)
    assert.equal(fake.link.uoaTokenVersion, IDENTITY.tokenVersion)
  }
  await assert.rejects(advanceBindingInTransaction(new FakeBindingPrisma().asClient(), {
    previousIdentity: IDENTITY, nextIdentity: original, userId: USER_ID,
  }), UoaLocalSessionBindingError)
})
