import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { HumanAuthorityAdmission, HumanAuthorityReceipt } from '@nessie/runtime'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import {
  ConnectedMailPresentationError,
  resolveConnectedMailPresentationAccess,
} from '../src/connected-mail-presentation.js'

const IDS = {
  account: '00000000-0000-4000-8000-000000000001',
  agent: '00000000-0000-4000-8000-000000000002',
  organization: '00000000-0000-4000-8000-000000000003',
  team: '00000000-0000-4000-8000-000000000004',
  user: '00000000-0000-4000-8000-000000000005',
}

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

const localMembership = (active = true) => ({
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  user: { findUnique: async () => ({ uoaSub: null }) },
  team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
  organizationMember: { findFirst: async () => active ? { id: 'member' } : null },
  teamMember: { findUnique: async () => ({ id: 'team-member' }) },
})

const mailboxPrisma = (options: {
  access?: boolean
  connections?: typeof sharedConnection[]
  role?: string
  teamMember?: boolean
  visibleTeamIds?: string[]
} = {}) =>
  ({
    ...localMembership(),
    agent: { findFirst: async () => ({ systemManaged: false }) },
    mailboxConnection: {
      findMany: async () => options.access === false ? [] : options.connections ?? [sharedConnection],
    },

    teamMember: {
      findUnique: async (args: { where: { teamId_userId: { teamId: string } } }) =>
        options.teamMember === false || (options.visibleTeamIds
          && !options.visibleTeamIds.includes(args.where.teamId_userId.teamId))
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
    agent: { findFirst: async () => ({ systemManaged: false }) },
    mailboxConnection: {
      findMany: async () => [{
        ...sharedConnection,
        ownerUserId: IDS.user,
        teamId: null,
      }],
    },
    ...localMembership(false),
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
    commsConnection: {
      findFirst: async () => gmailConnection('gmail.read'),
    },
    ...localMembership(),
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
    commsConnection: { findFirst: async () => gmailConnection('gmail.compose') },
    gmailDraftAction: { findFirst: async (args: unknown) => { calls.push(args); return null } },
    ...localMembership(),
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
    commsConnection: { findFirst: async () => gmailConnection('gmail.compose') },
    ...localMembership(),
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
    commsConnection: {
      findFirst: async () => ({
        ...gmailConnection('gmail.compose'),
        disabledCapabilities: ['gmail.compose'],
      }),
    },
    ...localMembership(),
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

test('bound mail cards use the original UOA actor and recheck both membership and agent access at posting', async () => {
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: IDS.user },
    tenant: { organizationId: IDS.organization, teamId: IDS.team }, actionContext: { requestId: 'mail-card',
      uoaIdentity: { subject: 'owner', organizationId: 'external-org', teamId: 'external-team',
        tokenVersion: 1, assuranceCredentialId: IDS.user } } })
  let member = true
  let grant = true
  const current = () => member ? { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, userId: IDS.user, organizationId: IDS.organization,
      organizationRole: 'member', teamIds: [IDS.team], teamRoles: { 'external-team': 'member' } } }
    : { status: 'denied' as const, interactionRequired: true }
  const admission = Object.assign(async () => current(), {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
      return { decision: current(), receipt: {} as HumanAuthorityReceipt }
    },
    consume: async () => current(),
  }) as HumanAuthorityAdmission
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: 'external-org' }) },
    $queryRaw: async () => [{ id: IDS.account }],
    operationReceipt: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.scopeKind, 'gmail_mailbox_agent_access')
      assert.equal(where.scopeId, IDS.account)
      assert.equal(where.operationKey, IDS.agent)
      assert.equal(where.inputHash, IDS.user)
      return grant ? { scopeId: IDS.account } : null
    } },
    commsConnection: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      assert.equal(where.ownerUserId, IDS.user)
      assert.equal(where.teamId, IDS.team)
      return gmailConnection('gmail.compose')
    } },
  } as unknown as PrismaClient
  const input = { accountId: IDS.account, agentId: IDS.agent, effectiveUserId: IDS.user,
    organizationId: IDS.organization, teamId: IDS.team, mode: 'compose' as const, source: 'gmail' as const }
  const open = () => resolveConnectedMailPresentationAccess(db, input, { actor, admission })
  await assert.rejects(resolveConnectedMailPresentationAccess(db, input), ConnectedMailPresentationError)
  const access = await open()
  await access.authorizePost(db)
  grant = false
  await assert.rejects(access.authorizePost(db), ConnectedMailPresentationError)
  await assert.rejects(open(), ConnectedMailPresentationError)
  grant = true
  member = false
  await assert.rejects(access.authorizePost(db), ConnectedMailPresentationError)
  await assert.rejects(open(), ConnectedMailPresentationError)
})
