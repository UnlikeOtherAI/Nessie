import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  consumeActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { CommsSourceAuthorityError } from '@nessie/team-admin'

import type { McpToolContext } from '../src/mcp/tool-context.js'
import { clientsChannelAgentTools } from '../src/mcp/tools/clients-channel-agents.js'
import { clientsChannelTools } from '../src/mcp/tools/clients-channels.js'
import { authorizeManualMailboxRefresh, enrollClientsChannel } from '../src/services/comms/channels.js'

/*
 * A paired program's Clients channel changes in a UOA organisation. The MCP
 * actor is rebuilt for the selected team (`admitAgentTeam`) through the schema,
 * which drops the person's prepared authority the browser request carries. A
 * change that saves who authorized it — the channel's monitor, an agent's
 * grantor — then read as revoked and answered "Channel or service not found".
 */

const organizationId = randomUUID()
const teamId = randomUUID()
const userId = randomUUID()
const endpointId = randomUUID()
const mailboxId = randomUUID()

/** The selected-team actor exactly as `admitAgentTeam` returns it: parsed, so it carries no prepared proof. */
const teamActor = (): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId, teamId },
  actionContext: { requestId: 'mcp-call', agentCredentialId: randomUUID(), uoaTeamRoles: { 'uoa-team': 'member' },
    uoaIdentity: { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1,
      assuranceCredentialId: randomUUID() } },
})

const admission = () => {
  const counts = { prepared: 0, consumed: 0 }
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId, userId, organizationRole: 'member',
      teamIds: [teamId], teamRoles: { 'uoa-team': 'member' } } }
  const humanAuthority = Object.assign(async () => allowed, {
    prepare: async () => { counts.prepared++; return { decision: allowed, receipt: {} as HumanAuthorityReceipt } },
    consume: async () => { counts.consumed++; return allowed },
  }) as HumanAuthorityAdmission
  return { counts, humanAuthority }
}

test('Sync now rechecks the signed-in manager in the selected team for each mailbox read', async () => {
  const actor = teamActor()
  const endpoint = { organizationId, teamId, status: 'active', grantRequired: true, audience: null,
    monitorUserId: randomUUID(), gmailConnection: null, gmailProviderAccountId: null,
    mailboxConnection: { status: 'active', teamId }, grants: [{ id: randomUUID() }] }
  const prisma = { commsEndpoint: { findUnique: async ({ where, select }: {
    where: { id: string }; select: { grants: { where: unknown } }
  }) => {
    assert.equal(where.id, endpointId)
    assert.deepEqual(select.grants.where, { userId, role: 'manager' })
    return endpoint
  } } } as unknown as PrismaClient
  const { humanAuthority } = admission()
  let reads = 0
  const verify: HumanAuthorityAdmission = Object.assign(async (scope: Parameters<HumanAuthorityAdmission>[0]) => {
    assert.deepEqual(scope, { organizationId, teamId, userId, uoaIdentity: actor.actionContext.uoaIdentity })
    if (++reads === 1) return humanAuthority(scope)
    if (reads === 2) return { status: 'unavailable' as const }
    return { status: 'denied' as const, interactionRequired: true }
  }, { prepare: humanAuthority.prepare, consume: humanAuthority.consume })
  const refresh = () => authorizeManualMailboxRefresh({ prisma, humanAuthority: verify }, actor, endpointId)
  assert.equal(await refresh(), 'allowed')
  assert.equal(await refresh(), 'unavailable')
  assert.equal(await refresh(), 'denied')
  endpoint.teamId = endpoint.mailboxConnection.teamId = randomUUID()
  assert.equal(await refresh(), 'denied')
  endpoint.teamId = endpoint.mailboxConnection.teamId = teamId
  endpoint.grants = []
  assert.equal(await refresh(), 'denied')
  assert.equal(reads, 3)
})

/** Just the rows `enrollClientsChannel` reads and writes for a verified Clients-only mailbox. */
const mailboxDb = () => {
  const endpoints: Record<string, unknown>[] = []
  const organization = { findUnique: async () => ({ externalOrgId: 'uoa-org' }) }
  const tx = {
    $executeRaw: async () => 1,
    organization,
    commsEndpoint: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        endpoints.push(data)
        return { id: endpointId }
      },
    },
    commsActivity: { create: async () => ({}) },
  }
  const prisma = {
    organization,
    team: { findFirst: async () => ({ id: teamId }) },
    mailboxConnection: { findFirst: async () => ({ id: mailboxId, teamId, label: 'Sales', address: 'sales@example.test',
      clientsOnly: true, status: 'active', lastVerifiedAt: new Date() }) },
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient
  return { prisma, endpoints }
}

const contextOf = (prisma: PrismaClient, humanAuthority: HumanAuthorityAdmission,
  clients: McpToolContext['clients'] = {} as McpToolContext['clients']) => ({
  actorContext: teamActor(), humanAuthority, prisma, clients,
  scopes: ['clients_read', 'clients_write'],
}) as unknown as McpToolContext

const tool = (tools: ReturnType<typeof clientsChannelTools>, name: string) => {
  const found = tools.find(entry => entry.name === name)
  assert.ok(found, name)
  return found
}

test('adding an email channel through MCP saves the person as its monitor in a UOA organisation', async () => {
  const { prisma, endpoints } = mailboxDb()
  // The cause: without the person's prepared authority the monitor cannot be saved.
  await assert.rejects(enrollClientsChannel(prisma, teamActor(), { mailboxConnectionId: mailboxId }),
    (error: unknown) => error instanceof CommsSourceAuthorityError && error.status === 'denied')
  assert.equal(endpoints.length, 0)

  const { counts, humanAuthority } = admission()
  const result = await tool(clientsChannelTools(), 'nessie_clients_channel_email_add')
    .run(contextOf(prisma, humanAuthority), { mailboxConnectionId: mailboxId })
  assert.deepEqual(result, { id: endpointId })
  assert.equal(counts.prepared, 1)
  assert.equal(counts.consumed, 1)
  assert.equal(endpoints.length, 1)
  assert.equal(endpoints[0]!.monitorUserId, userId)
  const origin = AuthorizedActionContextSchema.parse(endpoints[0]!.monitorAuthorizationOrigin)
  assert.equal(origin.actor.actorId, userId)
  assert.equal(origin.actionContext.uoaIdentity?.subject, 'uoa-person')
})

test('a refused or unverifiable person adds no email channel', async () => {
  for (const status of ['denied', 'unavailable'] as const) {
    const { prisma, endpoints } = mailboxDb()
    const decision = status === 'denied' ? { status, interactionRequired: true } : { status }
    const humanAuthority = Object.assign(async () => decision, {
      prepare: async () => ({ decision }), consume: async () => { throw new Error('no receipt') },
    }) as HumanAuthorityAdmission
    const result = await tool(clientsChannelTools(), 'nessie_clients_channel_email_add')
      .run(contextOf(prisma, humanAuthority), { mailboxConnectionId: mailboxId }) as { code: string }
    assert.equal(result.code, status === 'denied' ? 'NOT_IN_CLIENTS' : 'AUTHORIZATION_UNAVAILABLE')
    assert.equal(endpoints.length, 0)
  }
})

test('channel agent changes run with the person’s prepared authority; reads do not ask for it', async () => {
  const { counts, humanAuthority } = admission()
  const seen: Array<{ operation: string; status: string }> = []
  const record = (operation: string) => async (actor: AuthorizedActionContext) => {
    const decision = await consumeActorHumanAuthority({} as PrismaClient, actor)
    seen.push({ operation, status: decision.status })
    return { operation }
  }
  const endpointAgents = {
    set: (actor: AuthorizedActionContext) => record('set')(actor),
    remove: (actor: AuthorizedActionContext) => record('remove')(actor),
    list: (actor: AuthorizedActionContext) => record('list')(actor),
  }
  const context = contextOf({} as PrismaClient, humanAuthority,
    { endpointAgents } as unknown as McpToolContext['clients'])
  const tools = clientsChannelAgentTools()
  const agentId = randomUUID()
  await tool(tools, 'nessie_clients_channel_agent_set').run(context, {
    action: 'set', endpointId, agentId, mode: 'draft',
  })
  await tool(tools, 'nessie_clients_channel_agent_set').run(context, { action: 'remove', endpointId, agentId })
  await tool(tools, 'nessie_clients_channel_agents_get').run(context, { endpointId })
  assert.deepEqual(seen, [
    { operation: 'set', status: 'allowed' },
    { operation: 'remove', status: 'allowed' },
    { operation: 'list', status: 'expired' },
  ])
  assert.equal(counts.prepared, 2, 'only the two changes prepare the person’s authority')
})
