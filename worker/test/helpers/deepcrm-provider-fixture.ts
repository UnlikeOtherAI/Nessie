import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'

import { DEEPCRM_CATALOG_ID } from '@nessie/config'
import { callInstanceTool, fingerprintMcpToolDescriptor } from '@nessie/mcp-manage'
import type { McpClientManager } from '@nessie/mcp-client'
import { createDeepCrmMcpIdentityService } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildMcpToolset } from '../../src/run/mcp-toolset.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { notificationWorkerFixture } from './notification-worker-fixture.js'
import { DEEPCRM_FIXTURE_URL, installFixturePublicConnectors } from './public-connector-fixture.js'

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const toolName = 'mcp_crm_original_fixture'
const inputSchema = { type: 'object', properties: {} }
const description = 'Original private CRM operation'
export const CONTROLLED_DEEPCRM_APP_KEY = 'dck_CONTROLLED_TEST_APP_KEY_0123456789'

/** Real original human/job/agent/grant/descriptor. Only live UOA and provider network I/O are controlled. */
export const deepCrmProviderFixture = async () => {
  const previous = Object.fromEntries(['NESSIE_DEEPCRM_MCP_URL', 'UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'UOA_BASE_URL'].map((key) => [key, process.env[key]]))
  const restoreEnvironment = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  process.env.NESSIE_DEEPCRM_MCP_URL = DEEPCRM_FIXTURE_URL
  const f = await (async () => {
    try {
      await installFixturePublicConnectors()
      return await notificationWorkerFixture({ runQueueDeadlineMs: 120_000 })
    } catch (error) { restoreEnvironment(); throw error }
  })()
  Object.assign(process.env, { UOA_DOMAIN: f.settings.sourceDomain, UOA_CONFIG_URL: f.settings.configUrl,
    UOA_CONFIG_JWT_KID: f.settings.kid, UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(f.settings.privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: f.settings.clientSecret, UOA_BASE_URL: f.settings.authBaseUrl })
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  const person = f.recipient
  const fingerprint = fingerprintMcpToolDescriptor({ annotations: {}, name: toolName, description,
    inputSchema, outputSchema: null })
  const close = async () => {
    let failure: unknown
    try {
      await f.fixture.productTeamEnablement.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.toolGrant.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.toolRegistryEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpServerInstance.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.connectorUsageEvent.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.task.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.run.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.message.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.thread.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agentBinding.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.channel.deleteMany({ where: { organizationId: own.organizationId } })
    } catch (error) { failure = error }
    try { await f.close() } catch (error) { failure ??= error } finally { restoreEnvironment() }
    if (failure) throw failure
  }
  try {
  const seeded = await f.runAs(person, async () => {
    const agent = await f.db.agent.create({ data: { ...own, name: 'Original private CRM agent',
      ownerUserId: person.userId, visibility: 'private' } })
    const channel = await f.db.channel.create({ data: { ...own, projectId: f.project.id,
      label: 'Original private CRM conversation', slug: `deepcrm-${randomUUID()}`, type: 'dm', visibility: 'private',
      dmKey: `agent:${own.organizationId}:${person.userId}:${agent.id}` } })
    await f.db.channelMember.create({ data: { ...own, channelId: channel.id, userId: person.userId } })
    await f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id } })
    const thread = await f.db.thread.create({ data: { ...own, channelId: channel.id, agentId: agent.id, title: 'Original CRM source' } })
    const message = await f.db.message.create({ data: { ...own, threadId: thread.id,
      userId: person.userId, role: 'user', content: 'Read my original CRM records.' } })
    const run = await f.db.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
      principalUserId: person.userId, status: 'running', executorToken: randomUUID() } })
    const task = await f.db.task.create({ data: { ...own, agentId: agent.id, projectId: f.project.id, runId: run.id } })
    const instance = await f.db.mcpServerInstance.create({ data: { ...own,
      catalogEntryId: DEEPCRM_CATALOG_ID, scopeType: 'team', scopeId: own.teamId,
      installedBy: person.userId, lifecycleState: 'active' } })
    const row = await f.db.toolRegistryEntry.create({ data: { ...own, dataKind: 'TEAM_TOOL',
      scopeKey: `mcp:${own.organizationId}:team:${own.teamId}`, toolId: `mcp:${instance.id}:${toolName}`,
      label: toolName, description, overview: description, inputSchema,
      metadata: { requiresExplicitGrant: true, mcpToolDescriptorAnnotations: {}, deepCrm: { group: null, access: 'explicit' } },
      handlerKind: 'mcp', source: 'mcp_remote', transport: 'mcp', status: 'active', mcpInstanceId: instance.id,
      transportConfig: { transport: 'mcp', serverId: instance.id, toolName } } })
    const grant = await f.db.toolGrant.create({ data: { ...own, toolId: row.id, agentId: agent.id,
      state: 'allowed', source: 'agent_override', config: { descriptorFingerprint: fingerprint } } })
    const enablement = await f.db.productTeamEnablement.create({ data: { ...own, productSlug: 'deep-crm', enabled: true,
      externalOrgId: f.org.externalOrgId, externalTeamId: f.teams[0]!.externalTeamId,
      configuredByUserId: person.userId } })
    return { channel, agent, thread, message, run, task, instance, row, grant, enablement }
  })
  const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.userId },
    tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: f.project.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: { subject: person.subject, tokenVersion: 7,
      organizationId: f.org.externalOrgId, teamId: person.externalTeamId } } })
  const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext, agentId: seeded.agent.id,
    runId: seeded.run.id, taskId: seeded.task.id, messageId: seeded.message.id, threadId: seeded.thread.id })
  const attribution = { ...own, userId: person.userId, actorId: person.userId, actorType: 'user' as const,
    agentId: seeded.agent.id, channelId: seeded.channel.id, projectId: f.project.id,
    runId: seeded.run.id, taskId: seeded.task.id, threadId: seeded.thread.id }
  const readSigned = (token: string) => {
    const [header, body, signature] = token.split('.')
    assert.ok(header && body && signature)
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${body}`), createPublicKey(f.settings.privateKeyPem),
      Buffer.from(signature, 'base64url')), true)
    return JSON.parse(Buffer.from(body, 'base64url').toString())
  }
  const checkAssertion = (token: string) => {
    const claims = readSigned(token)
    assert.equal(claims.sub, person.subject)
    assert.equal(claims.tv, 7)
    assert.deepEqual(claims.active, { orgId: f.org.externalOrgId, teamId: person.externalTeamId })
    return claims
  }
  const directoryDeps = { resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (request: unknown, init?: RequestInit) => {
      const url = new URL(String(request)), headers = new Headers(init?.headers)
      checkAssertion(headers.get('x-uoa-subject-assertion')!)
      const base = `/org/organisations/${encodeURIComponent(f.org.externalOrgId!)}/teams/${encodeURIComponent(person.externalTeamId)}`
      if (url.pathname === `${base}/members`) return Response.json({ data: [{ subject: person.subject,
        teamId: person.externalTeamId, teamRole: 'member', identity: { displayName: 'Original CRM operator' } }],
      meta: { hasMore: false } })
      assert.equal(url.pathname, base)
      return Response.json({ id: person.externalTeamId, orgId: f.org.externalOrgId, name: 'Original CRM Team' })
    } }
  let keyReads = 0, delegationWait: (() => Promise<void>) | undefined
  const createIdentity = () => {
  const identity = createDeepCrmMcpIdentityService({ appKey: CONTROLLED_DEEPCRM_APP_KEY, settings: f.settings,
    fetchImpl: async (url, init) => {
      assert.equal(url.pathname, '/auth/token')
      const body = JSON.parse(String(init.body))
      assert.equal(body.grant_type, 'urn:ietf:params:oauth:grant-type:token-exchange')
      assert.equal(body.resource, new URL(DEEPCRM_FIXTURE_URL).origin)
      assert.equal(body.scope, 'ai.invoke'); assert.equal(body.product, 'nessie')
      checkAssertion(body.subject_token)
      const wait = delegationWait
      delegationWait = undefined
      await wait?.()
      return Response.json({ access_token: `${encode({ alg: 'RS256' })}.${encode({ sub: person.subject,
        tv: 7, active: { orgId: f.org.externalOrgId, teamId: person.externalTeamId },
        jti: randomUUID(), exp: Math.floor(Date.now() / 1000) + 300 })}.controlledProviderSignature` })
    } })
  const originalHeaders = identity.appCredentialHeaders
  identity.appCredentialHeaders = () => { keyReads += 1; return originalHeaders() }
  return identity
  }
  const assertProviderHeaders = (headers: Record<string, string>) => {
    const context = readSigned(headers['X-Nessie-Context']!), token = headers['X-UOA-Delegation']!
    const delegation = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())
    assert.equal(delegation.sub, person.subject); assert.equal(delegation.tv, 7)
    assert.deepEqual(delegation.active, { orgId: f.org.externalOrgId, teamId: person.externalTeamId })
    assert.equal(context.iss, `https://${f.settings.sourceDomain}`)
    assert.equal(context.aud, new URL(DEEPCRM_FIXTURE_URL).origin)
    assert.equal(context.sub, person.subject); assert.equal(context.actor, undefined)
    assert.equal(context.agentId, seeded.agent.id); assert.equal(context.runId, seeded.run.id)
    assert.match(context.toolCallId, /^original-deepcrm-call-/)
    assert.equal(context.tool, toolName); assert.equal(context.delegation_jti, delegation.jti)
    assert.equal(context.args_sha256, createHash('sha256').update('{}').digest('hex'))
    assert.ok(context.exp > Date.now() / 1000)
  }
  const run = <T>(body: (jobId: string) => Promise<T>) => f.runExecutionAs(person, payload, body)
  const prepare = async (manager: McpClientManager) => {
    const sink = createConsumedSourceSink()
    const identity = createIdentity()
    const toolset = await buildMcpToolset(f.prisma, own.organizationId, null, actorContext,
      { agentId: seeded.agent.id, agentKind: 'shared', channelId: seeded.channel.id }, attribution, {
        consumedSources: sink, deepCrm: { connection: { mcpUrl: DEEPCRM_FIXTURE_URL, identity }, directoryDeps,
          run: { runId: seeded.run.id, taskId: seeded.task.id, threadId: seeded.thread.id,
            messageId: seeded.message.id, interactive: true, agentName: seeded.agent.name,
            channel: { id: seeded.channel.id, projectId: f.project.id, systemChannelType: null } },
          callTool: (input) => callInstanceTool({ ...input, managerFactory: () => manager }) } })
    return { toolset, sink, dispatch: () => {
      const offered = toolset.entries.find((entry) => entry.registryEntryId === seeded.row.id)
      assert.ok(offered)
      return toolset.dispatch(offered.exposedName, {}, `original-deepcrm-call-${randomUUID()}`)
    } }
  }
  const restore = () => f.runAs(person, async () => {
    await f.db.toolGrant.update({ where: { id: seeded.grant.id }, data: { state: 'allowed' } })
    await f.db.toolRegistryEntry.update({ where: { id: seeded.row.id }, data: { inputSchema } })
    await f.db.agent.update({ where: { id: seeded.agent.id }, data: { toolPolicy: {} } })
    await f.db.mcpServerInstance.update({ where: { id: seeded.instance.id }, data: { lifecycleState: 'active' } })
    await f.db.productTeamEnablement.update({ where: { id: seeded.enablement.id }, data: { enabled: true } })
  })
  return { ...f, own, person, seeded, payload, actorContext, run, prepare, restore, close,
    assertProviderHeaders, keyReads: () => keyReads,
    holdNextDelegation: (wait?: () => Promise<void>) => { delegationWait = wait },
    usageCount: () => f.fixture.connectorUsageEvent.count({ where: { organizationId: own.organizationId,
      connectorId: seeded.instance.id, runId: seeded.run.id } }) }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}
