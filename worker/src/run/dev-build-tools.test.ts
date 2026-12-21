import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { readDevBuilds } from '@nessie/executor-manage'
import { DEV_SECTION_SCOPE, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { BellaConnections, BellaFleet, BellaJob, type AuthorizedActionContext } from '@nessie/schemas'
import { runDevBuildTool } from './dev-build-tools.js'
import { createAgentMessage, runReplyBasis, runReplyIsRestricted } from './execute/agent-message.js'
import { authorizeContextSources, currentContextSourceReceipt } from './execute/context-source-authority.js'
import { blocksExactSpaceEgress } from './execute/private-conversation-write-gate.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'
import { computeDelegatedPostBasis } from './pa-tools/tool-message-basis.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const userId = randomUUID(), agentId = randomUUID(), teamId = randomUUID(), organizationId = randomUUID()
const threadId = randomUUID(), channelId = randomUUID(), projectId = randomUUID(), messageId = randomUUID()
const toolId = 'dev_builds'

const fixture = async (mode: 'project' | 'private' | 'team' | 'pa' = 'project') => {
  const interactive = mode === 'project' || mode === 'pa'
  const pa = mode === 'pa', team = mode === 'team'
  const source = {
    actor: team ? { actorId: agentId, actorType: 'agent' } : { actorId: userId, actorType: 'user' },
    tenant: { organizationId, teamId }, actionContext: { agentId, threadId, channelId, toolId },
  } as unknown as AuthorizedActionContext
  const allowed = { status: 'allowed', entitlements: { kind: 'local' } }
  const admission = {
    prepare: async () => ({ decision: allowed, receipt: {} }),
    consume: async () => allowed,
  } as unknown as HumanAuthorityAdmission
  const actorContext = team ? source : (await prepareActorHumanAuthority(admission, source)).actorContext!
  const sink = createConsumedSourceSink()
  if (interactive) sink.openRequestedReads({ userId, messageId, scopeKeys: new Set(['project:' + projectId]) })
  const agent = { teamId, agentKind: pa ? 'personal_assistant' : 'shared', systemManaged: pa,
    parentAgentId: null, systemSlug: null, toolPolicy: { [toolId]: true } }
  const channel = { id: channelId, organizationId, owningTeamId: teamId, dmKey: null,
    archivedAt: null, deletedAt: null, type: 'standard', systemChannelType: pa ? 'personal_assistant' : null,
    projectId, project: { channelRoot: pa, archivedAt: null, deletedAt: null } }
  const triggerId = interactive ? null : randomUUID()
  const delivery = { source: 'manual', launchRevision: '1', triggerId, status: 'delivered', visibilityRevision: null }
  const live = { id: randomUUID(), threadId, agent, thread: { channel }, triggerMessageId: messageId,
    triggerId, triggerDeliveryId: interactive ? null : randomUUID(), triggerDelivery: interactive ? null : delivery,
    principalUserId: null, drainedMessageIds: [], continuationOfRunId: null, restartOfRunId: null }
  const message = { id: messageId, deletedAt: null, role: 'user', threadId, userId, metadata: { authorship: 'person' } }
  const member = { role: 'member', deactivatedAt: null }
  const trigger = { type: 'manual', config: team ? {} : { createdByUserId: userId }, agentId,
    id: triggerId, targetChannelId: channelId, targetThreadId: threadId,
    agent: { ...agent, organizationId, projectId: null },
    launchRevision: '1', enabled: true, status: 'active' }
  const prisma = {
    run: { findFirst: async () => live, findUnique: async () => live },
    agent: { findFirst: async () => agent },
    agentBinding: { count: async () => 1, findFirst: async () => ({ id: agentId }) },
    channel: { findFirst: async () => channel, count: async () => 1 },
    toolRegistryEntry: { count: async () => 0, findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] },
    message: { findMany: async () => [message] },
    project: { findUnique: async () => ({ teamId, visibility: 'public', members: [], teams: [] }) },
    team: { findFirst: async () => ({ id: teamId }) }, thread: { findUnique: async () => ({ channelId, channel }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => member, findFirst: async () => member },
    agentTrigger: { findFirst: async () => trigger, findUnique: async () => trigger },
    agentTriggerDelivery: { findFirst: async () => delivery },
    $queryRaw: async () => [{ id: triggerId, hosted: false, allowed: true }],
    $transaction: async (fn: (tx: unknown) => Promise<boolean>) => fn(prisma),
  }
  const context = { actorContext, agentId, agentKind: agent.agentKind, channel, consumedSources: sink, prisma,
    resolvedBuiltinToolIds: new Set([toolId]), executorCommandEncryptionSecret: 'test', runContext: { agent, channel },
    run: { id: live.id, threadId, messageId, interactive, originatingUserId: team ? null : userId },
  } as unknown as BuiltinToolRuntimeContext
  const reads: Parameters<NonNullable<Parameters<typeof runDevBuildTool>[3]>>[0][] = []
  const invoke = () => runDevBuildTool(context, toolId, {}, async access => {
    reads.push(access)
    return { jobs: [], workers: [], status: 'live', observedAt: 10 }
  })
  return { invoke, live, message, agent, channel, context, sink, reads, prisma, trigger }
}

test('the shared CTO uses only the live requester and room project, with private output', async () => {
  const f = await fixture()
  await f.invoke()
  assert.equal(f.reads[0]?.actor.actor.actorId, userId)
  assert.equal(f.reads[0]?.projectId, projectId)
  assert.equal(f.reads[0]?.agentRun, undefined)
  assert.deepEqual(f.sink.requestedScopes(), [])
  assert.ok(f.sink.list().some(scope => scope.scopeType === 'user' && scope.scopeId === userId))
  assert.deepEqual(f.sink.hostOutputScopes(), [{ scopeType: 'channel', scopeId: channelId }])
})

test('the real read gate refuses revoked, substituted, unrelated and cross-team sources before contacting the reader', async () => {
  for (const mutate of [
    (f: Example) => { f.agent.toolPolicy.dev_builds = false },
    (f: Example) => { f.prisma.agentBinding.count = async () => 0 },
    (f: Example) => {
      f.prisma.project.findUnique = async () => ({ teamId, visibility: 'protected', members: [], teams: [] })
    },
    (f: Example) => { f.prisma.channel.count = async () => 0 },
    (f: Example) => { f.prisma.toolRegistryEntry.count = async () => 1 },
    (f: Example) => { f.channel.owningTeamId = randomUUID() },
    (f: Example) => { f.message.userId = randomUUID() },
    (f: Example) => { f.message.metadata.authorship = 'bot' },
    (f: Example) => { f.message.threadId = randomUUID() },
    (f: Example) => { f.live.triggerMessageId = randomUUID() },
    (f: Example) => { f.context.run.batchMessageIds = [randomUUID()] },
    (f: Example) => { f.context.run.interactive = false },
    (f: Example) => { f.context.run.originatingUserId = randomUUID() },
    (f: Example) => { f.channel.project.channelRoot = true },
  ]) {
    const f = await fixture()
    mutate(f)
    await assert.rejects(f.invoke)
    assert.equal(f.reads.length, 0)
  }
})
type Example = Awaited<ReturnType<typeof fixture>>

const dev = { scopeType: DEV_SECTION_SCOPE, scopeId: teamId }
const asRun = (f: Example) => ({
  agent: { ...f.agent, id: agentId }, boundAgentIds: [agentId], channel: { ...f.channel, teamId },
  consumedSources: f.sink, run: f.live,
}) as unknown as RunContext

test('the PA home keeps personal reads and a private manual trigger carries its owner without control', async () => {
  const pa = await fixture('pa')
  await pa.invoke()
  assert.equal(pa.reads[0]?.projectId, undefined)
  pa.message.threadId = randomUUID()
  await assert.rejects(pa.invoke)
  assert.equal(pa.reads.length, 1)
  const scheduled = await fixture('private')
  await scheduled.invoke()
  assert.equal(scheduled.reads[0]?.actor.actor.actorId, userId)
  assert.equal(scheduled.reads[0]?.unattended, true)
  for (const f of [pa, scheduled]) {
    assert.deepEqual(runReplyBasis({ ...asRun(f), soleReaderUserId: userId }),
      [dev, { scopeType: 'user', scopeId: userId }])
  }
  scheduled.trigger.config = { createdByUserId: randomUUID() }
  await assert.rejects(scheduled.invoke)
})

test('a team rule cannot borrow a private owner or a missing manual invoker receipt', async () => {
  const f = await fixture('team')
  await assert.rejects(f.invoke)
  assert.equal(f.reads.length, 0)
  const privateRun = await fixture('private')
  privateRun.trigger.config = {}
  await assert.rejects(privateRun.invoke)
})

test('a team webhook needs Dev before reading and loses access on a changed delivery', async () => {
  const f = await fixture('team')
  f.trigger.type = 'webhook'
  f.context.actorContext.actionContext.purpose = 'webhook'
  f.live.triggerDelivery!.source = 'webhook'
  let enabled = false
  Object.assign(f.prisma, { teamSectionRule: { findMany: async () => [
    { subject: '', section: 'dev', allowed: enabled },
  ] } })
  await assert.rejects(f.invoke, /Builds are unavailable/)
  assert.equal(f.reads.length, 0)
  assert.deepEqual(f.sink.list(), [])
  enabled = true
  await f.invoke()
  assert.equal(f.reads[0]?.actor.actor.actorType, 'agent')
  assert.deepEqual(f.reads[0]?.agentRun, { agentId, channelId, runId: f.live.id })
  assert.equal(f.reads[0]?.unattended, true)
  assert.equal(f.sink.list().some(s => s.scopeType === 'user'), false)
  f.live.triggerDelivery!.launchRevision = 'changed'
  await assert.rejects(f.invoke)
  assert.equal(f.reads.length, 1)
})

test('even an empty team report restricts streaming and stamps both ledgers and a delegated post', async () => {
  const f = await fixture('team')
  f.trigger.type = f.live.triggerDelivery!.source = 'webhook'
  f.context.actorContext.actionContext.purpose = 'webhook'
  await f.invoke()
  const run = asRun(f)
  assert.equal(runReplyIsRestricted(run), true)
  assert.equal(blocksExactSpaceEgress({ context: run, isExternal: true, toolName: 'web_fetch' }), true)
  const replyId = randomUUID()
  const messages: unknown[] = [], runs: unknown[] = []
  Object.assign(f.prisma, {
    message: { create: async ({ data }: { data: object }) => ({ ...data, id: replyId, createdAt: new Date() }) },
    messageBasisScope: { createMany: async ({ data }: { data: unknown[] }) => messages.push(...data) },
    runBasisScope: { createMany: async ({ data }: { data: unknown[] }) => runs.push(...data) },
  })
  const reply = await createAgentMessage(f.context.prisma, run, {
    agentId, threadId, role: 'assistant', content: 'No active builds.',
  })
  assert.deepEqual(reply.basis, [dev])
  assert.deepEqual(messages, [{ ...dev, messageId: replyId, organizationId }])
  assert.deepEqual(runs, [{ ...dev, runId: f.live.id, organizationId }])
  assert.deepEqual(computeDelegatedPostBasis({
    consumed: f.sink.list(), destination: { channelId, teamId, organizationId, projectId },
    requesterScopes: [dev], targetAgentIds: [agentId],
  }), [dev])
})

test('only the team trigger can reuse its own build receipt while Dev remains enabled', async () => {
  const f = await fixture('team')
  f.trigger.type = f.live.triggerDelivery!.source = 'webhook'
  f.context.actorContext.actionContext.purpose = 'webhook'
  await f.invoke()
  let enabled = true
  Object.assign(f.prisma, {
    agent: { findFirst: async () => ({ ...f.agent, id: agentId, knowledgeSpaceMemberships: [],
      bindings: [{ channelId, channel: { teamId, projectId } }] }), findMany: async () => [{ id: agentId }] },
    project: { findMany: async () => [{ id: projectId }] },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { teamId, subject: { in: [''] } })
      return [{ section: 'dev', subject: '', allowed: enabled }]
    } },
  })
  const run = asRun(f)
  const receipt = currentContextSourceReceipt(run)
  const check = () => authorizeContextSources({ prisma: f.context.prisma } as ExecutionDependencies,
    f.context as unknown as Parameters<typeof authorizeContextSources>[1], run, [receipt])
  await check()
  const originalId = run.run.id
  run.run.id = randomUUID()
  await assert.rejects(check, /retained context source/)
  run.run.id = originalId
  enabled = false
  await assert.rejects(check, /retained context source/)
})

test('a trusted event follows the delivered subject thread and rejects a moved, revoked or unrelated delivery', async () => {
  const f = await fixture('team')
  const event = 'newsletter.activity', deliveryId = f.live.triggerDeliveryId!
  const payload = { event, subjectKey: 'campaign', outcome: 'started', summary: {}, threadId }
  Object.assign(f.trigger, { type: 'event', eventName: event, targetThreadId: null })
  Object.assign(f.live.triggerDelivery!, { source: 'internal_event', payload })
  Object.assign(f.context.actorContext.actionContext, { purpose: 'newsletter.follow_up', internalEventDeliveryId: deliveryId })
  const kickoff = { triggerId: f.live.triggerId, event, subjectKey: payload.subjectKey,
    events: [{ at: new Date().toISOString(), deliveryId, payload: {} }] }
  Object.assign(f.prisma.message, { findFirst: async () => ({ metadata: { internalEventKickoff: kickoff } }) })
  Object.assign(f.prisma.agentTriggerDelivery, { findUnique: async () => ({ payload }) })
  await f.invoke()
  assert.equal(f.reads[0]?.agentRun?.runId, f.live.id)
  payload.threadId = randomUUID()
  await assert.rejects(f.invoke)
  payload.threadId = threadId
  kickoff.events[0]!.deliveryId = randomUUID()
  await assert.rejects(f.invoke)
  kickoff.events[0]!.deliveryId = deliveryId
  f.trigger.status = 'paused'
  await assert.rejects(f.invoke)
  assert.equal(f.reads.length, 1)
})

test('a CTO read uses the private project member’s computer, principal and project grants all the way to detail', async () => {
  const f = await fixture()
  const id = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-', '')
  const computerId = randomUUID(), workerId = id('mch'), principalId = id('prn'), fleetId = id('flt')
  const builderellaId = id('prj'), buildId = id('job')
  const connections = BellaConnections.parse([{ computerId, fleetId, teamId, certificate: 'fixture', reader: 'viewer',
    workers: [{ computerId, workerId }], projects: [{ projectId, builderellaId }, { projectId: randomUUID(), builderellaId: id('prj') }],
    grants: [{ userId, principalIds: [principalId], control: { principalId, credentials: 'never use' } }] }])
  const now = Date.now(), resources = { memory_bytes: 100, cpu_milli: 1000 }
  const job = BellaJob.parse({ id: buildId, snapshot_id: 'private', project_id: builderellaId, principal_id: principalId,
    created_at: now, phase: 'queued', cleanup: 'not_started', recipe: 'build', cancel_requested: false,
    attempts: [], envelope: { initial: resources } })
  let permitted = true, calls = 0
  Object.assign(f.prisma, {
    user: { findUnique: async () => ({ uoaSub: null }) },
    teamMember: { findUnique: async () => ({ role: 'member' }) },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] }, executorTeamAccess: { findUnique: async () => null },
    executor: { findMany: async () => permitted
      ? [{ id: computerId, scopeKind: 'organization', label: 'Builder', pairingOwnerUserId: userId }] : [] },
    project: { ...f.prisma.project, findMany: async ({ where, select }: {
      where: Record<string, unknown>; select: { members: { where: { userId: string } } }
    }) => {
      assert.deepEqual(where.id, { in: [projectId] })
      assert.deepEqual(select.members.where, { userId })
      assert.equal(where.visibility, undefined)
      return [{ id: projectId, name: 'Private project', visibility: 'protected', members: [{ id: randomUUID() }] }]
    } },
  })
  const read: typeof readDevBuilds = (access, target) => readDevBuilds(access, target, false, {
    connections: async () => connections,
    connect: async (_, credential) => {
      assert.equal(credential, 'viewer')
      calls++
      return {
        fleet: async () => BellaFleet.parse({ fleet_id: fleetId, controller_epoch: 1, server_time: now,
          reconciling: false, machines: [] }),
        jobs: async () => [job, { ...job, id: id('job'), principal_id: id('prn') }],
        job: async () => job, findings: async () => ({ findings: [] }),
      }
    },
  })
  const list = async () => JSON.parse((await runDevBuildTool(f.context, toolId, {}, read)).outputPreview)
  const page = await list()
  assert.equal(page.status, 'partial')
  assert.deepEqual(page.jobs.map((entry: { id: string }) => entry.id), [buildId])
  assert.equal(page.matchingJobs, 1)
  permitted = false
  assert.equal((await list()).status, 'restricted')
  assert.equal(calls, 1)
  permitted = true
  const detail = 'dev_build_read'
  f.context.actorContext.actionContext.toolId = detail
  Object.assign(f.agent.toolPolicy, { [detail]: true })
  Object.assign(f.context, { resolvedBuiltinToolIds: new Set([detail]) })
  const result = await runDevBuildTool(f.context, detail, { buildId }, read)
  assert.equal(JSON.parse(result.outputPreview).reviewPath, '/dev/builds/' + buildId)
  assert.doesNotMatch(result.outputPreview, /proof|credentials|snapshot|principal|never use/)
})
