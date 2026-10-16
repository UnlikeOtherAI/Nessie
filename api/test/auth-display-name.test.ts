import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient, User } from '@prisma/client'

import type { SessionTokenClaims } from '../src/auth/session.js'
import { buildMeResponse } from '../src/services/auth.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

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
  uoaIdentity: {
    organizationId: 'uoa-org-active',
    subject: 'uoa-subject',
    teamId: 'uoa-team-active',
    tokenVersion: 3,
  },
}

const user: User = {
  avatarAttachmentId: null,
  avatarUrl: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  displayName: null,
  email: null,
  id: userId,
  passwordHash: null,
  preferences: null,
  pronouns: null,
  superAdmin: false,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

const prisma = {
  organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-active' }) },
  organizationMember: { findMany: async () => [] },
  projectMember: { findMany: async () => [] },
  teamMember: { findMany: async () => [] },
  team: { findMany: async () => [] },
} as unknown as PrismaClient

const config = {
  auth: { autoRedirectToSso: true },
  automaticMembership: { enabled: false },
  mode: 'hosted',
} as Parameters<typeof buildMeResponse>[3]

test('buildMeResponse reads the UOA profile and never falls back to local profile fields', async () => {
  const identityDirectory: UoaIdentityDirectory = {
    invalidateOrganization: () => undefined,
    list: async () => [{
      uoaSub: 'uoa-subject',
      email: 'ada@uoa.example',
      displayName: 'Ada Lovelace',
      avatarImageUrl: 'https://uoa.example/ada.png',
      status: 'ACTIVE',
    }],
  }

  const me = await buildMeResponse(prisma, user, claims, config, { settings: null }, identityDirectory)

  assert.equal(me.user.email, 'ada@uoa.example')
  assert.equal(me.user.displayName, 'Ada Lovelace')
  assert.equal(me.user.avatarUrl, 'https://uoa.example/ada.png')
  assert.equal(me.user.avatarAttachmentId, undefined)
})

test('an unavailable UOA profile renders neutrally instead of reviving a durable copy', async () => {
  const staleLocalUser = { ...user, displayName: 'Stale local name', email: 'stale@example.test' }
  const identityDirectory: UoaIdentityDirectory = {
    invalidateOrganization: () => undefined,
    list: async () => [],
  }

  const me = await buildMeResponse(prisma, staleLocalUser, claims, config, { settings: null }, identityDirectory)

  assert.equal(me.user.email, null)
  assert.equal(me.user.displayName, null)
  assert.equal(me.user.avatarUrl, undefined)
})
