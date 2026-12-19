import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { McpAuthError, type McpClientManager } from '@nessie/mcp-client'
import {
  isRejectedMcpCredential, recordTriggerMcpDependency, recordMcpCredentialFailure, offerAppConnectionRecovery,
  type AppConnectContext,
} from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { runAppConnectRequestTool } from '../../worker/src/run/pa-tools/app-setup.js'
import { createConsumedSourceSink } from '../../worker/src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'
import { createMcpCredentialRecovery } from '../../worker/src/run/mcp-credential-recovery.js'
import { getAppConnectionRequestPresenter } from '../src/services/app-connection-request-presenter.js'
import { resumeAppConnectionRecovery, submitAppConnectionRequestSecret } from '../src/services/app-connection-recovery-actions.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('only typed HTTP 401 proves credential rejection', () => {
  assert.equal(isRejectedMcpCredential(new McpAuthError('rejected', { statusCode: 401 })), true)
  assert.equal(isRejectedMcpCredential(new McpAuthError('not permitted', { statusCode: 403 })), false)
  assert.equal(isRejectedMcpCredential(new McpAuthError('HTTP 401 unauthorized')), false)
  assert.equal(isRejectedMcpCredential(new Error('token expired')), false)
})

databaseTest('ordinary-agent recovery is private, exact-credential scoped and resumes once with catch-up', async (t) => {
  const prisma = new PrismaClient()
  let completed = false
  const fixtureScope: Record<string, string> = {}
  t.after(async () => {
    try {
      if (!completed) {
        t.diagnostic(JSON.stringify({ retainedRecoveryFixture: fixtureScope }))
        return
      }
      const ids = [watched.id, paused.id, colleague.id]
      await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id} OR payload->>'triggerId' IN (${watched.id}, ${paused.id}, ${colleague.id})`
      await prisma.agentAppConnectionRequest.deleteMany({ where: { organizationId: organization.id } })
      await prisma.runThreadPendingMessage.deleteMany({ where: { threadId: thread.id } })
      await prisma.agentTriggerDelivery.deleteMany({ where: { triggerId: { in: ids } } })
      await prisma.run.deleteMany({ where: { threadId: thread.id } })
      await prisma.task.deleteMany({ where: { organizationId: organization.id } })
      await prisma.agentTrigger.deleteMany({ where: { id: { in: ids } } })
      await prisma.message.deleteMany({ where: { threadId: thread.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    } finally {
      await prisma.$disconnect()
    }
  })
  const organization = await prisma.organization.create({ data: { name: `recovery-${randomUUID()}` } })
  fixtureScope.organizationId = organization.id
  const project = await prisma.project.create({ data: { name: 'Recovery project', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Recovery team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@recovery.test`, displayName: 'Requester' } })
  fixtureScope.userId = user.id
  const other = await prisma.user.create({ data: { email: `${randomUUID()}@recovery.test`, displayName: 'Colleague' } })
  fixtureScope.otherUserId = other.id
  const channel = await prisma.channel.create({ data: { label: 'Shared work', slug: randomUUID(),
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId: organization.id, agentKind: 'shared' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  await prisma.organizationMember.createMany({ data: [user, other].map((person) => ({
    organizationId: organization.id, userId: person.id, role: 'member' as const,
  })) })
  await prisma.teamMember.createMany({ data: [user, other].map((person) => ({
    teamId: team.id, userId: person.id, role: 'member' as const,
  })) })
  await prisma.channelMember.createMany({
    data: [user, other].map((person) => ({ channelId: channel.id, userId: person.id })),
  })
  const catalog = await prisma.mcpCatalogEntry.create({ data: { name: `recovery-${randomUUID()}`, label: 'Linear fixture',
    description: 'Issue tracking fixture', protocol: 'http', authMethod: 'bearer', authConfig: { method: 'bearer' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' }, createdBy: user.id,
    organizationId: organization.id, status: 'published', visibility: 'public', moderationState: 'approved', trustLevel: 'verified' } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, organizationId: organization.id,
    scopeType: 'channel', scopeId: channel.id, installedBy: user.id, lifecycleState: 'active' } })
  const failedRef = `secret_${randomUUID()}`
  const otherRef = `secret_${randomUUID()}`
  await prisma.mcpServerCredentialOverride.createMany({ data: [
    { instanceId: instance.id, principalType: 'user', principalId: user.id, credentialRef: failedRef },
    { instanceId: instance.id, principalType: 'user', principalId: other.id, credentialRef: otherRef },
  ] })
  await prisma.policyRule.create({ data: { organizationId: organization.id, scope: 'organization', createdBy: user.id,
    scopeId: organization.id, resourceType: 'agent', action: 'invoke', effect: 'allow',
    bindings: { create: { actorType: 'role', actorId: 'member' } } } })
  const actor = (personId: string): AuthorizedActionContext => ({ actor: { actorType: 'user', actorId: personId, roles: ['member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
  } as AuthorizedActionContext)
  const makeTrigger = (personId: string, enabled = true) => prisma.agentTrigger.create({ data: {
    agentId: agent.id, type: 'interval', enabled, status: enabled ? 'active' : 'paused',
    targetChannelId: channel.id, targetThreadId: thread.id, description: 'Review changed issues',
    config: { interval_minutes: 15, prompt: 'Review changed issues', launchOrigin: {
      userId: personId, organizationId: organization.id, teamId: team.id, projectId: project.id,
    } },
  } })
  const watched = await makeTrigger(user.id)
  const paused = await makeTrigger(user.id, false)
  const colleague = await makeTrigger(other.id)
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, triggerId: watched.id, status: 'completed' } })
  for (const routine of [watched, paused]) await recordTriggerMcpDependency(prisma, {
    instanceId: instance.id, credentialRef: failedRef, triggerId: routine.id,
  })
  await recordTriggerMcpDependency(prisma, {
    instanceId: instance.id, credentialRef: otherRef, triggerId: colleague.id,
  })
  const recovery = createMcpCredentialRecovery(prisma, {
    organizationId: organization.id, agentId: agent.id, userId: user.id,
    run: { triggerId: watched.id, threadId: thread.id, runId: run.id } })
  const rejectedUse = { instanceId: instance.id, credentialRef: failedRef }
  assert.equal(await recovery.reject(rejectedUse, new McpAuthError('forbidden', { statusCode: 403 })), false)
  assert.equal(await recovery.reject(rejectedUse, new Error('timeout HTTP401 in prose')), false)
  assert.equal(await prisma.mcpCredentialFailure.count({ where: { instanceId: instance.id } }), 0)
  await Promise.all([recordMcpCredentialFailure(prisma, { instanceId: instance.id, credentialRef: failedRef }),
    recordMcpCredentialFailure(prisma, { instanceId: instance.id, credentialRef: failedRef })])
  assert.equal(await recovery.reject(rejectedUse, new McpAuthError('rejected', { statusCode: 401 })), true)
  await assert.rejects(recovery.admit(rejectedUse))
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: watched.id } })
  assert.equal(stopped.status, 'needs_reauthorization')
  assert.equal(stopped.healthRevision, 1)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: paused.id } })).status, 'paused')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: colleague.id } })).enabled, true)
  assert.equal(await recordTriggerMcpDependency(prisma, {
    instanceId: instance.id, credentialRef: failedRef, triggerId: watched.id,
  }), false)
  const use = { instanceId: instance.id, credentialRef: failedRef, organizationId: organization.id,
    current: { agentId: agent.id, threadId: thread.id, userId: user.id, originRunId: run.id, triggerId: watched.id } }
  await Promise.all([offerAppConnectionRecovery(prisma, use), offerAppConnectionRecovery(prisma, use)])
  const requests = await prisma.agentAppConnectionRequest.findMany({ where: { organizationId: organization.id } })
  assert.equal(requests.length, 1)
  const request = requests[0]!
  const card = await getAppConnectionRequestPresenter(prisma, actor(user.id), request.id)
  assert.equal(card?.action, 'reconnect')
  assert.equal(card?.recovery?.pausedRoutineCount, 1)
  const siblingProject = await prisma.project.create({ data: {
    name: 'Sibling recovery team', organizationId: organization.id,
  } })
  const sibling = await prisma.team.create({ data: { name: 'Sibling recovery team', projectId: siblingProject.id } })
  await prisma.project.update({ where: { id: siblingProject.id }, data: { teamId: sibling.id } })
  await prisma.mcpServerInstance.update({ where: { id: instance.id },
    data: { scopeType: 'organization', scopeId: organization.id } })
  const siblingActor = actor(user.id)
  siblingActor.tenant.teamId = sibling.id as typeof siblingActor.tenant.teamId
  assert.equal(await getAppConnectionRequestPresenter(prisma, siblingActor, request.id), null,
    'even a shared organization connector cannot expose another selected team’s recovery thread')
  await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeType: 'channel', scopeId: channel.id } })
  assert.equal(await getAppConnectionRequestPresenter(prisma, actor(other.id), request.id), null)
  assert.doesNotMatch(JSON.stringify(card), /secret_|credentialRef|authorizationUrl/)
  const metadata = (await prisma.message.findUniqueOrThrow({ where: { id: request.messageId } })).metadata
  assert.deepEqual((metadata as { appSetupCard: unknown }).appSetupCard, { card: {
    kind: 'app_connect_request', requestId: request.id, schemaVersion: 1,
  } })
  const offerContext = { prisma, actorContext: actor(user.id), agentId: agent.id, channel,
    run: { ...run, interactive: true, originatingUserId: user.id },
    runContext: { agent, channel, run, boundAgentIds: [agent.id], consumedSources: createConsumedSourceSink() },
    realtimeTransport: { publishWs: async () => undefined },
  } as unknown as BuiltinToolRuntimeContext
  await assert.rejects(runAppConnectRequestTool({ ...offerContext, run: { ...offerContext.run, interactive: false } },
    { candidateCatalogEntryIds: [catalog.id], reason: 'Track changed issues' }))
  await Promise.all([runAppConnectRequestTool(offerContext, { candidateCatalogEntryIds: [catalog.id], reason: 'Track issues' }),
    runAppConnectRequestTool(offerContext, { candidateCatalogEntryIds: [catalog.id], reason: 'Track issues' })])
  const initialOffers = await prisma.agentAppConnectionRequest.findMany({
    where: { organizationId: organization.id, recoveryCredentialRef: null },
  })
  assert.equal(initialOffers.length, 1)
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor(user.id), initialOffers[0]!.id))?.action, 'begin')
  assert.equal((await prisma.agentAppConnectionRequest.findUniqueOrThrow({ where: { id: request.id } })).status, 'offered')
  let failProbe = false
  const secretWrites: string[] = []
  const context = { actorContext: actor(user.id), oauth: { secretStore: { put: async () => {
    const ref = `secret_${randomUUID()}`; secretWrites.push(ref); return ref
  } } }, secretResolver: { resolve: async () => ({ accessToken: 'fixture-token' }) },
    managerFactory: () => ({ open: async () => { if (failProbe) throw new Error('offline'); return 'fixture' },
      listTools: async () => [], close: async () => undefined, closeAll: async () => undefined,
    } as unknown as McpClientManager),
  } as AppConnectContext
  await assert.rejects(resumeAppConnectionRecovery(prisma, context, request.id))
  await prisma.agentAppConnectionRequest.update({ where: { id: request.id }, data: { status: 'needs_secret' } })
  await assert.rejects(submitAppConnectionRequestSecret(prisma, { ...context, actorContext: actor(other.id) },
    request.id, 'wrong-user-fixture-key'))
  assert.equal(secretWrites.length, 0)
  failProbe = true
  await assert.rejects(submitAppConnectionRequestSecret(prisma, context, request.id, 'invalid-evaluation-key'))
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor(user.id), request.id))?.status, 'needs_secret')
  failProbe = false
  await submitAppConnectionRequestSecret(prisma, context, request.id, 'evaluation-only-replacement-key')
  assert.equal(secretWrites.length, 2)
  assert.doesNotMatch(JSON.stringify(await prisma.message.findMany({ where: { threadId: thread.id } })),
    /evaluation-only-replacement-key|wrong-user-fixture-key/)
  await prisma.agentBinding.deleteMany({ where: { agentId: agent.id, channelId: channel.id } })
  assert.equal(await getAppConnectionRequestPresenter(prisma, actor(user.id), request.id), null)
  await assert.rejects(resumeAppConnectionRecovery(prisma, context, request.id))
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor(user.id), request.id))?.action, 'resume')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: watched.id } })).enabled, false)
  const channelDeny = await prisma.policyRule.create({ data: { organizationId: organization.id, scope: 'channel',
    scopeId: channel.id, createdBy: user.id, resourceType: 'agent', action: 'invoke', effect: 'deny',
    bindings: { create: { actorType: 'role', actorId: 'member' } },
  } })
  await assert.rejects(resumeAppConnectionRecovery(prisma, context, request.id), /can no longer run/)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: watched.id } })).enabled, false)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: watched.id } }), 0)
  await prisma.policyRule.delete({ where: { id: channelDeny.id } })
  failProbe = true
  await assert.rejects(resumeAppConnectionRecovery(prisma, context, request.id))
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: watched.id } }), 0)
  failProbe = false
  const results = await Promise.all([
    resumeAppConnectionRecovery(prisma, context, request.id), resumeAppConnectionRecovery(prisma, context, request.id),
  ])
  assert.equal(results.reduce((sum, value) => sum + value.resumedCount, 0), 1)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: watched.id } })).enabled, true)
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: watched.id } }), 1)
  assert.equal(await prisma.auditLog.count({ where: { organizationId: organization.id, action: 'trigger.reauthorized' } }), 1)
  const delivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: watched.id } })
  assert.equal((delivery.payload as { recovery: { catchUp: boolean } }).recovery.catchUp, true)
  assert.equal((await getAppConnectionRequestPresenter(prisma, actor(user.id), request.id))?.action, 'none')
  completed = true
})

databaseTest('one failure, one card: a routine run is answered where the routine reports, a person\'s turn where it ran',
  async (t) => {
    const prisma = new PrismaClient()
    const organization = await prisma.organization.create({ data: { name: `recovery-place-${randomUUID()}` } })
    const user = await prisma.user.create({ data: { email: `${randomUUID()}@recovery.test`, displayName: 'Requester' } })
    t.after(async () => {
      await prisma.agentAppConnectionRequest.deleteMany({ where: { organizationId: organization.id } })
      await prisma.run.deleteMany({ where: { agent: { organizationId: organization.id } } })
      await prisma.agentTrigger.deleteMany({ where: { agent: { organizationId: organization.id } } })
      await prisma.message.deleteMany({ where: { thread: { channel: { organizationId: organization.id } } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({ data: { name: 'Recovery place', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 'Recovery place', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
    const channel = await prisma.channel.create({ data: { label: 'Work', slug: randomUUID(),
      organizationId: organization.id, projectId: project.id, teamId: team.id } })
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
    const ranIn = await prisma.thread.create({ data: { channelId: channel.id } })
    const reportsTo = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId: organization.id, agentKind: 'shared' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const catalog = await prisma.mcpCatalogEntry.create({ data: { name: `recovery-${randomUUID()}`, label: 'Linear fixture',
      description: 'Issue tracking fixture', protocol: 'http', authMethod: 'bearer', authConfig: { method: 'bearer' },
      defaultTransportConfig: { transport: 'http', url: 'https://example.com/mcp' }, createdBy: user.id,
      organizationId: organization.id, status: 'published', visibility: 'public', moderationState: 'approved', trustLevel: 'verified' } })
    const instance = await prisma.mcpServerInstance.create({ data: { catalogEntryId: catalog.id,
      organizationId: organization.id, scopeType: 'channel', scopeId: channel.id, installedBy: user.id, lifecycleState: 'active' } })
    const credentialRef = `secret_${randomUUID()}`
    // A routine that reports into a conversation other than the thread its failing run was in.
    const routine = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'interval', enabled: true,
      status: 'active', targetChannelId: channel.id, targetThreadId: ranIn.id, reportThreadId: reportsTo.id,
      config: { interval_minutes: 15, prompt: 'Review changed issues', launchOrigin: {
        userId: user.id, organizationId: organization.id, teamId: team.id, projectId: project.id } } } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: ranIn.id, triggerId: routine.id,
      status: 'completed' } })
    await recordTriggerMcpDependency(prisma, { instanceId: instance.id, credentialRef, triggerId: routine.id })
    await recordMcpCredentialFailure(prisma, { instanceId: instance.id, credentialRef })
    const failure = { instanceId: instance.id, credentialRef, organizationId: organization.id }
    await offerAppConnectionRecovery(prisma, { ...failure,
      current: { agentId: agent.id, threadId: ranIn.id, userId: user.id, originRunId: run.id, triggerId: routine.id } })
    const cards = await prisma.agentAppConnectionRequest.findMany({ where: { organizationId: organization.id } })
    assert.deepEqual(cards.map(card => card.threadId), [reportsTo.id],
      'the routine\'s failure is answered once, in the conversation it reports to')
    // A person's own turn has no routine to place it: answered where it ran.
    const turn = await prisma.run.create({ data: { agentId: agent.id, threadId: ranIn.id, status: 'completed' } })
    await offerAppConnectionRecovery(prisma, { ...failure,
      current: { agentId: agent.id, threadId: ranIn.id, userId: user.id, originRunId: turn.id, triggerId: null } })
    assert.deepEqual((await prisma.agentAppConnectionRequest.findMany({ where: { organizationId: organization.id },
      orderBy: { createdAt: 'asc' } })).map(card => card.threadId).sort(), [ranIn.id, reportsTo.id].sort())
  })
