import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ClientsManagementOperationSchema, type CommsContactAgentRequest } from '@nessie/schemas'
import { createCommsContactAgentOperation } from '../src/services/comms/contacts/agent-operations.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { prepareClientsManagementActor } from '../src/services/comms/clients-management-authority.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { createClientsWorkspace } from '../src/mcp/clients-workspace.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { outreachWorld } from './outreach-fixture.js'
import { clientsRecordCreateArgumentsHash } from '@nessie/runtime'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a live PA prepares native outreach wording and public MCP reads the same saved template', async t => {
  const world = await outreachWorld(t)
  const { prisma, seed, deps } = world
  const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId: seed.organizationId,
    teamId: seed.teamA, userId: seed.manager.id })
  const trigger = await prisma.message.create({ data: { threadId: home.threadId,
    userId: seed.manager.id, role: 'user', content: 'Ulož mi prosím páteční text.' } })
  const run = await prisma.run.create({ data: { agentId: home.agentId, threadId: home.threadId,
    triggerMessageId: trigger.id, status: 'running' } })
  for (const toolId of ['clients_template_manage', 'clients_outreach_manage', 'clients_crm_watch', 'clients_crm_record_write'])
    await prisma.toolRegistryEntry.create({ data: {
    organizationId: seed.organizationId, scopeKey: 'builtin', toolId, builtin: true, enabled: true,
    handlerKind: 'builtin', label: toolId, description: 'Isolated management fixture',
    overview: 'Isolated management fixture', safe: false,
  } })
  const actor = { ...world.actor(), actionContext: { ...world.actor().actionContext,
    agentId: home.agentId, toolId: 'clients_template_manage', channelId: home.channelId } }
  const request = (input: unknown, tool = 'clients_template_manage'): CommsContactAgentRequest => ({
    agentId: home.agentId, runId: run.id,
    actorContext: { ...actor, actionContext: { ...actor.actionContext, toolId: tool } },
    action: ClientsManagementOperationSchema.parse({ operation: 'client_management', management: { tool, input } }) })
  const execute = createCommsContactAgentOperation(deps)
  const created = await execute(request({ action: 'template_create', template: {
    name: 'Páteční časy — Falkirk', purpose: 'service', defaultLanguage: 'cs',
    variants: [{ channel: 'sms', language: 'cs', body: 'Čau {{first_name}}, v pátek otvíráme.' }],
  } })) as { template: { id: string; variants: { body: string }[] } }
  assert.equal(created.template.variants[0]?.body, 'Čau {{first_name}}, v pátek otvíráme.')
  const updated = await execute(request({ action: 'template_update', templateId: created.template.id,
    patch: { name: 'Falkirk — pátek', archived: true } })) as { template: { archivedAt: string | null } }
  assert.ok(updated.template.archivedAt)
  await execute(request({ action: 'template_update', templateId: created.template.id, patch: { archived: false } }))
  const clients = createMcpClientsRuntime(deps, { meta: null, sms: null, stages: commsStagesReaderFor(deps) })
  const context = { actorContext: world.actor(), prisma, scopes: ['clients_read'], clients } as McpToolContext
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context }) })
  const client = new Client({ name: 'clients-parity-proof', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close() })
  const internalChannels = await execute(request({ action: 'channels_list' }, 'clients_outreach_manage'))
  const publicChannels = await client.callTool({ name: 'nessie_clients_channel_list', arguments: {} })
  const { channels } = JSON.parse((publicChannels.content as { text: string }[])[0]!.text) as {
    channels: { id: string; address: string; label: string; provider: string; status: string; role: string | null }[]
  }
  assert.deepEqual({ channels: channels.map(({ id, address, label, provider, status, role }) =>
    ({ id, address, label, provider, status, role })) }, internalChannels)
  const list = await prisma.commsContactList.create({ data: { organizationId: seed.organizationId,
    teamId: seed.teamA, name: 'Selected-team discovery', createdByUserId: seed.manager.id } })
  await prisma.commsContactList.create({ data: { organizationId: seed.organizationId,
    teamId: seed.teamB, name: 'Foreign-team discovery', createdByUserId: seed.manager.id } })
  const internalLists = await execute(request({ action: 'contact_lists' }, 'clients_outreach_manage')) as {
    lists: { id: string }[] }
  const publicLists = await client.callTool({ name: 'nessie_clients_contactlists_list', arguments: {} })
  assert.deepEqual(JSON.parse((publicLists.content as { text: string }[])[0]!.text), internalLists)
  assert.deepEqual(internalLists.lists.map(item => item.id), [list.id])
  const result = await client.callTool({ name: 'nessie_clients_template_get',
    arguments: { templateId: created.template.id } })
  assert.equal(result.isError, false)
  const saved = JSON.parse((result.content as { text: string }[])[0]!.text).template
  assert.equal(saved.name, 'Falkirk — pátek')
  assert.equal(saved.archivedAt, null)
  assert.equal(saved.variants[0]?.body, 'Čau {{first_name}}, v pátek otvíráme.')
  await prisma.agent.update({ where: { id: home.agentId },
    data: { toolPolicy: { clients_template_manage: false } } })
  assert.equal((await prepareClientsManagementActor(deps, request({ action: 'template_list' }),
    'clients_template_manage')).actor.actorId, seed.manager.id, 'PA holds every eligible builtin by canonical policy')
  await prisma.message.update({ where: { id: trigger.id },
    data: { metadata: { delegatedByAgentId: home.agentId, delegatedFromRunId: run.id } } })
  await assert.rejects(execute(request({ action: 'template_list' })), /CLIENTS_MANAGEMENT_FORBIDDEN/)
  await prisma.message.update({ where: { id: trigger.id }, data: { metadata: {} } })
  const forbiddenWrite = await client.callTool({ name: 'nessie_clients_task_create', arguments: {
    requestId: randomUUID(), task: { title: 'Read-only must not create', dueDate: '2026-12-01T10:00:00Z',
      assigneeUserId: seed.manager.id, clientReference: { provider: 'deepcrm', teamId: seed.teamA,
        objectId: randomUUID(), recordId: randomUUID() } },
  } })
  assert.equal(JSON.parse((forbiddenWrite.content as { text: string }[])[0]!.text).scope, 'clients_write')
  const names = nessieMcpTools().map(tool => tool.name)
  for (const name of ['task_search', 'task_list', 'task_get', 'task_people', 'task_create', 'task_change',
    'crm_watch_targets_get', 'crm_watch_get', 'crm_watch_save']) assert.ok(names.includes(`nessie_clients_${name}`))
  const watch = await client.callTool({ name: 'nessie_clients_crm_watch_get', arguments: { recordId: randomUUID() } })
  assert.equal(watch.isError, false)
  assert.deepEqual(JSON.parse((watch.content as { text: string }[])[0]!.text), { watch: null })
  const crmInput = { action: 'create' as const, object: { kind: 'businesses' as const }, record: {
    authorityVersion: 'v1', schemaVersion: 's1', values: { name: 'Exact café' } } }
  const crmRequest: CommsContactAgentRequest = { agentId: home.agentId, runId: run.id, toolCallId: 'crm-call',
    actorContext: { ...actor, actionContext: { ...actor.actionContext, toolId: 'clients_crm_record_write' } },
    action: { operation: 'client_management', management: { tool: 'clients_crm_record_write', input: crmInput } } }
  await assert.rejects(execute(crmRequest), /CRM_CREATE_DISPATCH_REQUIRED/)
  await prisma.runToolEffect.create({ data: { runId: run.id, toolCallId: 'crm-call',
    toolName: 'clients_crm_record_write', state: 'dispatched',
    argumentsHash: clientsRecordCreateArgumentsHash(crmInput) } })
  await assert.rejects(execute({ ...crmRequest, action: { operation: 'client_management', management: {
    tool: 'clients_crm_record_write', input: { ...crmInput, record: { ...crmInput.record,
      values: { name: 'Different body under original dispatch' } } } } } }), /CRM_CREATE_DISPATCH_REQUIRED/)
  await assert.rejects(prepareClientsManagementActor(deps, { ...request({ action: 'template_get',
    templateId: created.template.id }), actorContext: { ...actor, actionContext: { ...actor.actionContext,
      channelId: randomUUID() } } }, 'clients_template_manage'), /CLIENTS_MANAGEMENT_FORBIDDEN/)
  await assert.rejects(prepareClientsManagementActor(deps, { ...request({ action: 'template_list' }),
    actorContext: { ...actor, actionContext: { ...actor.actionContext, purpose: 'clients.reply' } } },
  'clients_template_manage'), /CLIENTS_MANAGEMENT_FORBIDDEN/)
  await prisma.toolRegistryEntry.update({ where: { organizationId_scopeKey_toolId: {
    organizationId: seed.organizationId, scopeKey: 'builtin', toolId: 'clients_template_manage' } },
  data: { enabled: false } })
  await assert.rejects(execute(request({ action: 'template_list' })), /CLIENTS_MANAGEMENT_FORBIDDEN/)
  assert.equal(await prisma.messageTemplate.count({ where: { teamId: seed.teamA } }), 1)
})

// The agent's own Clients tool for email accounts: the account page's Edit, as the person asking.
dbTest('an agent edits an email account as its person, and a private one only where it is allowed', async t => {
  const world = await outreachWorld(t)
  const { prisma, seed, deps } = world
  const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId: seed.organizationId,
    teamId: seed.teamA, userId: seed.manager.id })
  const trigger = await prisma.message.create({ data: { threadId: home.threadId,
    userId: seed.manager.id, role: 'user', content: 'Přejmenuj mi prosím pracovní poštu.' } })
  const run = await prisma.run.create({ data: { agentId: home.agentId, threadId: home.threadId,
    triggerMessageId: trigger.id, status: 'running' } })
  const tool = 'clients_email_account_manage'
  await prisma.toolRegistryEntry.create({ data: {
    organizationId: seed.organizationId, scopeKey: 'builtin', toolId: tool, builtin: true, enabled: true,
    handlerKind: 'builtin', label: tool, description: 'Isolated management fixture',
    overview: 'Isolated management fixture', safe: false,
  } })
  const mailbox = (data: { address: string; label: string; ownerUserId?: string; teamId?: string }) =>
    prisma.mailboxConnection.create({ data: { ...data, organizationId: seed.organizationId, username: data.address,
      imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587 } })
  const mine = await mailbox({ address: `mine-${randomUUID()}@example.test`, label: 'Work mail',
    ownerUserId: seed.manager.id })
  const elsewhere = await mailbox({ address: `other-${randomUUID()}@example.test`, label: 'Other team',
    teamId: seed.teamB })
  // Created with the mailbox by a real connect; switched off here to show what the grant decides.
  await prisma.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: mine.id } })
  const actor = { ...world.actor(), actionContext: { ...world.actor().actionContext,
    agentId: home.agentId, toolId: tool, channelId: home.channelId } }
  const request = (input: unknown): CommsContactAgentRequest => ({
    agentId: home.agentId, runId: run.id, actorContext: actor,
    action: ClientsManagementOperationSchema.parse({ operation: 'client_management', management: { tool, input } }),
  })
  const execute = createCommsContactAgentOperation(deps)
  const listed = () => execute(request({ action: 'account_list' })) as Promise<{ accounts: { id: string }[] }>

  assert.equal((await listed()).accounts.some(account => account.id === mine.id || account.id === elsewhere.id), false,
    'not another team’s mailbox, and not the person’s own while this agent is not allowed to use it')
  await assert.rejects(execute(request({ action: 'account_get', mailboxConnectionId: mine.id })), /is gone/)
  await assert.rejects(execute(request({ action: 'account_update', mailboxConnectionId: mine.id,
    changes: { label: 'Taken' } })), /is gone/)
  await assert.rejects(execute(request({ action: 'account_get', mailboxConnectionId: elsewhere.id })), /is gone/)

  await prisma.mailboxConnectionAgentAccess.create({ data: { agentId: home.agentId, connectionId: mine.id,
    grantedByUserId: seed.manager.id, organizationId: seed.organizationId } })
  assert.equal((await listed()).accounts.some(account => account.id === mine.id), true)
  const read = await execute(request({ action: 'account_get', mailboxConnectionId: mine.id })) as Record<string, unknown>
  assert.deepEqual([read.label, read.canChangeServers, read.canChangeUsername], ['Work mail', true, true])
  assert.equal('agentIds' in read, false)
  const renamed = await execute(request({ action: 'account_update', mailboxConnectionId: mine.id,
    changes: { label: 'Front desk' } })) as { label: string }
  assert.equal(renamed.label, 'Front desk')
  assert.equal((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mine.id } })).label, 'Front desk')
  const audit = await prisma.auditLog.findFirstOrThrow({
    where: { action: 'mailbox.connection.updated', resourceId: mine.id } })
  assert.deepEqual((audit.metadata as { changed: string[] }).changed, ['label'])

  // A password or a mail server is not an argument: the request does not parse.
  for (const changes of [{ password: 'guess' }, { imapHost: 'mail.elsewhere.test' }, { address: 'x@example.test' }]) {
    assert.equal(ClientsManagementOperationSchema.safeParse({ operation: 'client_management', management: {
      tool, input: { action: 'account_update', mailboxConnectionId: mine.id, changes } } }).success, false,
    JSON.stringify(changes))
  }
})

// The rest of Clients for an agent: the paired MCP server's own tools, run as the person asking.
dbTest('an agent finds, reads and changes the rest of Clients through the MCP tools, and never sends', async t => {
  const world = await outreachWorld(t)
  const { prisma, seed, deps } = world
  const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId: seed.organizationId,
    teamId: seed.teamA, userId: seed.manager.id })
  const trigger = await prisma.message.create({ data: { threadId: home.threadId,
    userId: seed.manager.id, role: 'user', content: 'Přejmenuj prosím ten kanál na Recepce.' } })
  const run = await prisma.run.create({ data: { agentId: home.agentId, threadId: home.threadId,
    triggerMessageId: trigger.id, status: 'running' } })
  for (const toolId of ['clients_workspace_read', 'clients_workspace_change'])
    await prisma.toolRegistryEntry.create({ data: {
      organizationId: seed.organizationId, scopeKey: 'builtin', toolId, builtin: true, enabled: true,
      handlerKind: 'builtin', label: toolId, description: 'Isolated management fixture',
      overview: 'Isolated management fixture', safe: false,
    } })
  const base = { ...world.actor(), actionContext: { ...world.actor().actionContext,
    agentId: home.agentId, channelId: home.channelId } }
  const request = (tool: string, input: unknown): CommsContactAgentRequest => ({
    agentId: home.agentId, runId: run.id,
    actorContext: { ...base, actionContext: { ...base.actionContext, toolId: tool } },
    action: ClientsManagementOperationSchema.parse({ operation: 'client_management', management: { tool, input } }),
  })
  const execute = createCommsContactAgentOperation(deps, { workspace: createClientsWorkspace(deps) })
  const read = (input: unknown) => execute(request('clients_workspace_read', input)) as Promise<Record<string, never>>
  const change = (input: unknown) =>
    execute(request('clients_workspace_change', input)) as Promise<Record<string, never>>

  const sections = (await read({ action: 'tools_list' })).sections as { id: string; tools: number }[]
  assert.deepEqual(sections.map(section => section.id).sort(), [
    'clients-channels', 'clients-contacts', 'clients-crm', 'clients-followups', 'clients-forms',
    'clients-imports', 'clients-inbox', 'clients-newsletters', 'clients-outbox', 'clients-outreach',
    'clients-phone', 'clients-signatures',
  ], 'Clients, and nothing outside it')
  assert.ok(sections.every(section => section.tools > 0))
  const channelTools = (await read({ action: 'tools_list', section: 'clients-channels' })).tools as {
    name: string; effect: string }[]
  assert.equal(channelTools.find(tool => tool.name === 'nessie_clients_channel_get')?.effect, 'read')
  assert.equal(channelTools.find(tool => tool.name === 'nessie_clients_channel_update')?.effect, 'write')
  const described = (await read({ action: 'tools_describe', names: ['nessie_clients_channel_update'] })).tools as {
    inputSchema: { properties: Record<string, unknown> } }[]
  assert.ok('endpointId' in described[0]!.inputSchema.properties && 'label' in described[0]!.inputSchema.properties)
  assert.equal((await read({ action: 'tools_describe', names: ['nessie_ticket_create'] })).code, 'TOOL_NOT_FOUND',
    'a tool outside Clients is not there to describe or run')

  // A channel of this test's own that the person manages, whatever else the shared fixture holds.
  const address = `front-desk-${randomUUID()}@example.test`
  const own = await prisma.commsEndpoint.create({ data: {
    address, externalAccountId: address, grantRequired: true, label: 'Front desk', organizationId: seed.organizationId,
    provider: 'email', status: 'active', teamId: seed.teamA,
    grants: { create: { grantedByUserId: seed.manager.id, role: 'manager', userId: seed.manager.id } },
  } })
  const listed = await read({ action: 'tool_read', name: 'nessie_clients_channel_list' }) as unknown as {
    channels: { id: string; label: string; role: string | null }[] }
  const managed = listed.channels.find(channel => channel.id === own.id)
  assert.ok(managed, 'a read across Clients lists the channel the person manages')
  assert.equal(managed.role, 'manager')
  // The effect is the tool's own: a change is not run as a read, nor a read as a change.
  assert.equal((await read({ action: 'tool_read', name: 'nessie_clients_channel_update',
    arguments: { action: 'rename', endpointId: managed.id, label: 'Recepce' } })).code, 'TOOL_EFFECT_MISMATCH')
  assert.equal((await change({ action: 'tool_write', name: 'nessie_clients_channel_list' })).code,
    'TOOL_EFFECT_MISMATCH')
  assert.equal((await change({ action: 'tool_write', name: 'nessie_clients_channel_update',
    arguments: { endpointId: managed.id } })).code, 'INVALID_ARGUMENTS', 'the tool’s own schema, before anything runs')
  assert.equal((await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: managed.id } })).label, managed.label)

  const renamed = await change({ action: 'tool_write', name: 'nessie_clients_channel_update',
    arguments: { action: 'rename', endpointId: managed.id, label: 'Recepce' } }) as unknown as { label: string }
  assert.equal(renamed.label, 'Recepce')
  assert.equal((await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: managed.id } })).label, 'Recepce')

  // Sending is never among the scopes an agent's Clients tools run with.
  const sent = await change({ action: 'tool_write', name: 'nessie_clients_conversation_automation_resume',
    arguments: { conversationId: randomUUID(), expectedRevision: 1 } })
  assert.equal(sent.code, 'STAYS_WITH_THE_PERSON')

  // Without the bridge composed, the tools say so rather than doing something else.
  await assert.rejects(createCommsContactAgentOperation(deps)(request('clients_workspace_read',
    { action: 'tools_list' })), /CLIENTS_WORKSPACE_UNAVAILABLE/)
})
