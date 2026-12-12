import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, ToolCatalog } from '@nessie/runtime'
import { prepareCommsAgentEndpointAuthority } from '@nessie/team-admin'
import { dispatchClientsTool } from '../../worker/src/run/clients-tool-dispatch.js'
import { agentHoldsClientsChannel } from '../../worker/src/run/execute/clients-reply-setup.js'
import { resolveWithheldRunToolIds } from '../../worker/src/run/execute/run-tool-admission.js'
import { builtinCatalogOperations } from '../../worker/src/run/tool-catalog-adapter.js'
import { createConsumedSourceSink } from '../../worker/src/run/execute/disclosure-basis.js'
import { resolveAgentTools } from '../../worker/src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** Real encrypted assurance, admission and persistence; only the UOA HTTP server is a fixture. */
const fixture = async (t: TestContext) => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const manager = f.people[0]!
  await f.prisma.project.update({ where: { id: f.team.projectId }, data: { teamId: f.team.id } })
  const room = await f.prisma.channel.create({ data: { organizationId: f.org.id, teamId: f.team.id,
    projectId: f.team.projectId, label: 'Sales', slug: `sales-${randomUUID()}`, visibility: 'public' } })
  await f.prisma.agentBinding.create({ data: { agentId: f.agent.id, channelId: room.id } })
  const mailbox = await f.prisma.mailboxConnection.create({ data: { organizationId: f.org.id,
    teamId: f.team.id, createdByUserId: manager.id, address: 'support@example.test', label: 'Support',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'mail.example.test',
    smtpPort: 465, smtpSecurity: 'tls', username: 'support', authorizationOrigin: original.origin } })
  await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id }, data: { provider: 'email',
    status: 'read_only', mailboxConnectionId: mailbox.id, monitorUserId: manager.id,
    monitorAuthorizationOrigin: original.origin } })
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpoint.id, userId: manager.id,
    grantedByUserId: manager.id, role: 'manager' } })
  original.actor.actor.roles = ['admin']
  original.actor.actionContext.uoaTeamRoles = { [f.team.externalTeamId!]: 'member' }
  let resolverCalls = 0
  const instanceResolver: typeof f.deps.assuranceResolver = async scope => {
    resolverCalls++
    return f.deps.assuranceResolver(scope)
  }
  const app = metaApp()
  t.after(() => app.close())
  registerCustomerCommsEndpointAgentRoutes(app, {
    ...metaRouteDeps({ prisma: f.prisma, organizationId: f.org.id, teamId: f.team.id }, manager.id),
    humanAuthority: f.deps.humanAuthority, uoaAssuranceResolver: instanceResolver,
    requireActorContext: () => original.actor,
  })
  const candidates = await app.inject({ method: 'GET', url: `/api/v1/comms/endpoints/${f.endpoint.id}/agent-candidates` })
  assert.equal(candidates.statusCode, 200, candidates.body)
  assert.ok(candidates.json().data.agents.some((agent: { agentId: string }) => agent.agentId === f.agent.id),
    'the supported channel candidate route must expose the shared agent before testing its save')
  const save = (agentId = f.agent.id) => app.inject(mutation('PUT',
    `/api/v1/comms/endpoints/${f.endpoint.id}/agents/${agentId}`, { mode: 'on_request' }))
  return { ...f, original, manager, mailbox, app, save, resolverCalls: () => resolverCalls }
}

databaseTest('a shared email agent role saves with the instance original UOA assurance and survives a fresh read',
  async t => {
    const f = await fixture(t)
    const saved = await f.save()
    assert.equal(saved.statusCode, 200, `${saved.body}; instanceResolverCalls=${f.resolverCalls()}`)
    assert.equal(f.resolverCalls(), 1, 'one original-assurance resolution prepares the under-lock receipt')
    assert.deepEqual(saved.json().data, { agentId: f.agent.id, mode: 'on_request' })
    const row = await f.prisma.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
      endpointId_agentId: { endpointId: f.endpoint.id, agentId: f.agent.id } } })
    assert.equal(row.mode, 'on_request')
    assert.equal(row.grantedByUserId, f.manager.id)
    const list = await f.app.inject({ method: 'GET', url: `/api/v1/comms/endpoints/${f.endpoint.id}/agents` })
    assert.equal(list.statusCode, 200, list.body)
    assert.equal(list.json().data.agents[0].authorized, true)
    assert.equal(list.json().data.agents[0].mode, 'on_request')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  })

for (const scenario of ['member', 'unavailable', 'revoked', 'no-live-team', 'other-agent-team',
  'other-selected-team', 'non-manager', 'disconnected-mailbox'] as const) {
  databaseTest(`email agent role refuses ${scenario} before membership persistence`, async t => {
    const f = await fixture(t)
    if (scenario === 'member' || scenario === 'no-live-team') {
      const transport = globalThis.fetch
      t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const response = await transport(input, init)
        const url = new URL(input instanceof Request ? input.url : input.toString())
        if (url.pathname !== '/org/me' || response.status !== 200) return response
        const body = await response.json() as { org: { org_role: string; teams: string[];
          team_roles: Record<string, string> } }
        if (scenario === 'member') body.org.org_role = 'member'
        else { body.org.teams = []; body.org.team_roles = {} }
        return Response.json(body)
      })
    }
    if (scenario === 'unavailable') f.setUnavailable()
    if (scenario === 'revoked') await f.prisma.uoaAssuranceCredential.update({ where: { id: f.original.proof },
      data: { revokedAt: new Date() } })
    if (scenario === 'other-selected-team') f.original.actor.tenant.teamId = randomUUID()
    if (scenario === 'other-agent-team') {
      const project = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team' } })
      const sibling = await f.prisma.team.create({ data: { projectId: project.id, externalOrgId: f.org.externalOrgId,
        externalTeamId: randomUUID() } })
      await f.prisma.agent.update({ where: { id: f.agent.id }, data: { teamId: sibling.id } })
    }
    if (scenario === 'non-manager') await f.prisma.commsEndpointGrant.deleteMany({ where: {
      endpointId: f.endpoint.id, userId: f.manager.id } })
    if (scenario === 'disconnected-mailbox') await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
      data: { status: 'disabled' } })
    const response = await f.save()
    assert.equal(response.statusCode, scenario === 'unavailable' ? 503 : 404,
      response.body)
    const unavailable = scenario === 'unavailable'
    assert.equal(response.json().error.code, unavailable ? 'AUTHORIZATION_UNAVAILABLE' : 'NOT_FOUND')
    const early = ['other-agent-team', 'other-selected-team', 'non-manager'].includes(scenario)
    assert.equal(f.resolverCalls(), early ? 0 : 1, 'the refusal must reach the intended admission seam')
    if (!unavailable) assert.equal(response.json().error.message,
      early ? 'Endpoint or agent not found' : 'Endpoint not found')
    assert.equal(await f.prisma.commsEndpointAgentAccess.count({ where: { endpointId: f.endpoint.id } }), 0)
    assert.equal(await f.prisma.agentBinding.count({ where: { agentId: f.agent.id,
      channel: { systemChannelType: 'client_channel' } } }), 0)
  })
}

const outboxIds = ['clients_message_prepare', 'clients_outbox_read', 'clients_message_revise']

/** The production structural membership, policy and catalog seams; no operation is injected. */
const catalogFor = async (f: Awaited<ReturnType<typeof fixture>>, teamId = f.team.id, grant = true) => {
  const clientsChannels = await agentHoldsClientsChannel(f.prisma, {
    organizationId: f.org.id, teamId, agentId: f.agent.id })
  const withheldToolIds = resolveWithheldRunToolIds({ clientsChannels, isHandoffTurn: false, todosEnabled: true })
  const policy = Object.fromEntries(outboxIds.map(id => [id, grant]))
  const { allowedIds } = resolveAgentTools(new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.id)),
    BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared', { liveRequester: true, withheldToolIds })
  return new ToolCatalog(builtinCatalogOperations(BUILTIN_TOOL_DEFINITIONS.filter(tool => allowedIds.has(tool.id))))
}

databaseTest('saved on-request email membership projects Outbox tools and prepares a draft without sending', async t => {
  const f = await fixture(t)
  const before = await catalogFor(f)
  for (const id of outboxIds) assert.equal(before.hasOperation(id), false, 'tool grants alone give no channel')
  const unavailable = before.execute({ action: 'load', operationIds: outboxIds })
  assert.equal(unavailable.success, false)
  assert.equal(unavailable.selectionError?.reason, 'unknown_id')
  const saved = await f.save()
  assert.equal(saved.statusCode, 200, saved.body)
  const catalog = await catalogFor(f)
  for (const id of outboxIds) assert.equal(catalog.hasOperation(id), true, id)
  const loaded = catalog.execute({ action: 'load', operationIds: outboxIds })
  assert.equal(loaded.success, true, loaded.output)
  assert.deepEqual(loaded.loaded?.sort(), [...outboxIds].sort())
  const deniedPolicy = await catalogFor(f, f.team.id, false)
  const otherTeam = await catalogFor(f, randomUUID())
  for (const id of outboxIds) {
    assert.equal(deniedPolicy.hasOperation(id), false, 'disabled tool stays out')
    assert.equal(otherTeam.hasOperation(id), false, 'membership in another selected team gives no channel')
  }
  const endpoint = await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.endpoint.id } })
  const thread = await f.prisma.thread.findFirstOrThrow({ where: { channelId: endpoint.roomChannelId! } })
  const run = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: thread.id, status: 'running' } })
  const context = { prisma: f.prisma, actorContext: f.original.actor, agentId: f.agent.id, agentKind: 'shared',
    channel: { id: endpoint.roomChannelId, organizationId: f.org.id, owningTeamId: f.team.id,
      projectId: null, systemChannelType: 'client_channel', teamId: f.team.id },
    run: { id: run.id, interactive: true, threadId: thread.id },
    // Every real run carries its disclosure sink (`RunContext.consumedSources`); this one has read nothing.
    consumedSources: createConsumedSourceSink(),
    humanAuthorityAdmission: f.deps.humanAuthority, uoaAssuranceResolver: f.deps.assuranceResolver,
  } as unknown as BuiltinToolRuntimeContext
  const prepared = await dispatchClientsTool('clients_message_prepare', { request: 'Local review test',
    endpointId: endpoint.id, messages: [{ to: { address: 'reviewer@example.test', name: 'Reviewer' },
      subject: 'Draft for review', body: 'Dobrý den, prosím zkontrolujte návrh.', reason: 'Requested local draft.' }] },
  context, 'prepare one email')
  assert.equal(prepared?.success, true, JSON.stringify(prepared))
  const item = await f.prisma.outboxItem.findFirstOrThrow({ where: { organizationId: f.org.id } })
  assert.equal(item.status, 'to_review')
  assert.equal(item.endpointId, endpoint.id)
  assert.equal(await f.prisma.commsMessage.count({ where: { conversation: { organizationId: f.org.id } } }), 0)
  const send = await prepareCommsAgentEndpointAuthority(f.prisma, { endpointId: endpoint.id,
    organizationId: f.org.id, teamId: f.team.id, agentId: f.agent.id, sending: true }, f.deps)
  assert.equal(await send(f.prisma), false, 'read-only channel can hold drafts but cannot send')
  await f.prisma.commsEndpointAgentAccess.deleteMany({ where: { agentId: f.agent.id } })
  const removed = await catalogFor(f)
  for (const id of outboxIds) assert.equal(removed.hasOperation(id), false)
  const refused = await dispatchClientsTool('clients_message_prepare', { request: 'After removal',
    messages: [{ to: { address: 'other@example.test', name: 'Other' }, subject: 'Refused', body: 'Nothing leaves.',
      reason: 'Revoked membership test.' }] }, context, 'prepare after removal')
  assert.equal(refused?.success, false, 'dispatch rechecks membership even after catalog assembly')
  assert.equal(await f.prisma.outboxItem.count({ where: { organizationId: f.org.id } }), 1)
})
