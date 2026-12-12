import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { projectFirstPartyTools } from '@nessie/mcp-manage'
import type { PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'

import { buildMcpToolset } from '../src/run/mcp-toolset.js'

/**
 * A first-party connector call in a real run against Postgres: the tools the
 * projection wrote are the run's, a call runs in-process and is counted, and
 * a 401 from the provider stops the run's routine and offers the reconnect
 * card through the same rejected-credential recovery a remote connector uses.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const XERO_AUTH = {
  method: 'oauth2',
  authorizationUrl: 'https://login.xero.com/identity/connect/authorize',
  tokenUrl: 'https://identity.xero.com/connect/token',
  scopes: ['offline_access', 'accounting.invoices'],
  resourceIndicator: false,
  clientSource: 'operator_or_instance',
}
const TENANT = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293'

dbTest('a 401 from a first-party handler pauses its routine through the rejected-credential recovery', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `xero-recovery-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Books', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Finance', projectId: project.id } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@xero-recovery.test`, displayName: 'Owner' } })
  const channel = await prisma.channel.create({ data: { label: 'Bookkeeping', slug: randomUUID(),
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'CFO', organizationId: organization.id, agentKind: 'shared' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  const trigger = await prisma.agentTrigger.create({ data: {
    agentId: agent.id, type: 'manual', enabled: true, status: 'active',
    targetChannelId: channel.id, targetThreadId: thread.id, description: 'Catch up the bills',
    config: { prompt: 'Catch up the bills', launchOrigin: {
      userId: user.id, organizationId: organization.id, teamId: team.id, projectId: project.id,
    } },
  } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, triggerId: trigger.id,
    status: 'completed' } })
  const catalog = await prisma.mcpCatalogEntry.create({ data: { name: `xero-${randomUUID()}`, label: 'Xero',
    description: 'The books', protocol: 'http', authMethod: 'oauth2', authConfig: XERO_AUTH,
    defaultTransportConfig: { transport: 'first_party', provider: 'xero' }, createdBy: user.id,
    organizationId: organization.id, status: 'published', visibility: 'public', moderationState: 'approved' } })
  const credentialRef = `secret_${randomUUID()}`
  const instance = await prisma.mcpServerInstance.create({ data: { catalogEntryId: catalog.id,
    organizationId: organization.id, scopeType: 'user', scopeId: user.id, installedBy: user.id,
    lifecycleState: 'active', credentialRef, transportConfig: { tenant: { id: TENANT, name: 'Demo Company (UK)' } } } })
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}
      OR payload->>'triggerId' = ${trigger.id}`
    await prisma.agentAppConnectionRequest.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agentTriggerDelivery.deleteMany({ where: { triggerId: trigger.id } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.agentTrigger.deleteMany({ where: { id: trigger.id } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })

  await projectFirstPartyTools(prisma, { organizationId: organization.id, source: { provider: 'xero' },
    instance: { id: instance.id, scopeType: 'user', scopeId: user.id } })

  const answers = [
    { status: 200, json: { Organisations: [{ Name: 'Demo Company (UK)' }] } },
    { status: 401, json: { Title: 'Unauthorized', Detail: 'AuthenticationUnsuccessful' } },
  ]
  const seen: string[] = []
  const fetchImpl: PinnedFetch = async (url) => {
    const answer = answers[seen.length] ?? answers[1]!
    seen.push(url.toString())
    return new Response(JSON.stringify(answer.json), { status: answer.status,
      headers: { 'content-type': 'application/json' } })
  }
  const actorContext = {
    actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
  } as unknown as AuthorizedActionContext
  const toolset = await buildMcpToolset(prisma, organization.id, null, actorContext,
    { agentId: agent.id, agentKind: 'shared', channelId: channel.id },
    { organizationId: organization.id, actorId: user.id, agentId: agent.id, runId: run.id },
    {
      recovery: { triggerId: trigger.id, threadId: thread.id, runId: run.id },
      secretResolver: { resolve: async (ref) => (ref === credentialRef ? 'xero-access-token' : null) },
      firstParty: { http: { fetchImpl, resolveHost: async () => ['93.184.216.34'], sleep: async () => undefined } },
    })
  assert.equal(toolset.entries.length, 10, 'the person\'s own connection reaches the agent they asked')

  const read = await toolset.dispatch('mcp_organisation_get', {}, 'call-1')
  assert.equal(read.success, true)
  const rejected = await toolset.dispatch('mcp_organisation_get', {}, 'call-2')
  assert.equal(rejected.success, false)
  assert.match(rejected.output, /This app rejected its sign-in\. A recovery card was offered/)
  assert.deepEqual(seen, Array(2).fill('https://api.xero.com/api.xro/2.0/Organisation'))

  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
  assert.equal(stopped.status, 'needs_reauthorization')
  assert.equal(stopped.enabled, false)
  assert.equal(await prisma.operationReceipt.count({
    where: { scopeKind: 'mcp_credential_failure', scopeId: instance.id, operationKey: credentialRef },
  }), 1)
  const offers = await prisma.agentAppConnectionRequest.findMany({ where: { organizationId: organization.id } })
  assert.equal(offers.length, 1)
  assert.equal(offers[0]?.recoveryCredentialRef, credentialRef)
  assert.equal(offers[0]?.requestedByUserId, user.id)
  const usage = await prisma.connectorUsageEvent.findMany({ where: { connectorId: instance.id },
    orderBy: { occurredAt: 'asc' } })
  assert.deepEqual(usage.map((event) => [event.operation, event.success]),
    [['organisation_get', true], ['organisation_get', false]])
})
