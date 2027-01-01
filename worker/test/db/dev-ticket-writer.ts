import { checkReadOnlyHttp, checkLegacyLink } from './dev-ticket-http.js'
import { checkSetupApproval } from './dev-ticket-approval.js'
import { checkFollowedSession } from './dev-ticket-follow.js'
import { checkPlacement } from './dev-ticket-placement.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { checkPublication } from './dev-ticket-publication.js'
import { currentWriter, recordThreadEvidence } from '../../src/run/dev-ticket-writer.js'
import { provisionOwner } from '../../src/run/dev-ticket-provision.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { devT3ChoiceId, DevT3Client } from '@nessie/mcp-manage'
import { reserveTicketWriter, ticketWriterFence } from '@nessie/executor-manage'
import { TicketPlacementCatalogueSchema } from '@nessie/schemas'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { truncateToolResult } from '../../src/run/tool-util.js'
import type { TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import { seedTicketWork, newTask, ticketWorkToolContext } from './ticket-work-fixture.js'
import { bindFixtureDevHost } from './dev-verified-host.js'

type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>

export function assertCompletionBrief(message: unknown) {
  assert.match(String(message), /CTO requires their own merge confirmation, leave the PR open/)
  assert.match(String(message), /End your turn with the PR, head SHA and evidence/)
  assert.match(String(message), /Do not open a T3 question for that confirmation\. Keep all human approval gates/)
  assert.match(String(message), /Do not mark the ticket Done\. The ticket agent checks settlement receipts/)
}

export function fixtureRoute(seed: Seed, environmentId: string, machineId: string): TicketWorkspace {
  return { organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, environmentId,
    machineId, t3ProjectId: 'demo', revision: randomUUID(), providers: ['codex'], installed: ['node'],
    isolation: 'dedicated_branch_only', publisherTokenFile: '/unavailable', ticketOrigin: 'https://nessie.works',
    repository: { repositoryId: '987', repository: 'demo/app', host: 'forge.example', provider: 'forgejo',
      publisher: 'ticket-bot', draft: true, base: 'main' } }
}
export const fixtureStart = (seed: Seed, taskId: string, environmentId: string) => ({
  taskId, environmentId, t3ProjectId: 'demo', title: 'Check the fixture', requestKey: randomUUID(),
  message: 'Read the fixture.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
  modelSelection: { choiceId: devT3ChoiceId({ ...seed, environmentId, encryption: 'dev-fixture' }, 'codex'),
    model: 'fixture', options: [{ id: 'effort', value: 'high' }] },
  selectionReason: 'Check the access boundary.', observedAt: '2000-01-01T00:00:00.000Z',
})
export const fixtureRead = (name: string) => name === 't3_project_read' ? {
  id: 'demo', repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: 'git@forge.example:demo/app.git' } },
} : name === 'orchestrator_capabilities' ? { providers: [{ providerInstanceId: 'codex', driverKind: 'codex',
  models: [{ id: 'fixture', options: [{ id: 'effort', values: ['high'] }, { id: 'speed', values: ['normal'] }] }], canRunChildTask: true,
  constraints: [] }] } : null

/** An open pull request of the session is pointed out until the ticket is linked. A closed one never is. */
async function checkUnlinkedPull(prisma: Ctx['prisma'], id: string,
  notice: (seen: Array<{ url: string; state: string }>) => Promise<string>) {
  const open = [{ url: 'https://github.com/acme/app/pull/9', state: 'open' }]
  const { prNumber, prHead } = (await readWriter(prisma, id))!
  assert.ok(prNumber)
  assert.equal(await notice(open), '')
  await prisma.devTicketWriter.update({ where: { id }, data: { prNumber: null, prHead: null } })
  assert.match(await notice(open), /not linked to this ticket: \S+\/9\. Link it now/)
  assert.equal(await notice([{ ...open[0]!, state: 'closed' }]), '')
  await prisma.devTicketWriter.update({ where: { id }, data: { prNumber, prHead } })
  assert.equal(await notice([]), '')
}

export async function replayWriter(seed: Seed, ctx: Ctx, taskId: string, environmentId: string,
  grant: (enabled: boolean) => Promise<unknown>) {
  const { prisma } = ctx
  const machine = await prisma.executor.create({ data: { organizationId: seed.organizationId,
    pairingTeamId: seed.teamId, pairingOwnerUserId: seed.editorId, label: 'Isolated', scopeKind: 'organization',
    status: 'online', lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 1 } } })
  await bindFixtureDevHost(prisma, environmentId, machine.id)
  const route = { ...fixtureRoute(seed, environmentId, machine.id), providers: ['codex', 'second'] }
  const routes = async () => [route]
  const seen = new Set<string>()
  let lost = true
  let credentialDigest = 'first'
  let online = false
  let stopped = false
  let archived = false
  let latestRunId = 'run'
  let branch = 'nessie/' + taskId + '/' + ctx.actorContext.actionContext.ticketWorkId
  let sends = 0
  let pullRequests: Array<{ url: string; state: string }> = []
  const calls: string[] = []
  const client = new DevT3Client(async (tool, args) => {
    calls.push(tool)
    const read = fixtureRead(tool)
    if (read) return { isError: false, content: [], structuredContent: read }
    if (tool === 't3_thread_organize') {
      assert.equal(args.action, 'archive')
      assert.equal(args.threadId, 'remote-thread')
      archived = true
      return { isError: false, content: [], structuredContent: { sequence: 45 } }
    }
    if (tool === 't3_thread_interrupt') {
      if (!online) throw new Error('Computer disconnected')
      const status = stopped ? 'no_active_run' : 'interrupt_requested'
      stopped = true
      return { isError: false, content: [], structuredContent: { threadId: 'remote-thread', runId: 'run', status } }
    }
    if (tool === 't3_thread_send') {
      latestRunId = 'sent-' + (++sends)
      return { isError: false, content: [], structuredContent: { threadId: 'remote-thread', runId: latestRunId,
        messageId: latestRunId, status: 'running', delivery: 'started' } }
    }
    if (tool === 't3_thread_wait') return { isError: false, content: [], structuredContent: {
      threadId: 'remote-thread', runId: latestRunId, status: 'completed', timedOut: false } }
    if (tool === 't3_thread_read') {
      const at = new Date().toISOString()
      return { isError: false, content: [], structuredContent: { thread: {
        threadId: 'remote-thread', projectId: 'demo', title: 'Fixture', archived, settled: false,
        branch, worktreePath: '/fixture/isolated', pullRequests,
        latestRunId, activeRunId: null, status: stopped ? 'interrupted' : 'completed', pendingRequestCount: 0,
        providerInstanceId: 'codex', model: 'fixture', updatedAt: at },
        recentRuns: [{ runId: 'foreign', startedAt: at, status: 'completed', providerInstanceId: 'private', model: 'foreign' },
          { runId: 'run', startedAt: at, status: 'completed', providerInstanceId: 'codex', model: 'fixture', executedModel: 'reported' }],
        items: ['foreign', 'run', null].map((runId, position) => ({ itemId: String(position), runId,
          position, sourceThreadId: 'remote-thread', visibility: 'local', status: 'completed', type: 'command_execution',
          title: null, text: runId ?? 'unowned', textTruncated: false, updatedAt: at })),
        nextPosition: 2, hasMore: false } }
    }
    assert.equal(tool, 't3_thread_launch')
    assert.equal(args.runtimeMode, 'full-access')
    assert.deepEqual(args.modelSelection, { instanceId: 'codex', model: 'fixture', options: [{ id: 'effort', value: 'high' }, { id: 'speed', value: 'normal' }] })
    assert.deepEqual(args.workspaceStrategy, { type: 'worktree', startFromOrigin: true, baseRef: 'origin/main',
      branch: 'nessie/' + taskId + '/' + ctx.actorContext.actionContext.ticketWorkId })
    assert.match(String(args.message), new RegExp('^Read the fixture\\.[^]*made the branch ' + branch))
    seen.add(String(args.clientRequestId))
    if (lost) { lost = false; throw new Error('transport closed after acceptance') }
    return { isError: false, content: [], structuredContent: { threadId: 'remote-thread', projectId: 'demo',
      status: 'running', runId: 'run', modelSelection: { instanceId: 'codex', model: 'fixture',
        options: [{ id: 'speed', value: 'normal' }, { id: 'effort', value: 'high' }] } } }
  }, async () => {})
  const connect = async () => ({ client, credentialDigest })
  const fixture = fixtureStart(seed, taskId, environmentId)
  await checkPlacement(ctx, route, fixture)
  const args = { ...fixture, modelSelection: { ...fixture.modelSelection,
    effort: 'high', options: [{ id: 'speed', value: 'normal' }] } }
  const start = (extra = {}) => runDevThread('dev_thread_start', { ...args, ...extra }, ctx, connect, routes)
  const restricted = { ...ctx, consumedSources: createConsumedSourceSink() }
  restricted.consumedSources.add({ scopeType: 'channel', scopeId: seed.channelId })
  const beforeRestrictedStart = calls.length
  await assert.rejects(runDevThread('dev_thread_start', { ...args, message: 'Restricted brief without coordination' },
    restricted, connect, routes), /cannot be shared/)
  const privateAgent = await prisma.agent.create({ data: { organizationId: seed.organizationId, teamId: seed.teamId,
    projectId: seed.projectId, ownerUserId: seed.editorId, name: 'Private ' + randomUUID().slice(0, 6),
    agentKind: 'shared', visibility: 'private' } })
  const privateAgentSources = { ...ctx, consumedSources: createConsumedSourceSink() }
  privateAgentSources.consumedSources.add({ scopeType: 'agent', scopeId: privateAgent.id })
  await assert.rejects(runDevThread('dev_thread_start', { ...args, message: 'Brief with private agent docs' },
    privateAgentSources, connect, routes), /cannot be shared/)
  assert.equal(calls.length, beforeRestrictedStart)
  assert.equal(await prisma.devThreadLink.count({ where: { taskId } }), 0)
  // Real runs admit the running shared agent's own published AGENTS.md / personality.md on turn 0.
  ctx.consumedSources.add({ scopeType: 'agent', scopeId: seed.agentId })
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, model: 'missing' } }), /model_unconfirmed/)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, effort: 'low' } }), /effort_unconfirmed/)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, options: [{ id: 'effort', value: 'high' }] } }),
    /Select one advertised effort option/)
  assert.ok(!calls.includes('t3_thread_launch'))
  await assert.rejects(start(), /unreachable/)
  assert.equal(seen.size, 1)
  const id = [...seen][0]!
  const reserved = await readWriter(prisma, id)
  assert.ok(reserved && !reserved.sessionId)
  await assert.rejects(start({ modelSelection: { ...args.modelSelection, model: 'different' } }), /another request/)
  credentialDigest = 'replacement'
  await assert.rejects(start(), /earlier sign-in/)
  credentialDigest = 'first'
  const original = await prisma.run.findUniqueOrThrow({ where: { id: ctx.run.id } })
  await prisma.run.update({ where: { id: original.id }, data: { status: 'completed' } })
  const resumed = await prisma.run.create({ data: { threadId: original.threadId, agentId: seed.agentId,
    ticketWorkId: original.ticketWorkId, triggerId: seed.triggerId, status: 'running' } })
  ctx.run.id = resumed.id
  assert.ok(reserved.intent.sealedStart)
  assert.ok(!JSON.stringify(reserved.intent).includes(args.message))
  const recover = () => runDevThread('dev_thread_recover', { environmentId, taskId, requestKey: args.requestKey },
    { ...ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) }, connect, routes)
  const [one, two] = await Promise.all([recover(), start({ observedAt: new Date().toISOString() })])
  assert.deepEqual(one, two)
  assert.equal(seen.size, 1)
  assert.deepEqual(await start(), one)
  assert.deepEqual(await recover(), one)
  const focused = await runDevMachines({ ...ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) },
    connect, routes, undefined, { machineId: randomUUID() })
  const report = TicketPlacementCatalogueSchema.parse(JSON.parse(truncateToolResult(focused.outputPreview)))
  assert.deepEqual(report.machines[0]?.environments[0]?.writer, { requestKey: args.requestKey, sessionId: id })
  const modelPage = async (modelOffset: number) => {
    const pageClient = new DevT3Client(async tool => ({
      isError: false, content: [], structuredContent: tool === 'orchestrator_capabilities' ? {
        providers: [{ providerInstanceId: 'codex', driverKind: 'codex', canRunChildTask: true, constraints: [],
          models: Array.from({ length: 26 }, (_, index) => ({ id: 'model-' + index })) }],
      } : fixtureRead(tool),
    }), async () => {})
    const page = await runDevMachines({ ...ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) },
      async () => ({ client: pageClient, credentialDigest }), routes, undefined,
      { environmentId, t3ProjectId: 'demo', modelOffset })
    return TicketPlacementCatalogueSchema.parse(JSON.parse(truncateToolResult(page.outputPreview)))
      .machines[0]?.environments[0]?.workspaces?.[0]
  }
  const penultimate = await modelPage(24)
  assert.equal(penultimate?.nextModelOffset, 25)
  const last = await modelPage(penultimate.nextModelOffset)
  assert.equal(last?.choices[0]?.models[0]?.model, 'model-25')
  assert.equal(last?.nextModelOffset, undefined)
  assert.equal((await readWriter(prisma, id))?.intent.sealedStart, undefined)
  assert.equal(await prisma.devThreadLink.count({ where: { taskId } }), 1)
  const fence = await ticketWriterFence(prisma, original.ticketWorkId!)
  assert.ok(fence)
  assert.equal(await prisma.$transaction(tx => reserveTicketWriter(tx, { ...fence, id: randomUUID(),
    requestKey: randomUUID(), machineId: machine.id, source: 'native', intent: {} })), false)
  const live = await readWriter(prisma, id)
  assert.equal(live?.sessionId, 'remote-thread')
  assert.equal(live?.observed, null)
  assert.equal(live?.intent.effort, 'high')
  await assert.rejects(start({ taskId: (await newTask(prisma, seed)).id }), /No access/)
  assert.ok(live)
  const setup = { environmentId, machineId: machine.id, taskId, operation: 'install_sdk', component: 'test', version: '1' }
  assert.equal((await provisionOwner(prisma, ctx.actorContext, seed.agentId, setup)).owner, seed.editorId)
  const checkOwnerCopy = await checkSetupApproval(ctx, setup, seed.editorId)
  await assert.rejects(runDevThread('dev_thread_provision', setup, ctx, connect, routes))
  const link = await prisma.devThreadLink.findUniqueOrThrow({ where: { id } })
  await checkReadOnlyHttp(prisma, seed, machine.id, link)
  await checkLegacyLink(prisma, live, link)
  latestRunId = 'unexpected-turn'
  const reading = { ...ctx, consumedSources: createConsumedSourceSink() }
  const read = () => runDevThread('dev_thread_read', { sessionId: id }, reading, connect, routes)
  await assert.rejects(read(), /started another turn/)
  await assert.rejects(runDevThread('dev_thread_wait', { sessionId: id }, ctx, connect, routes), /different T3 turn/)
  latestRunId = 'run'
  const log = await read()
  assert.ok('entries' in log && Array.isArray(log.entries))
  assert.deepEqual(log.entries.map(item => item.text), ['run'])
  assert.equal((log.session as {provider: unknown}).provider, null)
  assert.ok(reading.consumedSources.hostOutputScopes().length)
  const page = await client.read('remote-thread', { limit: 1 })
  await recordThreadEvidence(prisma, live, page)
  assert.deepEqual((await readWriter(prisma, id))?.observed, {
    runId: 'run', provider: 'codex', executedModel: 'reported', effort: 'unknown',
  })
  const checkTransfer = await checkPublication(prisma, live, route, ctx)
  const a = { sessionId: id, requestKey: randomUUID(), message: 'A' }
  const send = (args: typeof a) => runDevThread('dev_thread_send', args, ctx, connect, routes)
  const beforeRestrictedSend = calls.length
  const elsewhere = { ...ctx, consumedSources: createConsumedSourceSink() }
  elsewhere.consumedSources.addHostOutputScope({ scopeType: 'channel', scopeId: randomUUID() })
  await assert.rejects(runDevThread('dev_thread_send', a, elsewhere, connect, routes), /cannot be shared/)
  assert.equal(calls.length, beforeRestrictedSend)
  // The run that read the session's log can answer it: the log is what this public project channel may read.
  const first = await runDevThread('dev_thread_send', a, reading, connect, routes)
  await send({ ...a, requestKey: randomUUID(), message: 'B' })
  assert.deepEqual(await send(a), first)
  await assert.rejects(send({ ...a, message: 'changed' }), /another request/)
  assert.equal(sends, 2)
  // A session that switched branches stays readable and can be sent back, but is not reviewed or published.
  const reservedBranch = branch
  branch = 'feat/provozní-odolnost'
  const astray = await runDevThread('dev_thread_read', { sessionId: id }, reading, connect, routes)
  assert.match('notice' in astray ? String(astray.notice) : '', /switched to the branch feat\/provozní-odolnost\./)
  await assert.rejects(runDevThread('dev_thread_publish', { sessionId: id, head: 'a'.repeat(40) }, ctx, connect, routes),
    /switched to the branch/)
  await send({ ...a, requestKey: randomUUID(), message: 'Go back to your branch' })
  branch = reservedBranch
  assert.ok(!('notice' in await runDevThread('dev_thread_read', { sessionId: id }, reading, connect, routes)))
  await checkUnlinkedPull(prisma, id, async (seen) => {
    pullRequests = seen
    const log = await runDevThread('dev_thread_read', { sessionId: id }, reading, connect, routes)
    return 'notice' in log ? String(log.notice) : ''
  })
  assert.equal((await readWriter(prisma, id))?.lastRunId, 'sent-3')
  await checkFollowedSession(seed, reading, { id, branch, credentialDigest, routes })
  // A pre-upgrade pending turn (digest without audience proof) may still reconcile,
  // but must not be stamped with the retry's project-only audience.
  const legacyPending = { sessionId: id, requestKey: randomUUID(), message: 'Pre-upgrade send' }
  const { digest: computeDigest } = await import('../../src/run/dev-ticket-workspace.js')
  await prisma.devTicketWriter.update({ where: { id },
    data: { pendingTurn: legacyPending.requestKey, pendingDigest: computeDigest(legacyPending) } })
  const pending = await recover()
  assert.ok('pendingSend' in pending && pending.pendingSend)
  assert.doesNotMatch(JSON.stringify(pending), new RegExp(legacyPending.requestKey))
  await send(legacyPending)
  const legacyTurn = await prisma.devTicketTurn.findUniqueOrThrow({ where: { writerId_requestKey: {
    writerId: id, requestKey: legacyPending.requestKey,
  } } })
  assert.equal((legacyTurn.receipt as Record<string, unknown>)?.audience, undefined)
  assert.equal((await readWriter(prisma, id))?.lastRunId, 'sent-4')
  // New instructions reach a running session as messages. A change to what the trigger may do stops it.
  const running = (await readWriter(prisma, id))!
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: seed.triggerId } })
  const config = trigger.config as Record<string, unknown>
  const configure = async (change: Record<string, unknown>) => {
    await prisma.agentTrigger.update({ where: { id: trigger.id },
      data: { config: { ...config, ...change } as Prisma.InputJsonValue } })
  }
  await configure({ instructions: { general: 'Jedna relace na ticket, review uvnitř ní.' } })
  assert.notEqual((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).launchRevision,
    trigger.launchRevision)
  await currentWriter(prisma, running, link, routes)
  await configure({ endOn: [{ category: 'done' }] })
  await assert.rejects(currentWriter(prisma, running, link, routes), /grant changed/)
  await configure({})
  await currentWriter(prisma, running, link, routes)
  await grant(false)
  await assert.rejects(runDevThread('dev_thread_read', { sessionId: id }, ctx, connect, routes), /No access/)
  await grant(true)
  await assert.rejects(start(), /grant changed/)
  await prisma.task.update({ where: { id: taskId }, data: { assignmentRevision: { increment: 1 } } })
  await assert.rejects(currentWriter(prisma, live, link, routes), /Stale/)
  await assert.rejects(recordThreadEvidence(prisma, live, page), /Stale/)
  const pendingTurn = randomUUID()
  await prisma.devTicketWriter.update({ where: { id }, data: { pendingTurn } })
  const cleanup = () => reconcileWithdrawnWriter(prisma, id, ctx.mcpSecrets!.resolver, connect, routes)
  await assert.rejects(cleanup(), /unreachable/)
  await checkReadOnlyHttp(prisma, seed, machine.id, link)
  assert.equal((await readWriter(prisma, id))?.releasedAt, null)
  await assert.rejects(recordThreadEvidence(prisma, live, page), /Stale/)
  online = true
  await cleanup()
  assert.equal((await readWriter(prisma, id))?.releasedAt, null)
  assert.equal(archived, false)
  await cleanup()
  assert.ok(archived)
  assert.ok((await readWriter(prisma, id))?.releasedAt)
  assert.equal((await readWriter(prisma, id))?.pendingTurn, null)
  await checkTransfer()
  await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
  return checkOwnerCopy
}

export const catalog = (calls: unknown[]) => async () => new DevT3Client(async (tool, args) => {
  calls.push([tool, args])
  if (tool === 't3_project_read' && args.projectId !== 'demo') return { isError: true, content: [],
    structuredContent: { code: 'invalid_request', message: 'The project was not found.' } }
  const structuredContent = tool === 't3_project_list' ? { projects: [{ id: 'demo', title: 'Demo' }], nextCursor: null }
    : tool === 't3_project_read' ? { id: 'demo', defaultModelSelection: { instanceId: 'codex', model: 'fixture' } }
    : { providers: [{ providerInstanceId: 'codex', driverKind: 'codex', models: [{ id: 'fixture' }],
      canRunChildTask: true, constraints: [] }] }
  return { isError: false, content: [], structuredContent }
}, async () => {})
