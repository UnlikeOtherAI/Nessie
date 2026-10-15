import { uoaDirectoryCacheFixture } from './fixtures/uoa-directory-cache.js'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient, User } from '@prisma/client'

import type { SessionTokenClaims } from '../src/auth/session.js'
import { buildMeResponse } from '../src/services/auth.js'
import { readCanonicalSelfFixture } from './fixtures/uoa-self-profile.js'


const { remember: rememberUoaTeamDirectory } = uoaDirectoryCacheFixture(
  () => claims.uoaIdentity!,
)

const userId = '00000000-0000-4000-8000-00000000000a'
const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const claims: SessionTokenClaims = {
  exp: 1_700_086_400,
  iat: 1_700_000_000,
  org: organizationId,
  proj: projectId,
  providerId: 'uoa',
  providerType: 'uoa',
  roles: ['owner'],
  sid: 'session-1',
  sub: userId,
  team: teamId,
  uoaIdentity: { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 },
}

const makeUser = (displayName: string): User => ({
  avatarAttachmentId: null,
  avatarUrl: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  displayName,
  email: 'ada.lovelace@example.com',
  id: userId,
  uoaSub: 'uoa-person',
  passwordHash: null,
  preferences: null,
  pronouns: null,
  superAdmin: false,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
})

const makePrisma = () => {
  const updates: Array<{ displayName: string; id: string }> = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    // loadUserMemberships now issues its three membership queries in parallel
    // rather than nesting them, so all three must exist on the fake.
    organizationMember: {
      findMany: async () => [],
    },
    projectMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    // The UOA directory is served from the in-memory cache with a local
    // Team-mapping fallback; neither is seeded here, so this person has none.
    team: { findMany: async () => [] },
    user: {
      update: async ({ data, where }: { data: { displayName: string }; where: { id: string } }) => {
        updates.push({ displayName: data.displayName, id: where.id })
        return makeUser(data.displayName)
      },
    },
  } as unknown as PrismaClient

  return { prisma, updates }
}

test('buildMeResponse no longer manufactures a display name from the email', async () => {
  rememberUoaTeamDirectory(userId, { entries: [], pendingInvites: undefined })
  // The live canonical null is preserved even beside a populated local mirror.
  const { prisma, updates } = makePrisma()
  const me = await buildMeResponse(
    prisma,
    makeUser('ada.lovelace@example.com'),
    claims,
    { auth: { autoRedirectToSso: true }, automaticMembership: { enabled: false }, mode: 'hosted' } as Parameters<typeof buildMeResponse>[3],
    {}, async (identity) => ({ ...await readCanonicalSelfFixture(identity), name: null }),
  )

  assert.equal(me.user.displayName, null)
  assert.deepEqual(updates, [])
})

test('buildMeResponse writes nothing while hydrating a session', async () => {
  rememberUoaTeamDirectory(userId, { entries: [], pendingInvites: undefined })
  const { prisma, updates } = makePrisma()
  const me = await buildMeResponse(
    prisma,
    makeUser('Ada L.'),
    claims,
    { auth: { autoRedirectToSso: true }, automaticMembership: { enabled: false }, mode: 'hosted' } as Parameters<typeof buildMeResponse>[3],
    {}, readCanonicalSelfFixture,
  )

  assert.equal(me.user.displayName, 'Current Name')
  assert.deepEqual(updates, [])
})
