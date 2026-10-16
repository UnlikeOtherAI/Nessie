import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { ProjectAccessReader } from '../src/project-structure.js'
import { canMemberEditProjectBoards } from '../src/resource-authority.js'

const settings = {
  authBaseUrl: 'https://uoa.example.test', clientSecret: 'test-secret', kid: 'resource-test',
  privateKeyPem: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString(),
  configUrl: 'https://uoa.example.test/config', sourceDomain: 'nessie.example.test',
}
const identity: UoaSessionIdentity = {
  organizationId: 'uoa-org', subject: 'admin-sub', teamId: 'active-team', tokenVersion: 7,
}

const prisma = (input: {
  projectMembers?: number
  externalOrgId?: string | null
  externalTeamId?: string | null
  localMember?: { role: string; deactivatedAt: Date | null } | null
  liveOrg?: Record<string, unknown>
  link?: Record<string, unknown>
}) => {
  const projectWhere: unknown[] = []
  const db = {
    $transaction: async () => undefined,
    organization: { findUnique: async () => ({ externalOrgId: input.externalOrgId ?? null }) },
    organizationMember: {
      findUnique: async () => input.localMember ?? null,
      findFirst: async () => input.localMember ? { id: 'member' } : null,
    },
    productAccountLink: { findUnique: async () => input.link ?? {
      status: 'linked', activeOrgId: 'uoa-org', activeTeamId: identity.teamId,
      uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    } },
    team: {
      findFirst: async () => ({ id: 'selected-team', externalOrgId: input.externalOrgId ?? null,
        externalTeamId: input.externalTeamId ?? null,
        project: { organization: { externalOrgId: input.externalOrgId ?? null } } }),
      findMany: async ({ where }: { where: { externalTeamId: { in: string[] } } }) =>
        input.externalTeamId && where.externalTeamId.in.includes(input.externalTeamId)
          ? [{ id: 'selected-team' }]
          : [],
    },
    project: { count: async (args: { where: unknown }) => { projectWhere.push(args.where); return 1 } },
    projectMember: { count: async () => input.projectMembers ?? 0 },
  } as unknown as ProjectAccessReader & Pick<PrismaClient,
    'organization' | 'organizationMember' | 'productAccountLink' | 'team'>
  return { db, projectWhere }
}

const uoaDeps: ResolveLiveEntitlementsDeps = {
  settings,
  fetchImpl: async () => new Response(JSON.stringify({ org: inputOrg }), { status: 200 }),
  resolveHost: async () => ['8.8.8.8'],
  uoaConfigured: true,
}
const inputOrg = {
  org_id: 'uoa-org', org_role: 'owner', teams: ['uoa-team'], team_roles: { 'uoa-team': 'admin' },
}

test('local board authority checks active membership rather than caller role flags', async () => {
  const fixture = prisma({ localMember: { role: 'member', deactivatedAt: null }, projectMembers: 0 })
  assert.equal(await canMemberEditProjectBoards(fixture.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    entitlementDeps: { uoaConfigured: false },
  }), false)
  assert.equal(fixture.projectWhere.length, 1)

  const admin = prisma({ localMember: { role: 'owner', deactivatedAt: null }, projectMembers: 0 })
  assert.equal(await canMemberEditProjectBoards(admin.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    entitlementDeps: { uoaConfigured: false },
  }), true)
  assert.equal(admin.projectWhere.length, 1)

  const deactivated = prisma({ localMember: { role: 'owner', deactivatedAt: new Date() }, projectMembers: 1 })
  assert.equal(await canMemberEditProjectBoards(deactivated.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    entitlementDeps: { uoaConfigured: false },
  }), false)
})

test('bound board authority uses live UOA exact-team entitlement without a local organization member', async () => {
  const fixture = prisma({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', projectMembers: 0 })
  assert.equal(await canMemberEditProjectBoards(fixture.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    uoaIdentity: identity, entitlementDeps: uoaDeps,
  }), true)
  assert.deepEqual(fixture.projectWhere[0], {
    id: 'project', organizationId: 'org', deletedAt: null,
    AND: [{ OR: [
      { teamId: 'selected-team' },
      { teamId: null, teams: { some: { id: 'selected-team' } } },
    ] }],
  })

  const revoked = prisma({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', projectMembers: 1,
    link: { status: 'revoked', activeOrgId: 'uoa-org', activeTeamId: identity.teamId,
      uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion } })
  assert.equal(await canMemberEditProjectBoards(revoked.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    uoaIdentity: identity, entitlementDeps: uoaDeps,
  }), false)
  assert.equal(revoked.projectWhere.length, 0)

  const outsideTeam = prisma({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', projectMembers: 1 })
  const noTeamDeps: ResolveLiveEntitlementsDeps = {
    ...uoaDeps,
    fetchImpl: async () => new Response(JSON.stringify({ org: { ...inputOrg, teams: [] } }), { status: 200 }),
  }
  assert.equal(await canMemberEditProjectBoards(outsideTeam.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    uoaIdentity: identity, entitlementDeps: noTeamDeps,
  }), false)
  assert.equal(outsideTeam.projectWhere.length, 0)

  const unavailable = prisma({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
  await assert.rejects(canMemberEditProjectBoards(unavailable.db, {
    organizationId: 'org', userId: 'admin', projectId: 'project', teamId: 'selected-team',
    uoaIdentity: identity, entitlementDeps: { ...uoaDeps, fetchImpl: async () => { throw new Error('offline') } },
  }), error => error instanceof Error && error.name === 'UoaEntitlementAuthorizationError')
})
