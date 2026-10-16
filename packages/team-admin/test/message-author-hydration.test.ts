import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { hydrateMessageAuthors } from '../src/message-include.js'

const localPrisma = () => ({
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  organizationPrincipal: { findMany: async () => [] },
  productAccountLink: { findUnique: async () => null },
  team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
    project: { organization: { externalOrgId: null } } }) },
  teamMember: { findMany: async () => [{ role: 'member', user: { id: 'local-user', displayName: 'Local',
    email: 'local@example.test', avatarUrl: 'local.png', avatarAttachmentId: 'avatar-attachment',
    organizationMembers: [{ role: 'member' }] } }] },
}) as unknown as PrismaClient

test('message authors use the current local team roster and omit removed local profiles', async () => {
  const messages = await hydrateMessageAuthors(localPrisma(), [
    { id: 'current-message', user: { id: 'local-user' } },
    { id: 'removed-message', user: { id: 'removed-user' } },
    { id: 'system-message', user: null },
  ], { organizationId: 'org', teamId: 'team' }, { uoaConfigured: false })

  assert.deepEqual(messages.map(({ user }) => user), [
    { id: 'local-user', displayName: 'Local', email: 'local@example.test', avatarUrl: 'local.png',
      avatarAttachmentId: 'avatar-attachment' },
    { id: 'removed-user', displayName: null, email: null },
    null,
  ])
})

test('bound message authors use live UOA profiles and never read copied User fields', async () => {
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString()
  const settings = {
    UOA_DOMAIN: 'nessie.example.test', UOA_CONFIG_URL: 'https://nessie.example.test/config',
    UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'),
    UOA_CONFIG_JWT_KID: 'message-author-test', UOA_CLIENT_SECRET: 'test-secret',
  }
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, settings)
  try {
    const identity: UoaSessionIdentity = {
      organizationId: 'uoa-org', subject: 'viewer-subject', teamId: 'active-team', tokenVersion: 2,
    }
    const prisma = {
      organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
      organizationPrincipal: { findMany: async () => [
        { userId: 'author', uoaSub: 'author-subject' }, { userId: 'viewer', uoaSub: 'viewer-subject' },
      ] },
      productAccountLink: { findUnique: async () => ({ status: 'linked', activeOrgId: 'uoa-org',
        activeTeamId: 'active-team', uoaSub: 'viewer-subject', uoaTokenVersion: 2 }) },
      team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team',
        project: { organization: { externalOrgId: 'uoa-org' } } }) },
      teamMember: { findMany: async () => { throw new Error('bound profile fallback') } },
      user: { findMany: async () => { throw new Error('bound profile fallback') } },
    } as unknown as PrismaClient
    const messages = await hydrateMessageAuthors(prisma, [
      { id: 'current', user: { id: 'author' } }, { id: 'unmapped', user: { id: 'removed' } },
    ], { organizationId: 'local-org', teamId: 'local-team', uoaIdentity: identity }, {
      fetchImpl: async () => new Response(JSON.stringify({ data: [
        { subject: 'author-subject', status: 'ACTIVE', displayName: 'Current UOA Name',
          email: 'current@uoa.example.test', avatarImageUrl: 'https://uoa.example.test/avatar.png',
          role: 'member', orgRole: 'member' },
        { subject: 'viewer-subject', status: 'ACTIVE', displayName: 'Viewer', role: 'member', orgRole: 'member' },
      ] }), { status: 200 }),
      resolveHost: async () => ['8.8.8.8'],
    })

    assert.deepEqual(messages.map(({ user }) => user), [
      { id: 'author', displayName: 'Current UOA Name', email: 'current@uoa.example.test',
        avatarUrl: 'https://uoa.example.test/avatar.png' },
      { id: 'removed', displayName: null, email: null },
    ])
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
