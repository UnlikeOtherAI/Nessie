import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  AgentOwnerNotActiveMemberError,
  assertAgentOwnerOnCurrentTeam,
  prepareAgentOwnerAdmission,
  resolveAgentOwnerProfiles,
} from '../src/agent-owner-read.js'
import type { AgentOwnerActor, AgentOwnerReadPrisma } from '../src/agent-owner-read.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const settings = {
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'),
  UOA_CONFIG_JWT_KID: 'test-key',
  UOA_CLIENT_SECRET: 'test-client-secret',
}
const identity: UoaSessionIdentity = {
  organizationId: 'uoa-org', subject: 'actor-subject', teamId: 'active-team', tokenVersion: 3,
}

const withSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, settings)
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

const withoutSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]))
  for (const name of Object.keys(settings)) delete process.env[name]
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

const prisma = (bound: boolean): AgentOwnerReadPrisma => ({
  organization: { findUnique: async () => ({ externalOrgId: bound ? 'uoa-org' : null }) },
  organizationMember: {
    findMany: async () => [
      { deactivatedAt: null, user: { id: 'local-active', displayName: 'Local Active', avatarAttachmentId: null } },
      { deactivatedAt: new Date(), user: {
        id: 'local-deactivated', displayName: 'Local Former', avatarAttachmentId: null,
      } },
    ],
    findFirst: async (query: { where: { userId: string } }) => {
      if (bound) throw new Error('Bound owner admission must not read local memberships.')
      return query.where.userId === 'local-active' ? { id: 'local-membership' } : null
    },
  },
  productAccountLink: { findUnique: async () => ({
    activeOrgId: 'uoa-org', activeTeamId: 'active-team', status: 'linked', uoaSub: 'actor-subject', uoaTokenVersion: 3,
  }) },
  team: { findFirst: async () => ({ externalOrgId: bound ? 'uoa-org' : null,
    externalTeamId: bound ? 'target-team' : null,
    project: { organization: { externalOrgId: bound ? 'uoa-org' : null } } }) },
  teamMember: { findMany: async () => [] },
  organizationPrincipal: { findMany: async () => [
    { userId: 'bound-actor', uoaSub: 'actor-subject' },
    { userId: 'bound-owner', uoaSub: 'owner-subject' },
  ] },
  user: { findMany: async () => [] },
} as unknown as AgentOwnerReadPrisma)

const rosterDeps: UoaRosterDeps = {
  fetchImpl: async () => new Response(JSON.stringify({ data: [
    { subject: 'actor-subject', status: 'ACTIVE', identity: { displayName: 'Current Actor' } },
    { subject: 'owner-subject', status: 'ACTIVE', identity: { displayName: 'Live Owner' } },
  ] }), { status: 200 }),
  resolveHost: async () => ['8.8.8.8'],
}

test('agent owner projection retains local active and deactivated lifecycle states', async () => {
  await withoutSettings(async () => {
    const result = await resolveAgentOwnerProfiles(prisma(false), {
      organizationId: 'local-org', ownerUserIds: ['local-active', 'local-deactivated', 'missing'], teamId: 'local-team',
    })
    assert.deepEqual([...result.values()], [
      { userId: 'local-active', ownerState: 'active', displayName: 'Local Active' },
      { userId: 'local-deactivated', ownerState: 'deactivated', displayName: 'Local Former' },
    ])
  })
})

test('bound agent owner names come from the current exact UOA team roster', async () => {
  await withSettings(async () => {
    const result = await resolveAgentOwnerProfiles(prisma(true), {
      organizationId: 'local-org', ownerUserIds: ['bound-owner', 'former-owner'], teamId: 'bound-team',
      uoaIdentity: identity,
    }, rosterDeps)
    assert.deepEqual([...result.values()], [
      { userId: 'bound-owner', ownerState: 'active', displayName: 'Live Owner' },
      { userId: 'former-owner', ownerState: 'unknown' },
    ])
  })
})

test('bound owner admission binds authority to the actor and checks a distinct target in the selected team', async () => {
  await withSettings(async () => {
    const db = prisma(true)
    const actor: AgentOwnerActor = { userId: 'bound-actor', uoaIdentity: identity }
    const receipt = await prepareAgentOwnerAdmission(db, {
      organizationId: 'local-org', teamId: 'bound-team', actor,
    }, rosterDeps)

    await assertAgentOwnerOnCurrentTeam(db, {
      organizationId: 'local-org', teamId: 'bound-team', ownerUserId: 'bound-owner', actor,
      preparedRoster: receipt,
    })

    const deniedReceipt = await prepareAgentOwnerAdmission(db, {
      organizationId: 'local-org', teamId: 'bound-team', actor,
    }, rosterDeps)
    await assert.rejects(assertAgentOwnerOnCurrentTeam(db, {
      organizationId: 'local-org', teamId: 'bound-team', ownerUserId: 'another-team-owner', actor,
      preparedRoster: deniedReceipt,
    }), AgentOwnerNotActiveMemberError)
  })
})

test('bound owner admission refuses to pair the requesting identity with a different actor row', async () => {
  await withSettings(async () => {
    await assert.rejects(prepareAgentOwnerAdmission(prisma(true), {
      organizationId: 'local-org', teamId: 'bound-team',
      actor: { userId: 'different-actor', uoaIdentity: identity },
    }, rosterDeps))
  })
})

test('bound server-owned owner admission opts into the current stored actor link explicitly', async () => {
  await withSettings(async () => {
    const db = prisma(true)
    const actor: AgentOwnerActor = { authorizationMode: 'stored-background', userId: 'bound-actor' }
    const receipt = await prepareAgentOwnerAdmission(db, {
      organizationId: 'local-org', teamId: 'bound-team', actor,
    }, rosterDeps)
    await assertAgentOwnerOnCurrentTeam(db, {
      organizationId: 'local-org', teamId: 'bound-team', ownerUserId: 'bound-owner', actor,
      preparedRoster: receipt,
    })
  })
})

test('genuine local owner admission keeps active organization membership and rejects deactivated owners', async () => {
  await withoutSettings(async () => {
    const db = prisma(false)
    await assertAgentOwnerOnCurrentTeam(db, {
      organizationId: 'local-org', teamId: 'local-team', ownerUserId: 'local-active',
    })
    await assert.rejects(assertAgentOwnerOnCurrentTeam(db, {
      organizationId: 'local-org', teamId: 'local-team', ownerUserId: 'local-deactivated',
    }), AgentOwnerNotActiveMemberError)
  })
})
