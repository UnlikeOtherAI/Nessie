import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { ChannelTeamAccessError, createChannelForUser } from '../src/channel-create.js'

const identity: UoaSessionIdentity = {
  organizationId: 'uoa-org', subject: 'selected-human', teamId: 'external-team-a', tokenVersion: 4,
}
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const deps: ResolveLiveEntitlementsDeps = {
  settings: {
    authBaseUrl: 'https://uoa.example.test',
    clientSecret: 'test-secret',
    kid: 'channel-create-test',
    privateKeyPem: key,
    configUrl: 'https://uoa.example.test/config',
    sourceDomain: 'nessie.example.test',
  },
  uoaConfigured: true,
  fetchImpl: async () => new Response(JSON.stringify({ org: {
    org_id: 'uoa-org', org_role: 'owner', teams: [], team_roles: {},
  } }), { status: 200 }),
  resolveHost: async () => ['8.8.8.8'],
}

test('a stale bound TeamMember or ProjectMember row cannot place a channel after UOA team removal', async () => {
  let staleTeamProjectionRead = false
  let createAttempted = false
  let standaloneRootTransactionStarted = false
  const prisma = {
    $transaction: async () => {
      standaloneRootTransactionStarted = true
      throw new Error('revoked request tried to create the standalone root')
    },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({
      activeOrgId: 'uoa-org', activeTeamId: 'external-team-a',
      status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    }) },
    team: {
      findUnique: async () => ({
        project: { id: 'project-a', organizationId: 'organization-a' },
        projects: [{ id: 'project-a', organizationId: 'organization-a' }],
      }),
      findFirst: async () => ({ id: 'team-a', externalOrgId: 'uoa-org', externalTeamId: 'external-team-a',
        project: { organization: { externalOrgId: 'uoa-org' } } }),
      findMany: async () => [],
    },
    project: { findUnique: async () => ({ teamId: 'team-a', channelRoot: true }) },
    teamMember: { findUnique: async () => {
      staleTeamProjectionRead = true
      return { userId: 'user-a' }
    } },
    projectMember: { findFirst: async () => ({ id: 'stale-product-grant' }) },
    channel: {
      findFirst: async () => null,
      create: async () => { createAttempted = true; throw new Error('unexpected channel write') },
    },
  } as unknown as PrismaClient

  await assert.rejects(createChannelForUser(prisma, {
    isOrganizationAdmin: true,
    label: 'No longer entitled',
    organizationId: 'organization-a',
    projectId: 'project-a',
    selectedTeamId: 'team-a',
    teamId: 'team-a',
    userId: 'user-a',
    uoaIdentity: identity,
    entitlementDeps: deps,
    visibility: 'public',
  }), ChannelTeamAccessError)
  assert.equal(staleTeamProjectionRead, false)
  assert.equal(createAttempted, false)
  assert.equal(standaloneRootTransactionStarted, false)
})

test('a bound UOA outage cannot create a standalone root or its default channels', async () => {
  let writes = 0
  const unavailableDeps: ResolveLiveEntitlementsDeps = {
    ...deps,
    fetchImpl: async () => new Response('{}', { status: 503 }),
  }
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    productAccountLink: { findUnique: async () => ({
      activeOrgId: 'uoa-org', activeTeamId: 'external-team-a', status: 'linked',
      uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    }) },
    team: {
      findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'external-team-a',
        project: { organization: { externalOrgId: 'uoa-org' } } }),
      findMany: async () => [],
    },
    $transaction: async () => { writes += 1; throw new Error('unexpected transaction') },
  } as unknown as PrismaClient

  await assert.rejects(createChannelForUser(prisma, {
    label: 'Unavailable', organizationId: 'organization-a', selectedTeamId: 'team-a',
    scope: 'standalone', userId: 'user-a', uoaIdentity: identity,
    entitlementDeps: unavailableDeps, visibility: 'public',
  }))
  assert.equal(writes, 0)
})
