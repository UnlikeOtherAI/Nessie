import { checkTicketSpecialistRefusals, checkTicketSpecialistTurns } from './dev-ticket-specialist-turns.js'
import { createWakeWriter, checkWithdrawnLaunch } from './dev-ticket-withdrawal.js'
import { fixtureRoute, fixtureRead, fixtureStart, replayWriter } from './dev-ticket-writer.js'
import assert from 'node:assert/strict'
import { observeTicketDeliveryLocks } from './ticket-delivery-locks.js'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { OrganizationIdSchema, TeamIdSchema, UserIdSchema } from '@nessie/schemas'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { changeDevPause, interruptPausedDevThreads } from '@nessie/executor-manage'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { checkCapacityWrites, checkTicketReceipt } from './dev-ticket-provenance.js'
import { readinessChecks } from './dev-t3-readiness-checks.js'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { checkDevThreadRequest, claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { authorizeDevThread } from '../../src/run/dev-thread-authority.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { seedTicketWork, newTask, ticketWorkToolContext } from './ticket-work-fixture.js'
describe('ticket thread admission and launch replay', { skip: !process.env.DATABASE_URL }, () => {
  const prisma = new PrismaClient()
  let seed: Awaited<ReturnType<typeof seedTicketWork>>
  let ctx: ReturnType<typeof ticketWorkToolContext>
  let environmentId: string
  let taskId: string
  let grantId: string
  let createdCatalog = false
  const grant = (enabled: boolean, agentId = seed.agentId) => setAgentToolPolicyForRegistryEntry(prisma, {
    actorUserId: seed.editorId, actorTeamId: seed.teamId, agentId, organizationId: seed.organizationId,
    toolRegistryEntryId: grantId, enabled,
  })
  before(async () => {
    seed = await seedTicketWork(prisma)
    await prisma.projectMember.create({ data: { projectId: seed.projectId, userId: seed.outsiderId } })
    await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: seed.outsiderId } })
    await prisma.channelMember.createMany({ data: [seed.editorId, seed.outsiderId].map(userId =>
      ({ channelId: seed.channelId, userId })) })
    const task = await newTask(prisma, seed)
    taskId = task.id
    const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: seed.agentId } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId: seed.organizationId,
      agentId: seed.agentId, projectId: seed.projectId, taskId, threadId: thread.id, status: 'active',
        triggerId: seed.triggerId } })
    const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: thread.id, status: 'running',
      ticketWorkId: work.id, triggerId: seed.triggerId } })
    ctx = ticketWorkToolContext(prisma, seed, work)
    ctx.run.id = run.id
    ctx.executorCommandEncryptionSecret = 'dev-fixture'
    ctx.mcpSecrets = { store: { put: async () => { throw new Error('unexpected secret write') } },
      resolver: { resolve: async () => { throw new Error('unexpected secret read') } } }
    const result = await prisma.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
      name: 'nessie-t3-code', label: 'T3 Code', description: 'Ticket threads', protocol: 'http', authMethod: 'oauth2',
      createdBy: seed.editorId, defaultTransportConfig: {} } })
    createdCatalog = result.count === 1
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId: seed.organizationId,
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId,
      lifecycleState: 'active' } })
    environmentId = (await prisma.devEnvironment.create({ data: { instanceId: instance.id,
      organizationId: seed.organizationId, teamId: seed.teamId } })).id
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId: seed.organizationId, instance,
      descriptors: [DEV_T3_GRANT], classify: () => ({ requiresExplicitGrant: true,
        metadata: { devThreadGrant: true } }) }))
    grantId = (await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })).id
  })
  after(async () => {
    if (seed) await seed.cleanup()
    if (createdCatalog) await prisma.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
    await prisma.$disconnect()
  })
  const start = () => fixtureStart(seed, taskId, environmentId)
  const setup = async (userId = seed.editorId, channelId = seed.channelId) => {
    const { agentId } = seed
    const organizationId = OrganizationIdSchema.parse(seed.organizationId)
    const teamId = TeamIdSchema.parse(seed.teamId)
    const { id: threadId } = await prisma.thread.create({ data: { channelId, agentId } })
    const { id: messageId } = await prisma.message.create({ data: { threadId, userId, role: 'user',
      content: 'Which models can we plan for?', metadata: { authorship: 'person' } } })
    const { id } = await prisma.run.create({ data: { agentId, threadId, status: 'running',
      triggerMessageId: messageId, principalUserId: userId } })
    const consumedSources = createConsumedSourceSink()
    consumedSources.openRequestedReads({ userId, messageId, scopeKeys: new Set() })
    const actorContext = await prepareLocalFixtureActor(prisma, {
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), teamId },
    })
    return { ...ctx, actorContext, channel: { ...ctx.channel, id: channelId }, consumedSources,
      run: { id, threadId, messageId, interactive: true } }
  }
  const catalog = (calls: unknown[]) => async () => new DevT3Client(async (tool, args) => {
    calls.push([tool, args])
    if (tool === 't3_project_read' && args.projectId !== 'demo') return { isError: true, content: [],
      structuredContent: { code: 'invalid_request', message: 'The project was not found.' } }
    const structuredContent = tool === 't3_project_list' ? { projects: [{ id: 'demo', title: 'Demo' }], nextCursor: null }
      : tool === 't3_project_read' ? { id: 'demo', defaultModelSelection: { instanceId: 'codex', model: 'fixture' } }
      : { providers: [{ providerInstanceId: 'codex', driverKind: 'codex', models: [{ id: 'fixture' }],
        canRunChildTask: true, constraints: [] }] }
    return { isError: false, content: [], structuredContent }
  }, async () => {})
  const readiness = async (context: typeof ctx, args: Record<string, unknown>, calls: unknown[]) =>
    JSON.parse((await runDevT3Readiness(context, args, catalog(calls))).outputPreview!)
  it('offers the setup route without launch access and hides a missing grant', async () => {
    const calls: unknown[] = []
    const owner = await setup()
    const args = { projectId: seed.projectId }
    const ungranted = await executeBuiltinTool('dev_t3_readiness', args, owner)
    assert.equal(ungranted.success, true)
    assert.equal(JSON.parse(ungranted.output).state, 'not_granted')
    const { instanceId } = await prisma.devEnvironment.update({ where: { id: environmentId },
      data: { teamId: (await prisma.team.create({ data: { name: 'Elsewhere', projectId: seed.projectId } })).id } })
    try {
      const report = await readiness(owner, args, calls)
      assert.equal(report.state, 'no_environment')
      assert.deepEqual(report.environments, [])
      assert.deepEqual(calls, [])
    } finally {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { teamId: seed.teamId, instanceId } })
    }
  })
  it('requires an explicit grant even on live work and before a transport opens', async () => {
    let calls = 0
    const connect = async () => { calls++; throw new Error('unexpected transport') }
    await assert.rejects(runDevThread('dev_thread_start', start(), ctx, connect), /No access/)
    assert.equal(calls, 0)
    const result = await executeBuiltinTool('dev_thread_start', start(), ctx)
    assert.equal(result.success, false)
    assert.match(result.output, /No access/)
  })
  it('retains a traceable delegated project receipt on the next ticket turn', async () => {
    await grant(true)
    await checkTicketReceipt(ctx, environmentId, taskId, seed.editorId)
  })
  it('distinguishes ticket capacity from host output at the write gate', async () => {
    await grant(true)
    await checkCapacityWrites(ctx, async () => ({ client: await catalog([])(), credentialDigest: 'first' }))
  })
  let ownerCopy: () => Promise<void>
  it('reconciles a lost reply under its original credential and refuses cross-ticket or revoked access', async () => {
    await grant(true)
    ownerCopy = await replayWriter(seed, ctx, taskId, environmentId, grant)
  })
  it('reads projects and choices on the owner’s own turn, never authorizes a start and rejects replays', async () => {
    await grant(true)
    const owner = await setup()
    const args = { projectId: seed.projectId, t3ProjectId: 'demo' }
    const calls: unknown[] = []
    const result = await readiness(owner, args, calls)
    assert.equal(result.arm, 'setup')
    const [env] = result.environments
    assert.equal(env.environmentId, environmentId)
    assert.equal(env.nessieAdmission, undefined)
    assert.equal(env.userDecision.projectDefault.model, 'fixture')
    assert.deepEqual(calls, [['t3_project_list', { cursor: 0, limit: 50 }],
      ['orchestrator_capabilities', {}], ['t3_project_read', { projectId: 'demo' }]])
    assert.deepEqual(owner.consumedSources.list(), [
      { scopeType: 'dev_section', scopeId: seed.teamId }, { scopeType: 'user', scopeId: seed.editorId },
      { scopeType: 'project', scopeId: seed.projectId },
      { scopeType: 'channel', scopeId: seed.channelId },
    ])
    assert.equal(owner.consumedSources.hostOutputScopes()[0]?.scopeId, seed.channelId)
    const withStart = { ...owner, resolvedBuiltinToolIds: new Set(['dev_thread_start']) }
    assert.equal((await readiness(withStart, args, [])).environments[0].nessieAdmission, undefined)
    await assert.rejects(runDevThread('dev_thread_start', start(), withStart), /No access/)
    await assert.rejects(readiness(owner, {}, calls), /No access/)
    await assert.rejects(readiness(owner, { projectId: randomUUID() }, calls), /No access/)
    await assert.rejects(readiness({ ...owner, run: { ...owner.run, interactive: false } }, args, calls), /No access/)
    await prisma.message.update({ where: { id: owner.run.messageId }, data: { metadata: {} } })
    await assert.rejects(readiness(owner, args, calls), /No access/)
    assert.equal(calls.length, 3)
    await grant(false)
  })
  it('refuses other people even with full project access and an effective agent grant', async () => {
    await grant(true)
    const userId = seed.outsiderId
    const calls: unknown[] = []
    const result = await readiness(await setup(userId), { projectId: seed.projectId }, calls)
    assert.equal(result.state, 'not_granted')
    assert.deepEqual(result.environments, [])
    assert.deepEqual(calls, [])
    await grant(false)
  })
  readinessChecks(() => ({ seed, ctx, prisma, setup, readiness, grant, environmentId }))
  it('accepts the owner’s canonical DM and refuses a foreign effective user', async () => {
    await grant(true)
    const channelId = await ensureSharedAgentDm(prisma, { ...seed, userId: seed.editorId })
    const dm = await setup(seed.editorId, channelId)
    const args = { projectId: seed.projectId }
    const calls: unknown[] = []
    assert.equal((await readiness(dm, args, calls)).environments[0].nessieAdmission, undefined)
    await assert.rejects(readiness({ ...dm, actorContext: { ...dm.actorContext,
      actionContext: { ...dm.actorContext.actionContext,
        effectiveUserId: UserIdSchema.parse(seed.outsiderId) } } }, args, calls), /No access/)
    assert.equal(calls.length, 2)
    await grant(false)
  })
  it('counts only launched, nonfailed links in this project and rechecks the chosen model', async () => {
    await grant(true)
    const { organizationId, teamId, projectId, agentId } = seed
    const other = await prisma.project.create({ data: { organizationId, teamId, name: 'Different project' } })
    const privateRun = await prisma.run.create({ data: { agentId, threadId: ctx.run.threadId, status: 'completed' } })
    await prisma.runBasisScope.create({ data: {
      organizationId, runId: privateRun.id, scopeType: 'user', scopeId: seed.outsiderId,
    } })
    const restricted = await newTask(prisma, seed)
    await prisma.task.update({ where: { id: restricted.id }, data: { runId: privateRun.id } })
    const startedAt = new Date()
    const link = { environmentId, taskId, organizationId, teamId, projectId, remoteProjectId: 'demo',
      role: 'implementer', title: 'Build', requestDigest: 'fixture', credentialDigest: 'first', startedAt,
      agentId, runId: ctx.run.id, model: 'fixture', provider: 'codex' }
    await prisma.devThreadLink.createMany({ data: [
      { ...link, requestKey: randomUUID(), threadId: randomUUID(), taskId: restricted.id, state: 'idle',
        startedAt: new Date(+startedAt + 1000) },
      { ...link, requestKey: randomUUID(), threadId: randomUUID(), projectId: other.id, state: 'idle' },
      { ...link, requestKey: randomUUID(), threadId: randomUUID(), state: 'failed' },
      { ...link, requestKey: randomUUID(), threadId: null },
      { ...link, requestKey: randomUUID(), threadId: randomUUID(), state: 'idle' },
    ] })
    const calls: unknown[] = []
    const context = await setup()
    await assert.rejects(readiness(context, { projectId: other.id }, calls), /No access/)
    const unlisted = await readiness(context, { projectId, t3ProjectId: 'other' }, calls)
    assert.equal(unlisted.environments[0].reason, 'project_unlisted')
    assert.equal(calls.length, 3)
    const result = await readiness(context, { projectId }, calls)
    const [env] = result.environments
    const [choice] = env.choices
    assert.deepEqual(choice.models[0].recordedLaunches, { count: 2, latestAt: startedAt.toISOString() })
    const selection = { environmentId, t3ProjectId: 'demo', choiceId: choice.choiceId, model: 'fixture', observedAt: env.observedAt, reason: 'Fix' }
    assert.equal((await readiness(context, { projectId, selection }, calls)).preflight.catalogMatch, true)
    assert.equal(calls.filter(call => Array.isArray(call) && call[0] === 'orchestrator_capabilities').length, 3)
    const offline = JSON.parse((await runDevT3Readiness(context, { projectId, selection },
      async () => { throw new Error('private@example.test') })).outputPreview!)
    assert.equal(offline.environments[0].state, 'unknown')
    assert.equal(offline.environments[0].reason, 'unreachable')
    assert.equal(offline.preflight.refusal, 'environment_unavailable')
    assert.ok(!JSON.stringify(offline).includes('private@example.test'))
    await grant(false)
  })
  it('admits only the granted assistant on its owner’s live turn and records both sources', async () => {
    const assistant = await prisma.agent.create({ data: { organizationId: seed.organizationId, name: 'Assistant',
      agentKind: 'personal_assistant', systemManaged: true,
      delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
    await grant(true, assistant.id)
    const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: assistant.id } })
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: assistant.id, status: 'running',
      principalUserId: seed.editorId } })
    const consumedSources = createConsumedSourceSink()
    const messageId = randomUUID()
    const personal = { ...ctx, actorContext: seed.actorContext, agentId: assistant.id,
      agentKind: 'personal_assistant' as const, consumedSources,
      run: { ...ctx.run, interactive: true, id: run.id, threadId: thread.id, messageId } }
    await assert.rejects(authorizeDevThread(personal, environmentId, taskId), /No access/)
    consumedSources.openRequestedReads({ userId: seed.editorId, messageId, scopeKeys: new Set() })
    await authorizeDevThread(personal, environmentId, taskId)
    assert.deepEqual(consumedSources.list(), [
      { scopeType: 'project', scopeId: seed.projectId }, { scopeType: 'user', scopeId: seed.editorId },
    ])
    await assert.rejects(authorizeDevThread({ ...personal, run: { ...personal.run, interactive: false } },
      environmentId, taskId), /No access/)
    const otherTeam = { ...personal, channel: { ...personal.channel, owningTeamId: randomUUID() } }
    await assert.rejects(authorizeDevThread(otherTeam, environmentId, taskId), /No access/)
  })
  it('wakes only the launching work once per local T3 request and respects revocation', async () => {
    await grant(true)
    const threadId = randomUUID()
    const link = await prisma.devThreadLink.create({ data: { environmentId, taskId, threadId,
      organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, remoteProjectId: 'demo',
      role: 'implementer', title: 'Build', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'first',
      agentId: seed.agentId, runId: ctx.run.id } })
    const { instanceId } = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
    const { ticketWorkId } = await prisma.run.findUniqueOrThrow({ where: { id: ctx.run.id } })
    assert.ok(ticketWorkId && instanceId)
    const routes = await createWakeWriter(prisma, seed, link, ticketWorkId, instanceId)
    const candidate = { id: link.id, workId: ticketWorkId, triggerId: seed.triggerId, instanceId }
    const now = new Date()
    const claimed = await claimDevThreadChecks(prisma, now, ticketWorkId)
    assert.deepEqual(claimed.find(row => row.id === link.id), candidate)
    assert.deepEqual(await claimDevThreadChecks(prisma, now, ticketWorkId), [])
    // Reading the log just before the next sweep must not postpone a request.
    await prisma.devThreadLink.update({ where: { id: link.id },
      data: { lastCheckedAt: new Date(now.getTime() + 9_999), updatedAt: link.updatedAt } })
    const due = new Date(now.getTime() + 10_000)
    const claims = await Promise.all([claimDevThreadChecks(prisma, due, ticketWorkId),
      claimDevThreadChecks(prisma, due, ticketWorkId)])
    assert.deepEqual(claims.flat().filter(row => row.id === link.id), [candidate])
    let itemId = 'first'
    let pendingRequestCount = 1
    let reads = 0
    let wakes = 0
    let runId = 'foreign'
    let visibility = 'inherited'
    let failDelivery = false
    const client = new DevT3Client(async (tool, args) => {
      assert.equal(tool, 't3_thread_read')
      assert.equal(args.threadId, threadId)
      if (reads === 1) assert.equal(args.afterPosition, 10_100)
      reads++
      const updatedAt = new Date().toISOString()
      return { isError: false, content: [], structuredContent: {
        thread: { threadId, projectId: 'demo', title: 'Build', status: 'running', archived: false,
          settled: false, pendingRequestCount, latestRunId: 'authorized', providerInstanceId: 'codex', model: 'fixture', updatedAt },
        items: [{ itemId, runId, position: 7, sourceThreadId: threadId, visibility, status: 'pending',
          type: 'approval_request', title: null, text: 'private request text', textTruncated: true, updatedAt }],
        nextPosition: 10_100 + reads - 1, hasMore: false,
      } }
    }, async () => {})
    const seam: TicketWorkSeam = {
      startTicketWork: async () => { throw new Error('Must never start work') },
      wakeTicketWork: async (_tx, input) => {
        assert.equal(input.workId, ticketWorkId)
        assert.equal(input.reason, 't3_request')
        assert.equal(input.event.id, link.id)
        assert.doesNotMatch(JSON.stringify(input.event), /private request text/)
        if (failDelivery) throw new Error('temporary delivery failure')
        wakes++
        return { outcome: 'woken', workId: input.workId }
      },
    }
    const observed = observeTicketDeliveryLocks(prisma, seed.triggerId)
    const check = () => checkDevThreadRequest(observed, candidate,
      { resolve: async () => null }, seam, async () => ({ client, credentialDigest: 'first' }), routes)
    await check()
    assert.equal(wakes, 0)
    visibility = 'local'
    await check()
    assert.equal(wakes, 0)
    runId = 'authorized'
    await Promise.all([check(), check()])
    await check()
    assert.equal(wakes, 1)
    assert.equal(await prisma.devTicketCoordination.count({ where: { writerId: link.id } }), 0)
    pendingRequestCount = 0
    itemId = 'second'
    await check()
    assert.equal(wakes, 1)
    pendingRequestCount = 1
    failDelivery = true
    await assert.rejects(check(), /temporary delivery failure/)
    failDelivery = false
    await check()
    assert.equal(wakes, 2)
    const before = reads
    await grant(false)
    await check()
    assert.equal(reads, before)
    await prisma.devTicketWriter.update({ where: { id: link.id }, data: { releasedAt: new Date() } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
  })
  it('allows legacy reads and interruption but refuses unreserved writes', async () => {
    await grant(true)
    const threadId = randomUUID()
    const link = await prisma.devThreadLink.create({ data: { environmentId, taskId, threadId,
      organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, remoteProjectId: 'demo',
      role: 'reviewer', title: 'Review', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'first',
      agentId: seed.agentId, runId: ctx.run.id } })
    const at = new Date().toISOString()
    const responses = {
      t3_thread_send: { threadId, messageId: 'msg', runId: 'run', status: 'running', delivery: 'started' },
      t3_thread_wait: { threadId, runId: 'run', status: 'running', timedOut: true },
      t3_thread_interrupt: { threadId, runId: 'run', status: 'interrupt_requested' },
      t3_thread_read: { thread: { threadId, projectId: 'demo', title: 'Fixture', status: 'interrupted',
        archived: false, settled: false, pendingRequestCount: 0, providerInstanceId: 'codex',
        model: 'fixture', updatedAt: at }, items: [], nextPosition: null, earlierPosition: null, hasMore: false },
    }
    const calls: string[] = []
    const client = new DevT3Client(async (name, args) => {
      assert.equal(args.threadId, threadId)
      assert.ok(Object.hasOwn(responses, name))
      calls.push(name)
      return { isError: false, content: [], structuredContent: responses[name as keyof typeof responses] }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'first' })
    const target = { sessionId: link.id }
    await assert.rejects(runDevThread('dev_thread_send', { ...target, requestKey: randomUUID(), message: 'Continue' }, ctx, connect), /writer reservation/)
    await runDevThread('dev_thread_wait', { ...target, timeoutMs: 1 }, ctx, connect)
    await runDevThread('dev_thread_interrupt', { ...target, requestKey: randomUUID() }, ctx, connect)
    await runDevThread('dev_thread_read', target, ctx, connect)
    assert.deepEqual(calls, ['t3_thread_wait', 't3_thread_interrupt', 't3_thread_read'])
    assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })).state, 'idle')
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: randomUUID() }, ctx, connect), /No access/)
    assert.equal(calls.length, 3)
  })
  it('discovers only granted registrations in the selected team and honours the placement and pause', async () => {
    await grant(true)
    const organizationId = seed.organizationId
    const teamId = seed.teamId
    const settings = { organizationId, pairingOwnerUserId: seed.editorId, pairingTeamId: teamId,
      label: 'Dev host', scopeKind: 'organization' as const, status: 'online' as const,
      lastSeenAt: new Date(), devKind: 'team',
      profiles: ['workspace_sandbox' as const], devSettings: { maxSessions: 8 } }
    const host = await prisma.executor.create({ data: settings })
    const other = await prisma.executor.create({ data: settings })
    const unregistered = await prisma.mcpServerInstance.create({ data: { organizationId, accountLabel: 'Hidden',
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId } })
    const hidden = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: unregistered.id } })
    const secret = 'dev-fixture'
    const context = { ...ctx, executorCommandEncryptionSecret: secret,
      resolvedBuiltinToolIds: new Set(['dev_thread_start']) }
    const route = fixtureRoute(seed, environmentId, host.id)
    const routes = async () => [route]
    const threadId = randomUUID()
    const calls: string[] = []
    const client = new DevT3Client(async (name, args) => {
      calls.push(name)
      const result = fixtureRead(name) ?? (name === 't3_project_list' ? { projects: [{ id: 'demo', title: 'Demo' }], nextCursor: null }
        : name === 't3_thread_interrupt' ? { threadId, runId: 'run', status: 'interrupt_requested' }
        : { threadId, projectId: 'demo', status: 'running', runId: 'run',
          modelSelection: args.modelSelection })
      return { isError: false, content: [], structuredContent: result }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'first' })
    const capacity = async () => JSON.parse((await runDevMachines(context, connect, routes)).outputPreview!)
    assert.deepEqual((await capacity()).unassignedEnvironments,
      [{ id: environmentId, projects: [] }])
    const elsewhere = await prisma.team.create({ data: { projectId: seed.projectId, name: 'Elsewhere' } })
    const external = await prisma.mcpServerInstance.create({ data: { organizationId, accountLabel: 'Other team',
      catalogEntryId: DEV_T3_CATALOG_ID,
      scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId, lifecycleState: 'active' } })
    const outside = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: external.id } })
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance: external,
      descriptors: [DEV_T3_GRANT],
      classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
    const tool = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: external.id } })
    await setAgentToolPolicyForRegistryEntry(prisma, { actorUserId: seed.editorId, actorTeamId: teamId,
      agentId: seed.agentId, organizationId, toolRegistryEntryId: tool.id, enabled: true })
    // Even a retained, effective grant must not cross the selected-team registration boundary.
    await prisma.devEnvironment.update({ where: { id: outside.id }, data: { teamId: elsewhere.id } })
    assert.ok(!JSON.stringify(await capacity()).includes(outside.id))
    const outsider = { ...context, channel: { ...context.channel, owningTeamId: elsewhere.id } }
    await assert.rejects(runDevMachines(outsider, connect), /No access/)
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { teamId, machineId: host.id } })
    await prisma.devTicketPlacement.create({ data: { taskId, pinnedMachineId: other.id, setByUserId: seed.editorId } })
    const offer = await capacity()
    const owner = await setup()
    const report = await readiness(owner, { projectId: seed.projectId }, [])
    assert.deepEqual(report.environments.map((env: { environmentId: string }) => env.environmentId), [environmentId])
    const providers = ['primary', 'secondary'].map(providerInstanceId => ({ providerInstanceId,
      driverKind: 'codex', canRunChildTask: true, constraints: [], models: [{ id: 'fixture' }] }))
    const duplicate = await runDevT3Readiness(owner, { projectId: seed.projectId },
      async () => new DevT3Client(async name => ({
      isError: false, content: [], structuredContent: name === 't3_project_list' ? { projects: [], nextCursor: null }
        : { providers },
    }), async () => {}))
    const sameHost = JSON.parse(duplicate.outputPreview)
    assert.equal(sameHost.environments[0].choices.length, 2)
    assert.deepEqual(sameHost.machineQuotas, [{ machineId: host.id, provider: 'codex', bucket: 'unknown',
      shared: 'unknown', checkedAt: null }])
    assert.equal(offer.machines.find((m: { id: string }) => m.id === host.id).environments[0].id, environmentId)
    assert.equal(offer.catalogue, 'ticket-placement/v1')
    assert.doesNotMatch(JSON.stringify(offer), /"load"|"allowances"|"remainingPercent"|Dev host/)
    assert.equal(offer.placement.pinnedMachineId, other.id)
    assert.ok(!JSON.stringify(offer).includes(hidden.id))
    await assert.rejects(runDevThread('dev_thread_start', start(), context, connect, routes), /pinned_elsewhere/)
    assert.ok(!calls.includes('t3_thread_launch'))
    await prisma.devTicketPlacement.update({ where: { taskId }, data: { pinnedMachineId: null, platform: 'linux' } })
    await assert.rejects(runDevThread('dev_thread_start', start(), context, connect, routes), /platform_mismatch/)
    await prisma.devTicketPlacement.delete({ where: { taskId } })
    // A new assignment fixture isolates pause checks from the preceding history fixtures.
    const otherTask = await newTask(prisma, seed)
    const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: seed.agentId } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId: seed.projectId,
      agentId: seed.agentId,
      threadId: thread.id, taskId: otherTask.id, triggerId: seed.triggerId, status: 'active' } })
    const run = await prisma.run.create({ data: { threadId: thread.id, agentId: seed.agentId, triggerId: seed.triggerId,
      ticketWorkId: work.id, status: 'running' } })
    Object.assign(context, ticketWorkToolContext(prisma, seed, work))
    context.run.id = run.id
    const launch = () => fixtureStart(seed, otherTask.id, environmentId)
    const link = await runDevThread('dev_thread_start', launch(), context, connect, routes)
    assert.ok('sessionId' in link)
    assert.ok((await changeDevPause(prisma, secret, seed.actorContext, host.id, { until: null }))?.pause)
    await assert.rejects(runDevThread('dev_thread_start', launch(), context, connect, routes), /work_paused/)
    await assert.rejects(runDevThread('dev_thread_send', { sessionId: link.sessionId,
      requestKey: randomUUID(), message: 'More' }, context, connect, routes), /work_paused/)
    await interruptPausedDevThreads(prisma, host.id, async () => { throw new Error('Connection lost') })
    assert.ok(await prisma.taskEvent.count({ where: { taskId: otherTask.id, eventType: 'dev_interrupt_pending',
      payload: { path: ['sessionId'], equals: link.sessionId } } }))
    const targeted: string[] = []
    await interruptPausedDevThreads(prisma, host.id, async (row, key) => {
      targeted.push(row.threadId)
      if (row.threadId !== threadId) return { status: 'completed' }
      return client.interrupt(row.threadId, key)
    }, undefined, () => new Date(Date.now() + 61_000))
    assert.ok(targeted.includes(threadId))
    assert.ok(calls.includes('t3_thread_interrupt'))
  })
  it('moves after a refused selection and fences a lost launch after registration removal',
    async () => {
      await grant(true)
      await checkWithdrawnLaunch(ctx, seed, environmentId)
    })
  it('coordinates UI turns and recovers the original writer', async () => { await grant(true); await checkTicketSpecialistTurns(ctx, seed, environmentId) })
  it('orders backend turns and refuses revoked or stale work', async () => { await grant(true); await checkTicketSpecialistRefusals(ctx, seed, environmentId) })
  it('routes setup to a Computer owner outside the ticket channel', async () => ownerCopy())
})
