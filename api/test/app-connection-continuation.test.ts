import { firstPartyToolDescriptors, firstPartyToolClass } from '@nessie/mcp-manage'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { McpFirstPartyProvider } from '@nessie/schemas'
import { settleAppConnectionRequest } from '../src/services/app-connection-continuation.js'
import { cleanupWaitingCard, prismaForRaces, seedWaitingCard } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const seedRequest = async (prisma: PrismaClient, expired = false) => {
  const seed = await seedWaitingCard(prisma)
  const request = await prisma.agentAppConnectionRequest.create({ data: {
    id: randomUUID(), organizationId: seed.organization.id, threadId: seed.thread.id,
    messageId: seed.cardMessage.id, originRunId: seed.run.id, originTriggerMessageId: seed.trigger.id,
    agentId: seed.agent.id, requestedByUserId: seed.user.id, candidateCatalogEntryIds: ['00000000-0000-4000-8000-000000000001'],
    consentSnapshot: { agent: { id: seed.agent.id, name: seed.agent.name }, candidates: [{
      catalogEntryId: '00000000-0000-4000-8000-000000000001', authMethod: 'oauth2', capabilityCount: 1,
      displayName: 'Xero', iconUrl: null, shortDescription: 'Draft bookkeeping', trustLevel: 'verified',
    }], scope: { label: 'Only you', scopeId: seed.user.id, scopeType: 'user' } }, status: expired ? 'offered' : 'failed', failureCode: 'oauth_access_denied',
    offerCooldownUntil: new Date(),
    expiresAt: new Date(Date.now() + (expired ? -60_000 : 60_000)),
    resumeState: {
      wait: true, actorContext: seed.actorContext, interactive: true, messageId: seed.trigger.id,
    } as never,
  } })
  return { seed, request }
}

databaseTest('a durable needs-client request keeps its waiting run parked', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await prisma.agentAppConnectionRequest.update({
    where: { id: request.id }, data: { status: 'needs_client', failureCode: null },
  })
  await settleAppConnectionRequest(prisma, request.id)
  const persisted = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
  assert.equal(persisted.status, 'needs_client')
  assert.equal(persisted.continuationRunId, null)
})

databaseTest('OAuth probe settlement waits for its callback and keeps its specific failure', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    organizationId: seed.organization.id, name: `probe-${request.id}`, label: 'Probe app', description: '',
    protocol: 'http', authMethod: 'oauth2', authConfig: { method: 'oauth2' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' }, createdBy: seed.user.id,
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.user.id,
    installedBy: seed.user.id, lifecycleState: 'error', transportConfig: {},
  } })
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: {
    status: 'connecting', failureCode: null, connectionBackend: 'mcp', mcpInstanceId: instance.id,
  } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status,
    'connecting', 'a sweep settled the failed probe before its OAuth callback')
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: {
    status: 'failed', failureCode: 'oauth_probe_failed',
  } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).failureCode,
    'oauth_probe_failed')
})

databaseTest('a failed non-OAuth probe still settles as a generic connection failure', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    organizationId: seed.organization.id, name: `probe-${request.id}`, label: 'Probe app', description: '',
    protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' }, createdBy: seed.user.id,
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.user.id,
    installedBy: seed.user.id, lifecycleState: 'error', transportConfig: {},
  } })
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: {
    status: 'connecting', failureCode: null, connectionBackend: 'mcp', mcpInstanceId: instance.id,
  } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).failureCode,
    'CONNECTION_FAILED')
})

databaseTest('racing failed callbacks resume one parked request and consume one checkpoint', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  let reached = 0
  let release: () => void = () => undefined
  const barrier = new Promise<void>((resolve) => { release = resolve })
  const racing = new Proxy(prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property)
    return async (action: Parameters<PrismaClient['$transaction']>[0]) => {
      reached += 1
      if (reached === 2) release()
      await barrier
      return target.$transaction(action as never)
    }
  } })
  await Promise.all([settleAppConnectionRequest(racing, request.id), settleAppConnectionRequest(racing, request.id)])
  assert.equal(reached, 2)
  const saved = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
  assert.ok(saved.continuationRunId)
  assert.match((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })).note,
    /Connection result:.*oauth_access_denied/)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })).consumedByRunId,
    saved.continuationRunId)
})

databaseTest('completion before suspension remains recoverable on the next maintenance sweep', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await prisma.run.update({ where: { id: seed.run.id }, data: { status: 'running' } })
  await settleAppConnectionRequest(prisma, request.id)
  const untouched = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
  assert.equal(untouched.continuationRunId, null)
  await prisma.run.update({ where: { id: seed.run.id }, data: { status: 'waiting_input' } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
})

databaseTest('an expired app request ends its parked run and never starts a continuation', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma, true)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await settleAppConnectionRequest(prisma, request.id, { prisma,
    buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes,
    realtimeHub: { publishWs: async () => undefined } as never,
  })
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'failed')
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status, 'expired')
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
})

databaseTest('usable Xero grants read and draft only to its requesting agent', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    organizationId: seed.organization.id, name: `xero-${request.id}`, label: 'Xero', description: '',
    protocol: 'http', authMethod: 'oauth2', authConfig: { method: 'oauth2' },
    defaultTransportConfig: { transport: 'first_party', provider: 'xero' }, createdBy: seed.user.id,
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.user.id,
    installedBy: seed.user.id, lifecycleState: 'active', requiresExplicitToolGrant: true,
    transportConfig: { tenant: { id: '00000000-0000-4000-8000-00000000000f', name: 'Demo Company' } },
  } })
  const descriptors = firstPartyToolDescriptors({ provider: 'xero' })
  const tools = await Promise.all(descriptors.map((descriptor) => prisma.toolRegistryEntry.create({
    data: { organizationId: seed.organization.id, scopeKey: instance.id, toolId: `mcp:${instance.id}:${descriptor.name}`,
      mcpInstanceId: instance.id, label: descriptor.name, description: descriptor.description ?? '',
      overview: descriptor.name, inputSchema: descriptor.inputSchema as never, handlerKind: 'mcp',
      source: 'mcp_remote', transport: 'mcp', transportConfig: { toolName: descriptor.name },
      metadata: { firstParty: firstPartyToolClass({ provider: 'xero' }, descriptor), requiresExplicitGrant: true },
    },
  })))
  const forbidden = await prisma.toolRegistryEntry.create({ data: {
    organizationId: seed.organization.id, scopeKey: instance.id, toolId: `mcp:${instance.id}:execute`,
    mcpInstanceId: instance.id, label: 'execute', description: 'execute', overview: 'execute', handlerKind: 'mcp',
    source: 'mcp_remote', transport: 'mcp', transportConfig: { toolName: 'execute' },
    metadata: { firstParty: { provider: 'xero', effect: 'execute' } },
  } })
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: {
    status: 'awaiting_grant', mcpInstanceId: instance.id, connectionBackend: 'mcp', failureCode: null,
  } })
  await settleAppConnectionRequest(prisma, request.id)
  const grants = await prisma.toolGrant.findMany({ where: { toolId: { in: tools.map((tool) => tool.id) } } })
  assert.deepEqual(grants.map((grant) => grant.toolId).sort(), tools.map((tool) => tool.id).sort())
  assert.equal(await prisma.toolGrant.count({ where: { toolId: forbidden.id } }), 0)
  assert.ok(grants.every((grant) => grant.agentId === seed.agent.id && grant.state === 'allowed'))
  assert.match((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: seed.run.id } })).note, /Demo Company/)
})

for (const provider of ['odoo', 'google-analytics'] as const satisfies readonly McpFirstPartyProvider[]) {
  databaseTest(`${provider} setup preserves a person's explicit denials and stays parked`, async (t) => {
    const prisma = prismaForRaces()
    const { seed, request } = await seedRequest(prisma)
    t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
    const catalog = await prisma.mcpCatalogEntry.create({ data: {
      organizationId: seed.organization.id, name: `${provider}-${request.id}`, label: provider, description: '',
      protocol: 'http', authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
      defaultTransportConfig: { transport: 'first_party', provider }, createdBy: seed.user.id,
      moderationState: 'approved',
    } })
    const instance = await prisma.mcpServerInstance.create({ data: {
      catalogEntryId: catalog.id, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.user.id,
      installedBy: seed.user.id, lifecycleState: 'active', requiresExplicitToolGrant: true, transportConfig: {},
    } })
    const descriptor = firstPartyToolDescriptors({ provider })[0]
    const tool = await prisma.toolRegistryEntry.create({ data: {
      organizationId: seed.organization.id, scopeKey: instance.id, toolId: `mcp:${instance.id}:${descriptor.name}`,
      mcpInstanceId: instance.id, label: descriptor.name, description: descriptor.description ?? '',
      overview: descriptor.name, inputSchema: descriptor.inputSchema as never, handlerKind: 'mcp',
      source: 'mcp_remote', transport: 'mcp', transportConfig: { toolName: descriptor.name },
      metadata: { firstParty: firstPartyToolClass({ provider }, descriptor), requiresExplicitGrant: true },
    } })
    await prisma.agent.update({ where: { id: seed.agent.id }, data: { toolPolicy: { [tool.id]: false } } })
    await prisma.toolGrant.create({ data: {
      agentId: seed.agent.id, toolId: tool.id, source: 'agent_override',
      state: 'denied', config: { reason: 'synthetic explicit denial' },
    } })
    await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: {
      status: 'awaiting_grant', failureCode: null, connectionBackend: 'mcp', mcpInstanceId: instance.id,
      selectedCatalogEntryId: catalog.id, candidateCatalogEntryIds: [catalog.id],
      consentSnapshot: { agent: { id: seed.agent.id, name: seed.agent.name }, candidates: [{
        catalogEntryId: catalog.id, authMethod: 'api_key', capabilityCount: 1,
        displayName: provider, iconUrl: null, shortDescription: 'Read synthetic records', trustLevel: 'nessie',
      }], scope: { label: 'Only you', scopeId: seed.user.id, scopeType: 'user' } },
    } })
    await settleAppConnectionRequest(prisma, request.id)
    assert.deepEqual((await prisma.agent.findUniqueOrThrow({ where: { id: seed.agent.id } })).toolPolicy,
      { [tool.id]: false })
    const grant = await prisma.toolGrant.findFirstOrThrow({ where: { agentId: seed.agent.id, toolId: tool.id } })
    assert.equal(grant.state, 'denied')
    const pending = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
    assert.equal(pending.continuationRunId, null)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input')
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
    // Also revoke after the first ready presenter read, before the locked
    // completion read. A stale ready result cannot resume the run.
    await prisma.agent.update({ where: { id: seed.agent.id }, data: { toolPolicy: {} } })
    const racing = new Proxy(prisma, { get(target, property) {
      if (property !== '$transaction') return Reflect.get(target, property)
      return async (action: Parameters<PrismaClient['$transaction']>[0]) => {
        await prisma.agent.update({ where: { id: seed.agent.id }, data: { toolPolicy: { [tool.id]: false } } })
        return target.$transaction(action as never)
      }
    } })
    await settleAppConnectionRequest(racing, request.id)
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
    const stillPending = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
    assert.equal(stillPending.continuationRunId, null)
  })
}

databaseTest('a callback cannot resume under a different person from the card owner', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: { resumeState: {
    wait: true, interactive: true, messageId: seed.trigger.id,
    actorContext: { ...seed.actorContext, actor: { ...seed.actorContext.actor, actorId: randomUUID() } },
  } as never } })
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input')
})

databaseTest('a cancellation committed after the callback read prevents continuation', async (t) => {
  const prisma = prismaForRaces()
  const { seed, request } = await seedRequest(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  let entered: () => void = () => undefined
  let release: () => void = () => undefined
  const ready = new Promise<void>((resolve) => { entered = resolve })
  const barrier = new Promise<void>((resolve) => { release = resolve })
  const delayed = new Proxy(prisma, { get(target, property) {
    if (property !== '$transaction') return Reflect.get(target, property)
    return async (action: Parameters<PrismaClient['$transaction']>[0]) => {
      entered()
      await barrier
      return target.$transaction(action as never)
    }
  } })
  const settling = settleAppConnectionRequest(delayed, request.id)
  await ready
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: { status: 'cancelled' } })
  release()
  await settling
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status, 'cancelled')
})
