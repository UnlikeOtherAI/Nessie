import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { createInMemoryStateStore, type AppConnectContext } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createConsumedSourceSink } from '../../worker/src/run/execute/disclosure-basis.js'
import { runConnectorInstallTool, runConnectorAuthorizeTool } from '../../worker/src/run/pa-tools/connector-provisioning.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'
import { beginAppConnectionRequest } from '../src/services/app-connection-request-actions.js'
import { interruptAppConnectionRequest } from '../src/services/app-connection-request-interruption.js'
import { getAppConnectionRequestPresenter } from '../src/services/app-connection-request-presenter.js'
import { bindOAuthStateStore } from '../src/services/outbound-oauth-state-store.js'
import { admitOutboundOAuthCallback } from '../src/services/outbound-oauth-binding.js'
import { assertCurrentOAuthRequest } from '../../packages/mcp-manage/src/mcp-oauth-request-binding.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('connector tools post one exact chat card; browser proof, recipient, retry and cancel remain bound', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `chat-setup-${randomUUID()}` } })
  const people: string[] = []
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: people } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: 'Chat setup', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Chat setup', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  for (const name of ['Requester', 'Recipient']) {
    const person = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: name } })
    people.push(person.id)
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: person.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id, role: 'member' } })
  }
  const userId = people[0]!
  const channel = await prisma.channel.create({ data: { label: 'Setup', slug: randomUUID(),
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  await prisma.channelMember.createMany({ data: people.map(userId => ({ channelId: channel.id, userId })) })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'Assistant', organizationId: organization.id, agentKind: 'shared' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })
  const actor = await createLocalHumanAuthorityFixture(prisma).prepare({
    actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  } as AuthorizedActionContext)
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    name: `chat-${randomUUID()}`, label: 'Calendar', description: 'Fixture calendar', protocol: 'http', authMethod: 'oauth2',
    authConfig: { method: 'oauth2', authorizationUrl: 'https://example.com/authorize',
      tokenUrl: 'https://example.com/token', clientId: 'test-client' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' },
    createdBy: userId, organizationId: organization.id, status: 'published', visibility: 'public',
    moderationState: 'approved', trustLevel: 'verified',
  } })
  const toolContext = { prisma, actorContext: actor, agentId: agent.id,
    channel: { ...channel, owningTeamId: team.id },
    run: { ...run, interactive: true, originatingUserId: userId },
    runContext: { agent, channel, run, boundAgentIds: [agent.id], consumedSources: createConsumedSourceSink() },
    realtimeTransport: { publishWs: async () => undefined },
  } as unknown as BuiltinToolRuntimeContext
  const installed = await runConnectorInstallTool(toolContext, { catalogEntryId: catalog.id, scope: 'team', scopeId: team.id })
  assert.doesNotMatch(installed.outputPreview ?? '', /https?:|authorize\?|state=/)
  const request = await prisma.agentAppConnectionRequest.findFirstOrThrow({ where: { organizationId: organization.id } })
  assert.ok(request.mcpInstanceId)
  assert.equal(request.scopeType, 'team')
  assert.equal(request.scopeId, team.id)
  const metadata = (await prisma.message.findUniqueOrThrow({ where: { id: request.messageId } })).metadata
  assert.deepEqual((metadata as { appSetupCard: unknown }).appSetupCard,
    { card: { kind: 'app_connect_request', schemaVersion: 1, requestId: request.id } })
  const authorized = await runConnectorAuthorizeTool(toolContext, { instanceId: request.mcpInstanceId })
  assert.doesNotMatch(authorized.outputPreview ?? '', /https?:|state=/)
  await runConnectorInstallTool(toolContext, { catalogEntryId: catalog.id, scope: 'team', scopeId: team.id })
  assert.equal(await prisma.mcpServerInstance.count({ where: { organizationId: organization.id } }), 1)
  assert.equal(await prisma.agentAppConnectionRequest.count({ where: { organizationId: organization.id } }), 1)
  assert.equal(await prisma.outboundOAuthBinding.count({ where: { organizationId: organization.id } }), 0)
  const recipient = { ...actor, actor: { ...actor.actor, actorId: people[1]! } }
  assert.equal(await getAppConnectionRequestPresenter(prisma, recipient, request.id), null)
  const otherTeam = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }
  assert.equal(await getAppConnectionRequestPresenter(prisma, otherTeam, request.id), null)
  const headers: Record<string, unknown> = {}
  const reply = { getHeader: (key: string) => headers[key], header: (key: string, value: unknown) => { headers[key] = value } } as unknown as FastifyReply
  const browser = { headers: {} } as FastifyRequest
  const deps = { prisma, config: { mode: 'local' as const },
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'chat-setup-test-only-key' } } }
  const stateStore = createInMemoryStateStore()
  const context: AppConnectContext = { prisma, actorContext: actor, oauth: {
    callbackUrl: 'https://api.example.com/api/mcp/oauth/callback',
    resolveHost: async () => ['93.184.216.34'],
    stateStore: bindOAuthStateStore(stateStore, deps, browser, reply, actor),
  } }
  await assert.rejects(beginAppConnectionRequest(prisma, recipient, request.id, catalog.id, { ...context, actorContext: recipient }))
  const started = await beginAppConnectionRequest(prisma, actor, request.id, catalog.id, context)
  assert.equal(started.status, 'authorize')
  const state = new URL(started.authorizationUrl!).searchParams.get('state')!
  const record = await stateStore.peek(state)
  assert.ok(record)
  assert.deepEqual(record.requestBinding, { requestId: request.id, attemptRevision: 1 })
  assert.equal(record.instanceId, request.mcpInstanceId)
  assert.equal(record.teamId, team.id)
  // A forwarded provider URL carries state but cannot finish without the initiating browser's cookie.
  await assert.rejects(admitOutboundOAuthCallback(deps, browser, reply, '/api/mcp/oauth/callback', { state, code: 'fake' }))
  assert.ok(headers['Set-Cookie'])
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor, request.id))?.status, 'connecting')
  await interruptAppConnectionRequest(prisma, actor, request.id, 'cancel')
  await assert.rejects(prisma.$transaction(tx => assertCurrentOAuthRequest(tx, record)))
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor, request.id))?.status, 'cancelled')
  await interruptAppConnectionRequest(prisma, actor, request.id, 'retry')
  const retried = await beginAppConnectionRequest(prisma, actor, request.id, catalog.id, context)
  assert.equal(retried.status, 'authorize')
  const fresh = await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })
  assert.equal(fresh.mcpInstanceId, request.mcpInstanceId)
  assert.equal(fresh.scopeId, team.id)
  assert.equal(fresh.connectAttemptRevision, 4)
  assert.doesNotMatch(JSON.stringify(fresh.consentSnapshot), /state=|codeVerifier|authorizationUrl/)
  await assert.rejects(prisma.$transaction(tx => assertCurrentOAuthRequest(tx, record)))
})
