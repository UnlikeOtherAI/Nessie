import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { getGoogleCapability } from '@nessie/schemas'

import {
  ConnectedMailPresentationError,
  resolveConnectedMailPresentationAccess,
} from '../src/connected-mail-presentation.js'

const IDS = {
  account: 'a1',
  agent: 'a2',
  organization: 'a3',
  team: 'a4',
  user: 'a5',
}

test('mail presentation explains a missing requester before reading any account', async () => {
  const prisma = new Proxy({} as PrismaClient, {
    get: () => assert.fail('a missing requester must refuse before any account lookup'),
  })
  for (const source of ['mailbox', 'gmail'] as const) {
    await assert.rejects(resolveConnectedMailPresentationAccess(prisma, {
      accountId: IDS.account, agentId: IDS.agent, effectiveUserId: null, mode: 'account',
      organizationId: IDS.organization, source, teamId: IDS.team,
    }), /person who is asking right now/)
  }
})

const sharedConnection = {
  id: IDS.account,
  label: 'Support',
  ownerUserId: null,
  teamId: IDS.team,
}

const gmailConnection = (capability: 'gmail.read' | 'gmail.compose') => ({
  disabledCapabilities: [],
  grantedScopes: [...getGoogleCapability(capability).scopes],
  id: IDS.account,
  ownerUserId: IDS.user,
})

const mailboxPrisma = (options: {
  access?: boolean
  connections?: typeof sharedConnection[]
  role?: string
  teamMember?: boolean
  visibleTeamIds?: string[]
} = {}) =>
  ({
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agent: { findFirst: async () => ({ systemManaged: false }) },
    mailboxConnection: {
      findMany: async () => options.access === false ? [] : options.connections ?? [sharedConnection],
    },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null, role: options.role ?? 'member' }),
    },
    teamMember: {
      findFirst: async (args: { where: { teamId: string } }) =>
        options.teamMember === false || (options.visibleTeamIds
          && !options.visibleTeamIds.includes(args.where.teamId))
          ? null
          : { id: 'membership' },
    },
  }) as unknown as PrismaClient

test('mail presentation refuses a shared mailbox without a live team entitlement', async () => {
  await assert.rejects(
    resolveConnectedMailPresentationAccess(mailboxPrisma({ teamMember: false }), {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'account',
      organizationId: IDS.organization,
      source: 'mailbox',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})

test('mail presentation does not let an organization admin bypass live team membership', async () => {
  await assert.rejects(
    resolveConnectedMailPresentationAccess(mailboxPrisma({ role: 'admin', teamMember: false }), {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'account',
      organizationId: IDS.organization,
      source: 'mailbox',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})

test('mail presentation still requires the per-connection access row', async () => {
  await assert.rejects(
    resolveConnectedMailPresentationAccess(mailboxPrisma({ access: false }), {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'account',
      organizationId: IDS.organization,
      source: 'mailbox',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})

test('mail presentation ambiguity excludes other teams even when the viewer belongs to both', async () => {
  const visibleOne = { ...sharedConnection, id: 'visible-1', label: 'Support', teamId: IDS.team }
  const visibleTwo = { ...sharedConnection, id: 'visible-2', label: 'Sales', teamId: IDS.team }
  const hidden = { ...sharedConnection, id: 'secret-finance', label: 'Secret finance', teamId: 'team-3' }
  await assert.rejects(
    resolveConnectedMailPresentationAccess(mailboxPrisma({
      connections: [visibleOne, visibleTwo, hidden],
      visibleTeamIds: [IDS.team, 'team-3'],
    }), {
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'account',
      organizationId: IDS.organization,
      source: 'mailbox',
      teamId: IDS.team,
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /Support \(visible-1\).*Sales \(visible-2\)/)
      assert.doesNotMatch(error.message, /Secret finance|secret-finance/)
      return true
    },
  )
})

test('a named shared mailbox from another team cannot acquire a compose doorway', async () => {
  const otherTeam = { ...sharedConnection, teamId: 'another-team' }
  await assert.rejects(resolveConnectedMailPresentationAccess(mailboxPrisma({ connections: [otherTeam] }), {
    accountId: IDS.account, agentId: IDS.agent, effectiveUserId: IDS.user, mode: 'compose',
    organizationId: IDS.organization, source: 'mailbox', teamId: IDS.team,
  }), error => error instanceof ConnectedMailPresentationError)
})

test('an entitled private owner mailbox remains reachable under its user scope in the selected team', async () => {
  const personal = { ...sharedConnection, ownerUserId: IDS.user, teamId: null }
  const access = await resolveConnectedMailPresentationAccess(mailboxPrisma({
    connections: [personal] as unknown as typeof sharedConnection[],
  }), { accountId: IDS.account, agentId: IDS.agent, effectiveUserId: IDS.user, mode: 'compose',
    organizationId: IDS.organization, source: 'mailbox', teamId: IDS.team })
  assert.deepEqual(access.basis, { scopeId: IDS.user, scopeType: 'user' })
})

test('mail presentation refuses a personal mailbox after its owner loses live membership', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: IDS.team }) },
    agent: { findFirst: async () => ({ systemManaged: false }) },
    mailboxConnection: {
      findMany: async () => [{
        ...sharedConnection,
        ownerUserId: IDS.user,
        teamId: null,
      }],
    },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: new Date(), role: 'member' }),
    },
  } as unknown as PrismaClient
  await assert.rejects(
    resolveConnectedMailPresentationAccess(prisma, {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'account',
      organizationId: IDS.organization,
      source: 'mailbox',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})

test('mail presentation proves that the current user owns the Google connection', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: IDS.team }) },
    commsConnection: {
      findFirst: async () => gmailConnection('gmail.read'),
    },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null, role: 'member' }),
    },
  } as unknown as PrismaClient
  const access = await resolveConnectedMailPresentationAccess(prisma, {
    accountId: IDS.account,
    agentId: IDS.agent,
    effectiveUserId: IDS.user,
    mode: 'account',
    organizationId: IDS.organization,
    source: 'gmail',
    teamId: IDS.team,
  })
  assert.deepEqual(access.basis, { scopeId: IDS.user, scopeType: 'user' })
})

test('mail presentation binds a Gmail compose doorway to the current owner draft', async () => {
  const calls: unknown[] = []
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: IDS.team }) },
    commsConnection: { findFirst: async () => gmailConnection('gmail.compose') },
    gmailDraftAction: { findFirst: async (args: unknown) => { calls.push(args); return null } },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
  } as unknown as PrismaClient
  await assert.rejects(
    resolveConnectedMailPresentationAccess(prisma, {
      accountId: IDS.account,
      agentId: IDS.agent,
      draftId: '00000000-0000-4000-8000-000000000006',
    effectiveUserId: IDS.user,
      mode: 'compose',
      organizationId: IDS.organization,
      source: 'gmail',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
  assert.match(JSON.stringify(calls[0]), new RegExp(`"connectionId":"${IDS.account}"`))
  assert.match(JSON.stringify(calls[0]), new RegExp(`"ownerUserId":"${IDS.user}"`))
})

test('a Gmail account or thread doorway requires the Gmail read capability', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: IDS.team }) },
    commsConnection: { findFirst: async () => gmailConnection('gmail.compose') },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
  } as unknown as PrismaClient
  await assert.rejects(
    resolveConnectedMailPresentationAccess(prisma, {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'thread',
      organizationId: IDS.organization,
      source: 'gmail',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})

test('a Gmail compose doorway requires an enabled Gmail compose capability', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    teamMember: { findFirst: async () => ({ teamId: IDS.team }) },
    commsConnection: {
      findFirst: async () => ({
        ...gmailConnection('gmail.compose'),
        disabledCapabilities: ['gmail.compose'],
      }),
    },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
  } as unknown as PrismaClient
  await assert.rejects(
    resolveConnectedMailPresentationAccess(prisma, {
      accountId: IDS.account,
      agentId: IDS.agent,
      effectiveUserId: IDS.user,
      mode: 'compose',
      organizationId: IDS.organization,
      source: 'gmail',
      teamId: IDS.team,
    }),
    (error: unknown) => error instanceof ConnectedMailPresentationError,
  )
})
