import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'

import { registerAppConnectionRequestRoutes } from '../src/routes/app-connection-requests.js'
import { registerAppsConnectRoutes, type AppsConnectDeps } from '../src/routes/apps-connect.js'
import { cleanupWaitingCard, prismaForRaces, seedWaitingCard } from './agent-card-waiting-fixture.js'

/**
 * A person's own sign-in client through both doorways that store one: the
 * Apps connect dialog (`POST /api/v1/integrations/app-connections/:id/client`) and the chat
 * card (`POST /api/v1/integrations/agent-app-connection-requests/:id/client`). The catalogue
 * row is a remote at the customer's own address with per-instance sign-in
 * addresses (ServiceNow's shape). The secret goes only to the sealed store;
 * nothing answers with it, and only the person's own connection takes one.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const fields = [
  { key: 'instance', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'acme', required: true },
  { key: 'serverName', kind: 'server_name', pattern: '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$', example: 'now-assist-mcp',
    required: true },
]
const remote = {
  transport: 'http', addressTemplate: 'https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}',
  connectionFields: fields,
}
const acme = { instance: 'acme', serverName: 'now-assist-mcp' }
const client = { clientId: 'synthetic-sn-client', clientSecret: 'synthetic-sn-secret', connectionFields: acme }

databaseTest('the Apps dialog and the card store a person\'s own client and start its sign-in', async (t) => {
  const prisma = prismaForRaces()
  const seed = await seedWaitingCard(prisma)
  const app = Fastify()
  const catalogId = randomUUID()
  const slug = `servicenow-${catalogId}`
  t.after(async () => {
    await app.close()
    await prisma.agentAppConnectionRequest.deleteMany({ where: { organizationId: seed.organization.id } })
    await prisma.mcpServerInstance.deleteMany({ where: { catalogEntryId: catalogId } })
    await prisma.mcpCatalogEntry.deleteMany({ where: { id: catalogId } })
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  await prisma.mcpCatalogEntry.create({ data: {
    id: catalogId, organizationId: seed.organization.id, name: slug, slug, label: 'ServiceNow',
    displayName: 'ServiceNow', description: '', protocol: 'http', authMethod: 'oauth2', authConfig: {
      method: 'oauth2', authorizationUrl: 'https://{instance}.service-now.com/oauth_auth.do',
      tokenUrl: 'https://{instance}.service-now.com/oauth_token.do', scopes: [], clientSource: 'operator_or_instance',
    }, defaultTransportConfig: remote, createdBy: seed.user.id,
    moderationState: 'approved', visibility: 'public', status: 'published', trustLevel: 'nessie',
  } })
  const secrets = new Map<string, string>()
  const secretStore = { put: async (bundle: { accessToken: string }) => {
    const ref = `secret_oauth_${randomUUID()}`
    secrets.set(ref, bundle.accessToken)
    return ref
  } }
  const deps = {
    prisma, config: loadConfig({ argv: [], env: { NESSIE_API_PUBLIC_URL: 'https://nessie.example' } }),
    requireActorContext: () => seed.actorContext, requireUserActor: () => true,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    oauthSecretStore: secretStore, secretResolver: { resolve: async (ref: string) => secrets.get(ref) ?? null },
    oauthResolveHost: async () => ['93.184.216.34'],
  } as unknown as AppsConnectDeps
  registerAppsConnectRoutes(app, deps)
  registerAppConnectionRequestRoutes(app, deps)

  // Apps: connect at the filled address; with no client the answer asks for one, with where to register it.
  const connected = await app.inject({ method: 'POST', url: `/api/v1/integrations/apps/${slug}/connect`,
    payload: { scopeType: 'user', connectionFields: acme } })
  assert.equal(connected.statusCode, 200, connected.body)
  const { connectionId, redirectUri, status } = connected.json().data as Record<string, string>
  assert.equal(status, 'needs_client')
  assert.equal(redirectUri, 'https://nessie.example/api/mcp/oauth/callback')

  const saveClient = (id: string, payload: object) =>
    app.inject({ method: 'POST', url: `/api/v1/integrations/app-connections/${id}/client`, payload })
  // Another instance's address is refused, and nothing is stored.
  const different = await saveClient(connectionId!, { ...client, connectionFields: { ...acme, instance: 'globex' } })
  assert.equal(different.statusCode, 400, different.body)
  assert.equal(different.json().error.code, 'CONNECTION_FIELDS_INVALID')
  assert.equal(secrets.size, 0)
  assert.equal((await saveClient(randomUUID(), client)).statusCode, 404)

  const saved = await saveClient(connectionId!, client)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.body.includes('synthetic-sn-secret'), false)
  const authorize = new URL((saved.json().data as { authorizationUrl: string }).authorizationUrl)
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://acme.service-now.com/oauth_auth.do')
  assert.equal(authorize.searchParams.get('client_id'), 'synthetic-sn-client')
  const connection = await prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: connectionId! } })
  const ownRef = (connection.transportConfig as { oauthClientRef?: string }).oauthClientRef
  assert.deepEqual(JSON.parse(secrets.get(ownRef ?? '') ?? '{}'), client)
  assert.equal(JSON.stringify(connection.transportConfig).includes('synthetic-sn-secret'), false)

  // A shared connection never takes one person's client.
  const team = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalogId, organizationId: seed.organization.id, scopeType: 'team', scopeId: seed.team.id,
    installedBy: seed.user.id, lifecycleState: 'pending_setup',
    transportConfig: { transport: 'http', url: 'https://acme.service-now.com/sncapps/mcp-server/mcp/now-assist-mcp' },
  } })
  const shared = await saveClient(team.id, client)
  assert.equal(shared.statusCode, 403, shared.body)
  const untouched = await prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: team.id } })
  assert.equal(JSON.stringify(untouched.transportConfig).includes('oauthClientRef'), false)

  // The card: the same writer behind the request that waits for a client.
  const request = await prisma.agentAppConnectionRequest.create({ data: {
    id: randomUUID(), organizationId: seed.organization.id, threadId: seed.thread.id,
    messageId: seed.cardMessage.id, originRunId: seed.run.id, originTriggerMessageId: seed.trigger.id,
    agentId: seed.agent.id, requestedByUserId: seed.user.id, candidateCatalogEntryIds: [catalogId],
    selectedCatalogEntryId: catalogId, mcpInstanceId: connectionId!, connectionBackend: 'mcp',
    consentSnapshot: { agent: { id: seed.agent.id, name: seed.agent.name }, candidates: [{
      catalogEntryId: catalogId, authMethod: 'oauth2', capabilityCount: null,
      displayName: 'ServiceNow', iconUrl: null, shortDescription: 'Synthetic', trustLevel: 'nessie',
    }], scope: { label: 'Only you', scopeId: seed.user.id, scopeType: 'user' } }, status: 'needs_client',
    offerCooldownUntil: new Date(), expiresAt: new Date(Date.now() + 60_000),
    resumeState: {
      wait: true, actorContext: seed.actorContext, interactive: true, messageId: seed.trigger.id,
    } as never,
  } })
  const card = await app.inject({ method: 'GET', url: `/api/v1/integrations/agent-app-connection-requests/${request.id}` })
  assert.equal(card.statusCode, 200, card.body)
  assert.equal(card.json().data.redirectUri, 'https://nessie.example/api/mcp/oauth/callback')
  const fromCard = await app.inject({ method: 'POST', url: `/api/v1/integrations/agent-app-connection-requests/${request.id}/client`,
    payload: { ...client, clientId: 'card-client' } })
  assert.equal(fromCard.statusCode, 200, fromCard.body)
  assert.equal(fromCard.body.includes('synthetic-sn-secret'), false)
  assert.equal(new URL(fromCard.json().data.authorizationUrl).searchParams.get('client_id'), 'card-client')
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status,
    'connecting')
})
