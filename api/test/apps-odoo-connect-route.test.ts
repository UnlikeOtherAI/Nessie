import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { storeInstanceSecret } from '@nessie/mcp-manage'

import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
import { registerAppsConnectRoutes, type AppsConnectDeps } from '../src/routes/apps-connect.js'
import { settleAppConnectionRequest } from '../src/services/app-connection-continuation.js'
import { cleanupWaitingCard, prismaForRaces, seedWaitingCard } from './agent-card-waiting-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the actual Apps connect retry verifies Odoo and releases its waiting chat setup card', async (t) => {
  const prisma = prismaForRaces()
  const seed = await seedWaitingCard(prisma)
  const app = Fastify()
  const catalogId = randomUUID()
  const slug = `odoo-${catalogId}`
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  await prisma.mcpCatalogEntry.create({ data: {
    id: catalogId, organizationId: seed.organization.id, name: slug, slug, label: 'Odoo', displayName: 'Odoo', description: '',
    protocol: 'http', authMethod: 'api_key', authConfig: {
      method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ',
    }, defaultTransportConfig: { transport: 'first_party', provider: 'odoo' }, createdBy: seed.user.id,
    moderationState: 'approved', visibility: 'public', status: 'published', trustLevel: 'nessie',
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalogId, organizationId: seed.organization.id, scopeType: 'user', scopeId: seed.user.id,
    installedBy: seed.user.id, lifecycleState: 'pending_setup', requiresExplicitToolGrant: true, transportConfig: {},
  } })
  const request = await prisma.agentAppConnectionRequest.create({ data: {
    id: randomUUID(), organizationId: seed.organization.id, threadId: seed.thread.id,
    messageId: seed.cardMessage.id, originRunId: seed.run.id, originTriggerMessageId: seed.trigger.id,
    agentId: seed.agent.id, requestedByUserId: seed.user.id, candidateCatalogEntryIds: [catalogId],
    selectedCatalogEntryId: catalogId, mcpInstanceId: instance.id, connectionBackend: 'mcp',
    consentSnapshot: { agent: { id: seed.agent.id, name: seed.agent.name }, candidates: [{
      catalogEntryId: catalogId, authMethod: 'api_key', capabilityCount: 6,
      displayName: 'Odoo', iconUrl: null, shortDescription: 'Read synthetic records', trustLevel: 'nessie',
    }], scope: { label: 'Only you', scopeId: seed.user.id, scopeType: 'user' } }, status: 'needs_secret',
    offerCooldownUntil: new Date(), expiresAt: new Date(Date.now() + 60_000),
    resumeState: {
      wait: true, actorContext: seed.actorContext, interactive: true, messageId: seed.trigger.id,
    } as never,
  } })
  const secrets = new Map<string, string>()
  const secretStore = { put: async (bundle: { accessToken: string }) => {
    const ref = `secret_${randomUUID()}`
    secrets.set(ref, bundle.accessToken)
    return ref
  } }
  registerAppsConnectRoutes(app, {
    prisma, config: loadConfig({ argv: [], env: { NESSIE_API_PUBLIC_URL: 'https://nessie.example' } }),
    requireActorContext: () => seed.actorContext, rateLimiter: { guard: async () => ({ allowed: true }) },
    oauthSecretStore: secretStore, secretResolver: { resolve: async ref => secrets.get(ref) ?? null },
  } as unknown as AppsConnectDeps)
  const connect = (payload: Record<string, unknown> = { scopeType: 'user' }) =>
    app.inject({ method: 'POST', url: `/api/v1/integrations/apps/${slug}/connect`, payload })
  const waiting = await connect({ connectionId: instance.id, scopeType: 'user' })
  assert.equal(waiting.statusCode, 200, waiting.body)
  assert.deepEqual(waiting.json().data, { status: 'needs_secret', connectionId: instance.id })

  // The canonical masked form saves through the shared secret placement, then
  // verifies the exact existing connection without creating a duplicate row.
  await storeInstanceSecret(prisma, secretStore, {
    instance, userId: seed.user.id, access: { role: 'member' },
    authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
    defaultTransportConfig: { transport: 'first_party', provider: 'odoo' },
    secret: 'synthetic-odoo-key', connectionFields: { baseUrl: 'https://93.184.216.34' },
  })
  mockPinnedFetch(t)
  const sent: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    sent.push(String(url))
    return new Response(JSON.stringify({ uid: 7 }))
  })
  const verified = await app.inject({
    method: 'POST',
    url: `/api/v1/integrations/app-connections/${instance.id}/reconnect`,
    payload: { verify: true },
  })
  assert.equal(verified.statusCode, 200, verified.body)
  assert.deepEqual(verified.json().data, { status: 'connected', connectionId: instance.id })
  assert.deepEqual(sent, ['https://93.184.216.34/json/2/res.users/context_get'])
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status,
    'awaiting_grant')
  assert.equal(await prisma.mcpServerInstance.count({ where: {
    organizationId: seed.organization.id, catalogEntryId: catalogId,
  } }), 1)
  await settleAppConnectionRequest(prisma, request.id)
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status, 'ready')
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
  assert.equal(await prisma.toolGrant.count({ where: { agentId: seed.agent.id } }), 0,
    'personal setup uses common policy and creates no automatic grants')

  // Starting a brand-new connection without connectionId creates an independent account row.
  const second = await connect({ scopeType: 'user', accountLabel: 'Second Odoo' })
  assert.equal(second.statusCode, 200, second.body)
  const secondData = second.json().data as { status: string; connectionId: string }
  assert.equal(secondData.status, 'needs_secret')
  assert.notEqual(secondData.connectionId, instance.id)
  assert.equal(await prisma.mcpServerInstance.count({ where: {
    organizationId: seed.organization.id, catalogEntryId: catalogId,
  } }), 2)
})
