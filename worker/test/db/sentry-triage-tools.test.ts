import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { drainPendingThreadMessages, purposeDrainsAlone } from '@nessie/db'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'
import { dispatchWebhookTrigger } from '../../src/control/trigger-webhook.js'
import { loadSentryTriageScope, sentryTriageToolIds, sentryTriageToolRefusal,
  sentryTriageWithheldTools, sentryTriageMcpToolset } from '../../src/run/execute/sentry-triage-scope.js'
import { runTicketReadTool, runTicketUpdateTool } from '../../src/run/pa-tools/tickets.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveAgentTools } from '../../src/run/tool-policy.js'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { McpToolset } from '../../src/run/mcp-toolset.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { seedSentry } from './sentry-webhook-fixture.js'

const setup = async () => {
  const prisma = new PrismaClient()
  const s = await seedSentry(prisma)
  await prisma.agent.update({ where: { id: s.agent.id }, data: { toolPolicy: { ticket_read: true, ticket_update: true } } })
  await dispatchWebhookTrigger(prisma, { triggerId: s.trigger.id, dedupeKey: randomUUID(), payload: {
    issueId: '123', projectSlug: 'nessie-server', kind: 'issue', title: 'Synthetic failure',
    level: 'error', seenAt: '2026-11-10T09:00:00.000Z',
  } }, s.admission)
  const run = await prisma.run.findFirstOrThrow({ where: { triggerId: s.trigger.id } })
  const actorContext = await prepareLocalFixtureActor(prisma, buildAgentActorContext({
    agentId: s.agent.id, channelId: s.channel.id, organizationId: s.organization.id, teamId: s.team.id,
    projectId: s.project.id, threadId: s.thread.id, effectiveUserId: s.user.id, source: 'sentry:issue',
  }))
  const input = { runId: run.id, agentId: s.agent.id, threadId: s.thread.id, channelId: s.channel.id,
    organizationId: s.organization.id, interactive: false, actorContext }
  const scope = await loadSentryTriageScope(prisma, input, s.admission)
  assert.ok(scope)
  const refusal = (name: string, args: Record<string, unknown>) =>
    sentryTriageToolRefusal(prisma, input, scope, name, args, [], s.admission)
  return { prisma, s, run, input, scope, refusal, cleanup: async () => { await s.cleanup(); await prisma.$disconnect() } }
}

runDatabaseTest('signed Sentry lineage admits granted native tools and saves shared findings to its existing Bug', async t => {
  const f = await setup()
  t.after(f.cleanup)
  const { prisma, s, run, input, scope } = f
  const ids = sentryTriageToolIds(scope, { ticket_read: true, ticket_update: true, ticket_create: true })
  const admission = resolveAgentTools(new Set(BUILTIN_TOOL_DEFINITIONS.map(tool => tool.id)),
    BUILTIN_TOOL_DEFINITIONS, { ticket_read: true, ticket_update: true, ticket_create: true }, null, 'shared', {
      projectDelegatedToolIds: ids, withheldToolIds: sentryTriageWithheldTools(),
    })
  assert.deepEqual([...ids].sort(), ['ticket_read', 'ticket_update'])
  assert.ok(admission.allowedIds.has('ticket_read'))
  assert.ok(admission.allowedIds.has('ticket_update'))
  assert.equal(admission.allowedIds.has('ticket_create'), false)
  assert.equal(admission.allowedIds.has('memory_search'), false)
  assert.equal(sentryTriageToolIds(scope, null).size, 0)
  assert.equal(await f.refusal('ticket_read', { ticketId: scope.ticketId }), null)
  const consumedSources = createConsumedSourceSink()
  consumedSources.add({ scopeType: 'project', scopeId: s.project.id })
  const context = { prisma, agentId: s.agent.id, agentKind: 'shared', actorContext: input.actorContext,
    channel: { id: s.channel.id, organizationId: s.organization.id, projectId: s.project.id, owningTeamId: s.team.id },
    run: { id: run.id, threadId: s.thread.id }, consumedSources, humanAuthorityAdmission: s.admission,
  } as unknown as BuiltinToolRuntimeContext
  const read = await runTicketReadTool(context, { ticketId: scope.ticketId })
  assert.match(read.outputPreview, /Synthetic failure/)
  const before = await prisma.task.findUniqueOrThrow({ where: { id: scope.ticketId } })
  const detail = before.detail + '\n\nInvestigation: reproducible synthetic failure.'
  assert.equal(await f.refusal('ticket_update', { ticketId: scope.ticketId, detail }), null)
  await runTicketUpdateTool(context, { ticketId: scope.ticketId, detail })
  const after = await prisma.task.findUniqueOrThrow({ where: { id: scope.ticketId } })
  assert.equal(after.detail, detail)
  assert.equal(after.parentTaskId, before.parentTaskId)
  assert.equal(after.typeId, before.typeId)
  consumedSources.add({ scopeType: 'user', scopeId: s.user.id })
  await assert.rejects(runTicketUpdateTool(context, { ticketId: scope.ticketId, detail: 'Private evidence' }),
    /only one person may read/)
})

runDatabaseTest('Sentry ticket authority rejects other tickets, structural writes, personal sources and grant revocation', async t => {
  const f = await setup()
  t.after(f.cleanup)
  assert.ok(await f.refusal('ticket_read', { ticketId: f.s.settings.routes[0]!.epicId }))
  assert.ok(await f.refusal('ticket_update', { ticketId: f.scope.ticketId, detail: 'findings', parentTicketId: null }))
  assert.ok(await f.refusal('ticket_create', { title: 'Duplicate' }))
  assert.ok(await f.refusal('delegate', {}))
  const entry = { exposedName: 'inspect', scopeType: 'project', scopeId: f.s.project.id }
  const check = (entries: typeof entry[]) => sentryTriageToolRefusal(f.prisma, f.input, f.scope,
    'inspect', {}, entries, f.s.admission)
  assert.equal(await check([entry]), null)
  assert.ok(await check([{ ...entry, scopeId: randomUUID() }]))
  assert.ok(await sentryTriageToolRefusal(f.prisma, f.input, f.scope, 'inspect', {},
    [{ ...entry, personalCredentialOwnerUserId: f.s.user.id }], f.s.admission))
  const toolset = { entries: [entry, { ...entry, exposedName: 'personal', personalCredentialOwnerUserId: f.s.user.id }],
    dispatch: async () => ({ success: true, output: 'shared', inputSummary: '' }),
  } as unknown as McpToolset
  const filtered = sentryTriageMcpToolset(f.scope, toolset)
  assert.deepEqual(filtered.entries.map(tool => tool.exposedName), ['inspect'])
  assert.equal((await filtered.dispatch('personal', {})).success, false)
  await f.prisma.agent.update({ where: { id: f.s.agent.id }, data: { toolPolicy: { ticket_read: true } } })
  assert.ok(await f.refusal('ticket_update', { ticketId: f.scope.ticketId, detail: 'findings' }))
  assert.equal(await f.refusal('ticket_read', { ticketId: f.scope.ticketId }), null)
})

runDatabaseTest('Sentry admission survives durable continuation and rejects forged or mismatched lineage', async t => {
  const f = await setup()
  t.after(f.cleanup)
  const child = await f.prisma.run.create({ data: { agentId: f.s.agent.id, threadId: f.s.thread.id,
    continuationOfRunId: f.run.id } })
  assert.deepEqual(await loadSentryTriageScope(f.prisma, { ...f.input, runId: child.id }, f.s.admission), f.scope)
  for (const input of [{ ...f.input, runId: randomUUID() }, { ...f.input, agentId: randomUUID() },
    { ...f.input, threadId: randomUUID() }, { ...f.input, organizationId: randomUUID() },
    { ...f.input, interactive: true },
    { ...f.input, actorContext: { ...f.input.actorContext, tenant: { ...f.input.actorContext.tenant, projectId: undefined } } },
    { ...f.input, actorContext: { ...f.input.actorContext, tenant: { ...f.input.actorContext.tenant, teamId: undefined } } },
    { ...f.input, actorContext: { ...f.input.actorContext,
      actionContext: { ...f.input.actorContext.actionContext, effectiveUserId: undefined } } }]) {
    await assert.rejects(loadSentryTriageScope(f.prisma, input, f.s.admission))
  }
  await f.prisma.agentTriggerDelivery.update({ where: { id: f.scope.deliveryId }, data: { source: 'webhook' } })
  await assert.rejects(loadSentryTriageScope(f.prisma, f.input, f.s.admission))
  const ordinary = { ...f.input, actorContext: { ...f.input.actorContext,
    actionContext: { ...f.input.actorContext.actionContext, purpose: 'webhook' } } }
  assert.equal(await loadSentryTriageScope(f.prisma, ordinary, f.s.admission), null)
})

runDatabaseTest('Sentry rechecks paused triggers, destination changes, channel binding and human revocation', async t => {
  const f = await setup()
  t.after(f.cleanup)
  const load = () => loadSentryTriageScope(f.prisma, f.input, f.s.admission)
  await f.prisma.agentTrigger.update({ where: { id: f.s.trigger.id }, data: { enabled: false } })
  await assert.rejects(load())
  await f.prisma.agentTrigger.update({ where: { id: f.s.trigger.id }, data: { enabled: true } })
  const board = await f.prisma.board.create({ data: { organizationId: f.s.organization.id,
    projectId: f.s.project.id, name: 'Other', position: 1 } })
  await f.prisma.task.update({ where: { id: f.scope.ticketId }, data: { boardId: board.id } })
  await assert.rejects(load())
  await f.prisma.task.update({ where: { id: f.scope.ticketId }, data: { boardId: f.s.board.id } })
  await f.prisma.agentBinding.deleteMany({ where: { agentId: f.s.agent.id, channelId: f.s.channel.id } })
  await assert.rejects(load())
  await f.prisma.agentBinding.create({ data: { agentId: f.s.agent.id, channelId: f.s.channel.id } })
  assert.ok(await load())
  await f.prisma.organizationMember.updateMany({ where: { organizationId: f.s.organization.id, userId: f.s.user.id },
    data: { deactivatedAt: new Date() } })
  await assert.rejects(load())
})

runDatabaseTest('queued Sentry issues drain separately with each exact ticket and delivery authority', async t => {
  const f = await setup()
  t.after(f.cleanup)
  assert.equal(purposeDrainsAlone('sentry:issue'), true)
  for (const issueId of ['456', '789']) await dispatchWebhookTrigger(f.prisma, { triggerId: f.s.trigger.id,
    dedupeKey: randomUUID(), payload: { issueId, projectSlug: 'nessie-server', kind: 'issue', title: 'Queued ' + issueId,
      level: 'error', seenAt: '2026-11-10T10:00:00.000Z' } }, f.s.admission)
  assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { threadId: f.s.thread.id } }), 2)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  const seen = new Set<string>()
  for (const remaining of [1, 0]) {
    const runId = await drainPendingThreadMessages(f.prisma, { agentId: f.s.agent.id, threadId: f.s.thread.id })
    assert.ok(runId)
    const scope = await loadSentryTriageScope(f.prisma, { ...f.input, runId }, f.s.admission)
    assert.ok(scope)
    assert.ok(!seen.has(scope.ticketId))
    assert.notEqual(scope.ticketId, f.scope.ticketId)
    seen.add(scope.ticketId)
    assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { threadId: f.s.thread.id } }), remaining)
    await f.prisma.run.update({ where: { id: runId }, data: { status: 'completed' } })
  }
  assert.equal(seen.size, 2)
})

runDatabaseTest('Sentry pre-dispatch revalidation uses configured authority and preserves unavailable work', async t => {
  const f = await setup()
  t.after(f.cleanup)
  const context = { agent: f.s.agent, channel: f.s.channel, run: f.run, task: { id: randomUUID() },
    sentryTriageScope: f.scope, consumedSources: createConsumedSourceSink(),
    humanAuthorityAdmission: f.s.admission,
  } as unknown as RunContext
  const authorize = () => authorizeToolExecution(f.prisma, f.input.actorContext, context,
    'system_tool_feedback', {}, randomUUID(), { agentKind: 'shared', allowedToolIds: new Set(),
      parentAgentId: null, maySuspendForApproval: false, toolPolicy: null },
    { deepWaterHandoffGuard: {} as never, emitAudit: async () => undefined })
  assert.equal((await authorize()).decision, 'allow')
  context.humanAuthorityAdmission = Object.assign(async () => ({ status: 'unavailable' as const }), {
    prepare: f.s.admission.prepare, consume: f.s.admission.consume,
  })
  await assert.rejects(authorize(), error => error instanceof HumanAuthorityDeferredError
    && error.authorityStatus === 'unavailable')
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, f.run.status)
  assert.equal((await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: f.s.trigger.id } })).enabled, true)
  context.humanAuthorityAdmission = f.s.admission
  assert.equal((await authorize()).decision, 'allow')
})
