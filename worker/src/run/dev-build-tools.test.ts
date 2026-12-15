import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { runDevBuildTool } from './dev-build-tools.js'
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
  const live = { id: randomUUID(), threadId, agent, thread: { channel }, triggerMessageId: messageId,
    triggerId: interactive ? null : randomUUID(), triggerDeliveryId: interactive ? null : randomUUID(),
    principalUserId: null, drainedMessageIds: [], continuationOfRunId: null, restartOfRunId: null }
  const message = { id: messageId, deletedAt: null, role: 'user', threadId, userId, metadata: { authorship: 'person' } }
  const member = { role: 'member', deactivatedAt: null }
  const trigger = { type: 'manual', config: team ? {} : { createdByUserId: userId }, agentId,
    launchRevision: '1', enabled: true, status: 'active' }
  const prisma = {
    run: { findFirst: async () => live, findUnique: async () => live },
    agent: { findFirst: async () => agent }, agentBinding: { count: async () => 1 },
    channel: { findFirst: async () => channel, count: async () => 1 },
    toolRegistryEntry: { count: async () => 0, findMany: async () => [] },
    message: { findMany: async () => [message] }, project: { count: async () => 1 },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => member, findFirst: async () => member },
    agentTrigger: { findFirst: async () => trigger, findUnique: async () => trigger },
    agentTriggerDelivery: { findFirst: async () => ({ source: 'manual', launchRevision: '1' }) },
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
    (f: Example) => { f.prisma.project.count = async () => 0 },
    (f: Example) => { f.prisma.channel.count = async () => 0 },
    (f: Example) => { f.prisma.toolRegistryEntry.count = async () => 1 },
    (f: Example) => { f.channel.owningTeamId = randomUUID() },
    (f: Example) => { f.message.userId = randomUUID() },
    (f: Example) => { f.message.metadata.authorship = 'bot' },
    (f: Example) => { f.message.threadId = randomUUID() },
    (f: Example) => { f.live.triggerMessageId = randomUUID() },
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

test('the PA home keeps personal reads and a private manual trigger carries its owner without control', async () => {
  const pa = await fixture('pa')
  await pa.invoke()
  assert.equal(pa.reads[0]?.projectId, undefined)
  const scheduled = await fixture('private')
  await scheduled.invoke()
  assert.equal(scheduled.reads[0]?.actor.actor.actorId, userId)
  assert.equal(scheduled.reads[0]?.unattended, true)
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
