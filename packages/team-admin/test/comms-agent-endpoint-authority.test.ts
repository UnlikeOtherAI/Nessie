import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'

import { prepareCommsAgentEndpointAuthority } from '../src/comms-agent-endpoint-authority.js'

type Provider = 'sms' | 'email' | 'facebook'
type State = {
  provider: Provider
  teamId: string
  status: 'active' | 'disconnected'
  grantorUserId: string
  managerGrant: boolean
  monitorGrant: boolean
  managerMember: boolean
  monitorMember: boolean
  managerTeam: boolean
  monitorTeam: boolean
  agentPresent: boolean
  mailboxActive: boolean
}

const input = { endpointId: 'endpoint', organizationId: 'organization', teamId: 'team', agentId: 'agent' }
const manager = 'manager'
const monitor = 'monitor'

const fixture = (provider: Provider) => {
  const state: State = {
    provider, teamId: 'team', status: 'active', grantorUserId: manager,
    managerGrant: true, monitorGrant: true, managerMember: true, monitorMember: true,
    managerTeam: true, monitorTeam: true, agentPresent: true, mailboxActive: true,
  }
  const active = (userId: string) => userId === manager ? state.managerMember
    : userId === monitor && state.monitorMember
  const granted = (userId: string) => userId === manager ? state.managerGrant
    : userId === monitor && state.monitorGrant
  const teamMember = (userId: string) => userId === manager ? state.managerTeam
    : userId === monitor && state.monitorTeam
  const client = {
    commsEndpoint: {
      findUnique: async ({ select }: { select: Record<string, unknown> }) => {
        const endpoint = {
          organizationId: 'organization', teamId: state.teamId, provider: state.provider,
          status: state.status, monitorUserId: monitor,
        }
        if (!select.grants) return endpoint
        const selected = (select.grants as { where: { userId: string | { in: string[] } } }).where.userId
        const users = typeof selected === 'string' ? [selected] : selected.in
        return { ...endpoint, mailboxConnection: {
          teamId: state.teamId, status: state.mailboxActive ? 'active' : 'disconnected',
        }, grants: users.filter(granted).map(userId => ({ id: 'grant', userId })) }
      },
      findFirst: async () => state.provider === 'sms' ? { teamId: state.teamId } : null,
    },
    commsEndpointAgentAccess: {
      findUnique: async () => state.agentPresent ? {
        agentId: 'agent', mode: 'auto', grantedByUserId: state.grantorUserId,
      } : null,
    },
    agent: { findUnique: async () => state.agentPresent ? {
      organizationId: 'organization', teamId: state.teamId, visibility: 'team',
      agentKind: 'shared', systemManaged: false, deletedAt: null, executionMode: 'inference',
    } : null },
    commsEndpointGrant: { findUnique: async ({ where }: { where: {
      endpointId_userId: { userId: string }
    } }) => granted(where.endpointId_userId.userId) ? { role: 'manager' } : null },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async ({ where }: { where: { userId: string } }) => active(where.userId)
        ? { id: 'membership', role: 'admin' } : null,
      findUnique: async ({ where }: { where: { organizationId_userId: { userId: string } } }) =>
        active(where.organizationId_userId.userId) ? { role: 'admin', deactivatedAt: null } : null,
      count: async ({ where }: { where: { userId: string } }) => Number(active(where.userId)),
    },
    teamMember: {
      findFirst: async ({ where }: { where: { userId: string } }) => teamMember(where.userId)
        ? { role: 'admin' } : null,
      findUnique: async ({ where }: { where: { teamId_userId: { userId: string } } }) =>
        teamMember(where.teamId_userId.userId) ? { id: 'team-member' } : null,
    },
  }
  return { state, prisma: client as unknown as PrismaClient, tx: client as unknown as Prisma.TransactionClient }
}

test('SMS checks the manager grant and local team standing after preparation', async () => {
  const { state, prisma, tx } = fixture('sms')
  const check = await prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false })
  assert.equal(await check(tx), true)
  state.managerTeam = false
  assert.equal(await check(tx), false)
  state.managerTeam = true
  state.managerGrant = false
  assert.equal(await check(tx), false)
})

test('email checks the named monitor and connected mailbox after preparation', async () => {
  const { state, prisma, tx } = fixture('email')
  const check = await prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false })
  assert.equal(await check(tx), true)
  state.monitorGrant = false
  assert.equal(await check(tx), false)
  state.monitorGrant = true
  state.mailboxActive = false
  assert.equal(await check(tx), false)
})

test('social standing refuses a changed grantor, revoked grant and wrong team', async () => {
  const { state, prisma, tx } = fixture('facebook')
  const check = await prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false })
  assert.equal(await check(tx), true)
  state.grantorUserId = 'other-manager'
  assert.equal(await check(tx), false)
  state.grantorUserId = manager
  state.managerGrant = false
  assert.equal(await check(tx), false)
  state.managerGrant = true
  state.teamId = 'other-team'
  assert.equal(await check(tx), false)
})

test('preparation refuses a different team and a missing agent role', async () => {
  const { state, prisma, tx } = fixture('sms')
  state.teamId = 'other-team'
  assert.equal(await (await prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false }))(tx), false)
  state.teamId = 'team'
  state.agentPresent = false
  assert.equal(await (await prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false }))(tx), false)
})

test('a missing local manager membership cannot prepare an SMS authority', async () => {
  const { state, prisma } = fixture('sms')
  state.managerMember = false
  await assert.rejects(prepareCommsAgentEndpointAuthority(prisma, input, { uoaConfigured: false }),
    /Clients source authority denied/)
})
