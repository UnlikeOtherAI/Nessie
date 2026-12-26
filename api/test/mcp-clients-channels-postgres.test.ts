import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { AgentAccessScope } from '@prisma/client'
import type { FastifyRequest } from 'fastify'
import { ImapError, ImapSession } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, createUoaHumanAdmission, sealSecret } from '@nessie/runtime'
import { clearConnectors, registerConnector, type CommunicationsConnector } from '@nessie/comms-connect'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerCommsConnectionRoutes } from '../src/routes/comms-connections.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerCommsMetaConnectRoutes } from '../src/routes/comms/meta-connect.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from '../src/routes/customer-comms-endpoint-lifecycle.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { decideAgentAuthorization } from '../src/services/mcp-agent/authorization-decision.js'
import {
  loadPendingAuthorization, redeemDeviceAuthorization, startDeviceAuthorization,
} from '../src/services/mcp-agent/device-authorization.js'
import { actor } from './comms-fixture.js'
import {
  ADMIN_ORIGIN, discoveredPage, fakeMetaRuntime, metaApp, metaRouteDeps, META_ENCRYPTION, withMetaFixture,
  type MetaFixture,
} from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

async function pairedChannels(t: test.TestContext, f: MetaFixture, onClose: (close: () => Promise<void>) => void) {
  const { prisma, organizationId, teamId, memberId, outsiderId } = f
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
  const project = await prisma.project.create({ data: { organizationId, teamId, name: 'Handover' } })
  await prisma.projectMember.createMany({ data: [
    { projectId, userId: memberId }, { projectId, userId: outsiderId }, { projectId: project.id, userId: memberId },
  ] })
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId, userId: outsiderId } }, data: { role: 'member' },
  })
  const address = `mailbox-${randomUUID()}@example.test`
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId, teamId, label: 'Partner mail', address, username: address, status: 'active',
    lastVerifiedAt: new Date(), imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 587,
  } })
  await prisma.mailboxConnectionCredential.create({ data: {
    connectionId: mailbox.id, keyVersion: META_ENCRYPTION.activeVersion,
    secretCiphertext: sealSecret(META_ENCRYPTION, 'fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
  } })
  let mailboxUnavailable = true
  t.mock.method(ImapSession, 'open', async () => {
    if (mailboxUnavailable) throw new ImapError('Fixture mailbox temporarily unavailable', 'protocol')
    return {
      close: () => undefined,
      selectFolder: async (folder: string) => {
        assert.equal(folder, 'INBOX')
        return { uidNext: 1, uidValidity: 7 }
      },
    } as unknown as ImapSession
  })
  const assigned = await prisma.agent.create({ data: {
    organizationId, teamId, ownerUserId: memberId, visibility: 'team', name: 'Mail agent',
  } })
  const questionChannel = await prisma.channel.create({ data: {
    organizationId, teamId, projectId: project.id, label: 'Questions', slug: 'questions', visibility: 'public',
    agentBindings: { create: { agentId: assigned.id } },
  } })
  const foreignTeam = await prisma.team.create({ data: { projectId, name: 'Sales' } })
  await prisma.teamMember.create({ data: { teamId: foreignTeam.id, userId: memberId } })
  const meta = fakeMetaRuntime({
    listPages: async () => [discoveredPage({ pageId: f.pageId })],
    grantedScopes: async () => ['pages_messaging', 'pages_show_list'],
  })
  const app = metaApp()
  const original = metaRouteDeps(f, memberId)
  const broadcasts: unknown[] = []
  original.realtimeHub = { publishWs: async (scope: unknown, message: unknown) => {
    broadcasts.push({ scope, message })
  } } as typeof original.realtimeHub
  const config = { ...original.config, api: {
    ...original.config.api, rateLimit: {}, mcpAliasOrigins: [],
  } } as typeof original.config
  const deps = {
    ...original, config, requireActorContext: (request: FastifyRequest) => request.actorContext ?? null,
    // Sync now asks this for the signed-in manager's current access, as the server does.
    humanAuthority: createUoaHumanAdmission(prisma, { settings: null, uoaConfigured: false }),
  }
  registerGlobalAuthHook(app, {
    config, prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never,
    authenticateRequest: (async (request: FastifyRequest) => {
      if (request.headers.authorization !== 'Bearer browser-fixture') return null
      request.actorContext = actor(organizationId, memberId, teamId)
      return { actorContext: request.actorContext }
    }) as never,
  })
  registerCustomerCommsEndpointRoutes(app, deps)
  registerCustomerCommsEndpointAgentRoutes(app, deps)
  registerCustomerCommsEndpointLifecycleRoutes(app, deps, meta)
  registerCommsMetaConnectRoutes(app, deps, meta)
  registerCommsConnectionRoutes(app, deps)
  registerMcpEndpointRoutes(app, deps, undefined,
    createMcpClientsRuntime(deps, { meta, sms: null, stages: commsStagesReaderFor(deps) }))

  const clients: Client[] = []
  const requestIds: string[] = []
  onClose(async () => {
    await Promise.all(clients.map(client => client.close()))
    await app.close()
    const connections = await prisma.commsConnection.findMany({
      where: { organizationId }, select: { id: true },
    })
    for (const { id } of connections) {
      await prisma.queueJob.deleteMany({ where: { payload: { path: ['connectionId'], equals: id } } })
    }
    await prisma.agentAuthorizationRequest.deleteMany({ where: { id: { in: requestIds } } })
    await prisma.commsEndpointAgentAccess.deleteMany({ where: { agentId: assigned.id } })
    await prisma.agent.delete({ where: { id: assigned.id } })
  })
  const base = await app.listen({ host: '127.0.0.1', port: Number(process.env.NESSIE_CHANNEL_FIXTURE_PORT ?? 0) })
  const pair = async (userId: string, scopes: AgentAccessScope[], selectedTeamId = teamId) => {
    const started = await startDeviceAuthorization(prisma, { clientName: 'Channel parity fixture', scopes })
    const pending = await loadPendingAuthorization(prisma, started.userCode)
    assert.ok(pending)
    requestIds.push(pending.id)
    await decideAgentAuthorization(prisma, {
      grant: 'device_code', approve: true, approvedScopes: scopes, requestId: pending.id,
      organizationId, projectId, teamId: selectedTeamId, userId,
    })
    const issued = await redeemDeviceAuthorization(prisma, { deviceCode: started.deviceCode })
    assert.equal(issued.kind, 'issued')
    const client = new Client({ name: 'Clients channel parity', version: '1' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers: { authorization: `Bearer ${issued.credential.token}` } },
    }))
    return async (suffix: string, args: Record<string, unknown> = {}) => {
      const name = `nessie_clients_${suffix}`
      const result = await client.callTool({ name, arguments: args })
      const content = result.content as { text: string }[]
      return { failed: Boolean(result.isError), data: JSON.parse(content[0]!.text) }
    }
  }
  const [call, otherTeam, member, readOnly, noClients] = await Promise.all([
    pair(memberId, ['clients_read', 'clients_write']), pair(memberId, ['clients_read', 'clients_write'], foreignTeam.id),
    pair(outsiderId, ['clients_read', 'clients_write']), pair(memberId, ['clients_read']), pair(memberId, ['boards_read']),
  ])
  const browserGet = async (path: string) => {
    const response = await fetch(new URL(path, base), { headers: { authorization: 'Bearer browser-fixture' } })
    assert.equal(response.status, 200, path)
    return (await response.json() as { data: unknown }).data
  }

  return { f, base, broadcasts, prisma, organizationId, teamId, memberId, outsiderId, assigned, questionChannel,
    mailbox, foreignTeam, call, otherTeam, member, readOnly, noClients, browserGet,
    restoreMailbox: () => { mailboxUnavailable = false } }
}

const accountAddress = 'microsoft-fixture@example.test'

function channelTest(name: string, exercise: (world: Awaited<ReturnType<typeof pairedChannels>>) => Promise<void>) {
  databaseTest(name, async t => {
    const clientId = process.env.NESSIE_COMMS_MICROSOFT_CLIENT_ID
    const adminOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
    process.env.NESSIE_COMMS_MICROSOFT_CLIENT_ID = 'fixture-microsoft-client'
    process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN_ORIGIN
    t.after(() => {
      clearConnectors()
      if (clientId === undefined) delete process.env.NESSIE_COMMS_MICROSOFT_CLIENT_ID
      else process.env.NESSIE_COMMS_MICROSOFT_CLIENT_ID = clientId
      if (adminOrigin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
      else process.env.NESSIE_ADMIN_PUBLIC_URL = adminOrigin
    })
    const scopes = ['Mail.Read', 'User.Read']
    registerConnector('microsoft', () => ({
      provider: 'microsoft',
      connect: async () => ({
        externalTenantId: 'fixture-tenant', externalUserId: accountAddress, providerAccountId: 'fixture-account',
        grantedScopes: scopes, credential: { accessToken: 'fixture-access-token', scopes },
      }),
    }) as CommunicationsConnector)
    await withMetaFixture(async f => {
      let close: (() => Promise<void>) | undefined
      try {
        const world = await pairedChannels(t, f, cleanup => { close = cleanup })
        await exercise(world)
      } finally {
        await close?.()
      }
    })
  })
}

channelTest('paired email channels share mailbox activation, grants and activity with the browser', async ({
  prisma, organizationId, teamId, memberId, outsiderId, mailbox, assigned, questionChannel,
  call, otherTeam, member, noClients, readOnly, browserGet, restoreMailbox, broadcasts,
}) => {
  const available = await call('channel_mailboxes_list')
  assert.ok(available.data.availableMailboxes.some((row: { id: string }) => row.id === mailbox.id))
  assert.equal((await member('channel_email_add', { mailboxConnectionId: mailbox.id })).data.code, 'NOT_FOUND')
  const added = await call('channel_email_add', { mailboxConnectionId: mailbox.id })
  assert.equal(added.failed, false, JSON.stringify(added.data))
  const { id: endpointId } = added.data
  const path = `/api/v1/comms/endpoints/${endpointId}`
  assert.equal((await call('channel_email_add', { mailboxConnectionId: mailbox.id })).data.id, endpointId)
  const detail = await call('channel_get', { endpointId })
  const { role, ...record } = detail.data
  assert.equal(role, 'manager')
  assert.equal(record.canManage, true)
  assert.equal(record.historyComplete, false)
  assert.deepEqual(record, await browserGet(path))
  const listed = await call('channel_list')
  assert.deepEqual(listed.data.channels.find((row: { id: string }) => row.id === endpointId), detail.data)
  assert.equal((await member('channel_get', { endpointId })).data.canManage, false)
  assert.equal((await otherTeam('channel_get', { endpointId })).data.code, 'NOT_FOUND')
  const syncHistory = { endpointId, action: 'sync', history: true }
  assert.equal((await member('channel_update', syncHistory)).data.code, 'SYNC_FORBIDDEN')
  assert.equal((await call('channel_update', syncHistory)).data.code, 'MAILBOX_SYNC_FAILED')
  restoreMailbox()
  assert.ok((await call('channel_get', { endpointId })).data.lastSyncAttemptAt)
  assert.equal((await call('channel_email_activate', {
    endpointId, priorSenderStoppedAt: new Date().toISOString(), handoverReference: 'Support cutover',
  })).data.code, 'HANDOVER_NOT_READY')

  const managementReads = [
    ['channel_access_get', { endpointId, mode: 'grants' }],
    ['channel_access_get', { endpointId, mode: 'candidates' }],
    ['channel_agents_get', { endpointId, mode: 'candidates' }],
    ['channel_activity_get', { endpointId }],
  ] as const
  for (const [suffix, args] of managementReads) {
    assert.equal((await member(suffix, args)).data.code, 'NOT_FOUND', suffix)
  }
  assert.deepEqual((await call('channel_access_get', { endpointId, mode: 'candidates' })).data,
    await browserGet(`${path}/grant-candidates`))
  const grant = { endpointId, action: 'grant_set', userId: outsiderId, role: 'responder' }
  const removeGrant = { endpointId, action: 'remove', userId: outsiderId, remove: true }
  const setMonitor = { endpointId, action: 'monitor_set', monitorUserId: memberId }
  assert.equal((await readOnly('channel_access_set', grant)).data.scope, 'clients_write')
  assert.equal((await call('channel_access_set', grant)).data.role, 'responder')
  assert.deepEqual((await call('channel_access_get', { endpointId })).data, await browserGet(`${path}/grants`))
  broadcasts.length = 0
  assert.equal((await call('channel_access_set', removeGrant)).data.removed, true)
  assert.deepEqual(broadcasts, [{ scope: [{ kind: 'team', organizationId, teamId }],
    message: { event: 'comms.contacts.updated', data: {} } }])
  assert.equal((await call('channel_access_set', { ...setMonitor, monitorUserId: outsiderId })).data.code,
    'MONITOR_GRANT_REQUIRED')
  assert.equal((await call('channel_access_set', setMonitor)).data.monitorUserId, memberId)
  assert.deepEqual((await call('channel_access_get', { endpointId })).data, await browserGet(`${path}/grants`))

  assert.deepEqual((await call('channel_agents_get', { endpointId, mode: 'candidates' })).data,
    await browserGet(`${path}/agent-candidates`))
  const agentSettings = { endpointId, action: 'set', agentId: assigned.id, mode: 'draft', questionChannelId: questionChannel.id }
  assert.equal((await member('channel_agent_set', agentSettings)).data.code, 'NOT_FOUND')
  const assignedAgent = await call('channel_agent_set', agentSettings)
  assert.equal(assignedAgent.failed, false, JSON.stringify(assignedAgent.data))
  const historySync = await call('channel_update', syncHistory)
  assert.equal(historySync.failed, false, JSON.stringify(historySync.data))
  assert.equal(historySync.data.historyComplete, true)
  const liveSync = await call('channel_update', { ...syncHistory, history: false })
  assert.equal(liveSync.failed, false, JSON.stringify(liveSync.data))
  const synced = await browserGet(path) as { historyComplete: boolean; lastSyncedAt: string | null }
  assert.equal(synced.historyComplete, true)
  assert.ok(synced.lastSyncedAt)
  assert.equal((await call('channel_email_activate', {
    endpointId, priorSenderStoppedAt: new Date().toISOString(), handoverReference: 'Support cutover',
  })).data.activated, true)
  assert.equal((await browserGet(path) as { repliesEnabled: boolean }).repliesEnabled, true)
  const agents = (await call('channel_agents_get', { endpointId })).data
  assert.equal(agents.agents[0].questionChannelId, questionChannel.id)
  assert.deepEqual(agents, await browserGet(`${path}/agents`))
  const thread = await prisma.thread.findFirstOrThrow({ where: { channelId: agents.roomChannelId } })
  await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', content: 'Fixture activity' } })
  const { meta: historyPage, ...history } = (await call('channel_activity_get', { endpointId })).data
  assert.equal(history.threads[0].id, thread.id)
  assert.ok(historyPage)
  assert.deepEqual(history, await browserGet(`${path}/activity/threads`))
  assert.deepEqual((await call('channel_activity_get', { endpointId, threadId: thread.id })).data,
    await browserGet(`${path}/activity?thread=${thread.id}`))
  assert.equal((await otherTeam('channel_activity_get', { endpointId })).data.code, 'NOT_FOUND')
  assert.equal((await otherTeam('channel_activity_get', { endpointId, threadId: thread.id })).data.code, 'NOT_FOUND')
  assert.equal((await member('channel_get', { endpointId })).data.canManage, false)
  assert.equal((await member('channel_activity_get', { endpointId })).data.threads[0].id, thread.id)
  assert.equal((await member('channel_activity_get', { endpointId, threadId: thread.id })).data.threadId, thread.id)

  const clientsOnlyAddress = `disconnect-${randomUUID()}@example.test`
  const clientsOnly = await prisma.mailboxConnection.create({ data: {
    organizationId, teamId, label: 'Clients-only mailbox', address: clientsOnlyAddress, username: clientsOnlyAddress,
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
    status: 'active', lastVerifiedAt: new Date(), clientsOnly: true, createdByUserId: memberId,
  } })
  const enrolled = await call('channel_email_add', { mailboxConnectionId: clientsOnly.id })
  assert.equal(enrolled.failed, false, JSON.stringify(enrolled.data))
  const disconnectEmail = { endpointId: enrolled.data.id, action: 'disconnect', confirm: true }
  assert.equal((await member('channel_update', disconnectEmail)).data.code, 'NOT_FOUND')
  assert.equal((await call('channel_update', disconnectEmail)).data.disconnected, true)
  assert.equal((await browserGet(`/api/v1/comms/endpoints/${enrolled.data.id}`) as { status: string }).status, 'disconnected')

  const readCalls = [
    ['channel_list', {}], ['channel_get', { endpointId }], ['channel_mailboxes_list', {}],
    ...managementReads, ['channel_activity_get', { endpointId, threadId: thread.id }],
  ] as const
  await Promise.all(readCalls.map(async ([suffix, args]) => {
    assert.equal((await noClients(suffix, args)).data.scope, 'clients_read', suffix)
  }))
  const writeCalls = [
    ['channel_email_add', { mailboxConnectionId: mailbox.id }], ['channel_update', syncHistory],
    ['channel_access_set', grant], ['channel_access_set', removeGrant], ['channel_access_set', setMonitor],
    ['channel_email_activate', { endpointId, priorSenderStoppedAt: new Date().toISOString(), handoverReference: 'Support cutover' }],
    ['channel_agent_set', agentSettings],
  ] as const
  await Promise.all(writeCalls.map(async ([suffix, args]) => {
    assert.equal((await readOnly(suffix, args)).data.scope, 'clients_write', suffix)
  }))
})

channelTest('paired provider connections share consent, callbacks and channel state with the browser', async ({
  f, base, teamId, foreignTeam, call, otherTeam, member, readOnly, noClients, browserGet,
}) => {
  const metaStart = { provider: 'meta' }
  assert.equal((await member('channel_connect_start', metaStart)).data.code, 'FORBIDDEN')
  const started = await call('channel_connect_start', metaStart)
  assert.equal(started.failed, false, JSON.stringify(started.data))
  const consent = new URL(started.data.authorizeUrl)
  assert.equal(consent.hostname, 'www.facebook.com')
  const { sessionId } = started.data
  const metaResult = { provider: 'meta', sessionId }
  assert.equal((await call('channel_connect_get', metaResult)).data.status, 'pending')
  assert.equal((await member('channel_connect_get', metaResult)).data.code, 'NOT_FOUND')
  const callback = new URL('/api/comms/meta/callback', base)
  callback.search = new URLSearchParams({ code: 'test-provider-code', state: consent.searchParams.get('state')! }).toString()
  assert.equal((await fetch(callback, { redirect: 'manual' })).status, 302)
  const selection = { sessionId, targetTeamId: teamId, repliesEnabled: false,
    selections: [{ pageId: f.pageId, facebook: true, instagram: false }] }
  assert.equal((await call('channel_connect_get', metaResult)).data.pages[0].pageId, f.pageId)
  assert.equal((await call('meta_connect_complete', { ...selection, targetTeamId: foreignTeam.id })).data.code, 'TEAM_FORBIDDEN')
  const foundElsewhere = await otherTeam('channel_connect_get', metaResult)
  assert.deepEqual(foundElsewhere.data.pages[0].facebook,
    { available: false, reason: 'connected_elsewhere', endpointId: null })
  assert.equal((await otherTeam('meta_connect_complete', { ...selection, targetTeamId: foreignTeam.id }))
    .data.code, 'ACCOUNT_CONNECTED_ELSEWHERE')
  assert.equal((await call('meta_connect_complete', selection)).data.endpoints[0].id, f.facebookEndpointId)
  assert.equal((await call('meta_connect_complete', selection)).data.code, 'SESSION_NOT_READY')

  const facebook = { endpointId: f.facebookEndpointId }
  assert.equal((await call('channel_update', { ...facebook, action: 'sync', history: false })).data.queued, true)
  const facebookPath = `/api/v1/comms/endpoints/${f.facebookEndpointId}`
  assert.equal((await browserGet(facebookPath) as { syncHealthCode: string }).syncHealthCode, 'catching_up')
  const setReplies = { ...facebook, action: 'replies_set', enabled: true }
  assert.equal((await member('channel_update', setReplies)).data.code, 'NOT_FOUND')
  assert.equal((await call('channel_update', setReplies)).data.repliesEnabled, true)
  assert.equal((await browserGet(facebookPath) as { repliesEnabled: boolean }).repliesEnabled, true)
  const disconnectFacebook = { ...facebook, action: 'disconnect', confirm: true }
  assert.equal((await member('channel_update', disconnectFacebook)).data.code, 'NOT_FOUND')
  assert.equal((await call('channel_update', disconnectFacebook)).data.disconnected, true)
  assert.equal((await browserGet(facebookPath) as { status: string }).status,
    'disconnected')
  const imapStart = { provider: 'imap_smtp' }
  const microsoftResult = { provider: 'microsoft' }
  assert.equal((await call('channel_connect_start', imapStart)).data.formUrl,
    `${ADMIN_ORIGIN}/comms/accounts`)
  assert.equal((await readOnly('channel_connect_start', microsoftResult)).data.scope, 'clients_write')
  const browserStart = await fetch(new URL('/api/v1/comms/connections/microsoft/start', base), {
    method: 'POST',
    headers: { authorization: 'Bearer browser-fixture', 'content-type': 'application/json' },
    body: JSON.stringify({ loginHint: accountAddress }),
  })
  assert.equal(browserStart.status, 200)
  const { data: browserConsent } = await browserStart.json() as { data: { authorizeUrl: string } }
  assert.equal(new URL(browserConsent.authorizeUrl).searchParams.get('login_hint'), accountAddress)
  const microsoft = await call('channel_connect_start', { ...microsoftResult, loginHint: accountAddress })
  assert.equal(microsoft.failed, false, JSON.stringify(microsoft.data))
  const microsoftConsent = new URL(microsoft.data.authorizeUrl)
  assert.equal(microsoftConsent.hostname, 'login.microsoftonline.com')
  const mailCallback = new URL('/api/comms/connections/microsoft/callback', base)
  mailCallback.search = new URLSearchParams({
    code: 'test-provider-code', state: microsoftConsent.searchParams.get('state')!,
  }).toString()
  const returned = await fetch(mailCallback, { redirect: 'manual' })
  assert.match(returned.headers.get('location') ?? '', /connected=microsoft/)
  const mailboxResult = await call('channel_connect_get', microsoftResult)
  assert.equal(mailboxResult.data.connections[0].externalUserId, accountAddress)
  assert.deepEqual(mailboxResult.data, await browserGet('/api/v1/comms/connections'))
  assert.deepEqual((await member('channel_connect_get', microsoftResult)).data, { connections: [] })

  await Promise.all([metaResult, microsoftResult].map(async args => {
    assert.equal((await noClients('channel_connect_get', args)).data.scope, 'clients_read', args.provider)
  }))
  const writeCalls = [
    ['channel_update', setReplies], ['channel_update', disconnectFacebook],
    ['channel_connect_start', metaStart], ['meta_connect_complete', selection], ['channel_connect_start', imapStart],
  ] as const
  await Promise.all(writeCalls.map(async ([suffix, args]) => {
    assert.equal((await readOnly(suffix, args)).data.scope, 'clients_write', suffix)
  }))
})
