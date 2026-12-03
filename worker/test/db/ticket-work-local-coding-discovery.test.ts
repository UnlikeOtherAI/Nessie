import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { assertExecutorMcpCallPayload, createExecutorCommand, localTicketCodingBindingAvailable,
  pollExecutorCommand } from '@nessie/executor-manage'
import { RunExecuteJobPayloadSchema, type ExecutorCodingSessionsFacts } from '@nessie/schemas'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { prepareTicketWorkRun, withoutMcpTools } from '../../src/run/execute/ticket-work-standing-gate.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { bridgeReport, heartbeat, pairKey } from '../../../packages/team-admin/test/standing-policy-binding-fixture.js'
import { createCodingHarness, type CodingHarness } from '../../../executor/test/coding-session-harness.js'
import { CODING_SESSIONS_CONFIG_DIGEST_ENV } from '../../../executor/src/coding-session/config.js'
import { acceptSessionPairingSource } from '../../../executor/src/coding-session/session-authority.js'
import { createCodingSessionsDaemon } from '../../../executor/src/coding-sessions-daemon.js'
import { newLocalCommandPolicy } from '../../../executor/src/command-policy.js'
import { deleteLocalAppsLane, LANE_SECRET, localAppsToolPolicy, seedLocalAppsExecutor, startStandInDaemon } from './executor-lane-fixture.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { runDatabaseTest } from './support.js'

for (const history of ['originless', 'policy-only'] as const) runDatabaseTest(
  `local ticket pickup discovers and dispatches coding tools and reconciles a retained ${history} session`, async () => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const executorId = randomUUID()
  const runIds: string[] = []
  let harness: CodingHarness | undefined
  let daemon: ReturnType<typeof startStandInDaemon> | undefined
  try {
    harness = await createCodingHarness({ reviewedDigest: true, codingSessions: { ticketQuestions: true } })
    const pairingSource = { kind: 'unbound_local' as const, executorId,
      acceptedPairing: { kind: 'code' as const, id: randomUUID() }, machinePublicKeyDigest: 'a'.repeat(64) }
    await acceptSessionPairingSource(dirname(harness.configPath), pairingSource)
    const facts: ExecutorCodingSessionsFacts = { agents: ['claude'], allowedToolCount: 0, rootNames: ['work'], serverName: 'coding-sessions',
      environmentNames: [], permissionMode: { claude: 'default' }, ticketQuestions: true, existingSessions: true,
      configDigest: harness.server.env![CODING_SESSIONS_CONFIG_DIGEST_ENV]! }
    const codingBridge = createCodingSessionsDaemon({ executorId, commandRules: newLocalCommandPolicy,
      facts, servers: [harness.server], sessions: harness.manager, log: () => undefined,
      pairingSource: () => pairingSource })
    const toolPolicy = await localAppsToolPolicy(prisma, s.organizationId)
    await prisma.agent.update({ where: { id: s.agentId }, data: { toolPolicy } })
    await seedLocalAppsExecutor(prisma, s.actorContext, { executorId, agentId: s.agentId,
      organizationId: s.organizationId, userId: s.editorId, mcpServers: ['coding-sessions'],
      codingSessions: facts })
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    await drainTicketJobs(prisma, s, new Set())
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: s.agentId, ticketWork: { taskId: task.id } } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', runId: run.id } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    runIds.push(run.id)
    // Migrated work keeps the old namespace. Its retired policy cannot authorize a command.
    const policy = history === 'policy-only' ? await prisma.executorStandingPolicy.create({ data: {
      agentId: s.agentId, authorUserId: s.editorId, organizationId: s.organizationId, triggerDigest: 'retired',
      hostProfile: {}, status: 'ended', endedReason: 'person', endedAt: new Date(),
    } }) : null
    if (policy) await prisma.agentTicketWork.update({ where: { id: run.ticketWorkId! }, data: { policyId: policy.id } })
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    const ticketWork = await prepareTicketWorkRun(prisma, { context, payload })
    assert.ok(ticketWork)
    const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma),
      executorCommandEncryptionSecret: LANE_SECRET } as ExecutionDependencies
    const prepare = () => prepareRunExecutorToolset(deps,
      { context, hostOutput: null, payload, ticketWork, toolPolicy })
    const tools = await prepare()
    const catalogOf = (descriptors: typeof tools.descriptors) =>
      createRunToolCatalog({ builtins: [], executorDescriptors: descriptors, mcpToolset: withoutMcpTools() })
    const catalog = catalogOf(tools.descriptors)
    const ids = ['coding_session_list', 'coding_session_start', 'coding_session_wait', 'coding_session_answer']
    assert.ok(JSON.parse(catalog.execute({ action: 'search', query: 'coding session' }).output).matchCount > 0)
    const loaded = catalog.execute({ action: 'load', operationIds: ids })
    assert.equal(loaded.success, true, loaded.output)
    assert.ok(ids.every(id => catalog.isActive(id)))
    assert.equal(catalog.hasOperation('coding_session_push'), false)
    assert.equal((await tools.dispatch('coding_session_list', {}, 'ticket-list')).success, true)

    const [scope] = context.ticketWorkMachine!.coding
    assert.ok(scope)
    const binding = await prisma.executorBinding.findFirstOrThrow({ where: { runId: run.id, executorId, operationKey: 'mcp.call' } })
    const target = { bindingId: binding.id, executorId, runId: run.id }
    const actor = payload.actorContext
    const owner = { agentId: s.agentId, actorUserId: s.editorId, contextId: scope.contextId }
    const body = (tool: string, args: Record<string, unknown>) => ({
      runId: run.id, owner, args: { server: 'coding-sessions', tool, arguments: args },
    })
    const request = body('session_list', { managedOnly: true })
    const enqueue = (toolName: string, requestBody: ReturnType<typeof body>,
      ticketStartRole?: 'implementer' | 'reviewer') => prisma.$transaction(async tx => {
      const commandId = randomUUID()
      const queue = await tx.queueJob.create({ data: {
        topic: 'executor.command', payload: { commandId }, status: 'processing',
      } })
      const call = await tx.toolCall.create({ data: { runId: run.id, agentId: s.agentId,
        executorBindingId: binding.id, toolName, inputSummary: toolName, startedAt: new Date() } })
      await createExecutorCommand(tx, { bindingId: binding.id, commandId, toolCallId: call.id, queueJobId: queue.id,
        actorContext: actor, encryptionSecret: LANE_SECRET, expiresAt: new Date(Date.now() + 60_000),
        payload: requestBody, ticketStartRole })
      return commandId
    })
    daemon = startStandInDaemon(prisma, { codingBridge, executorId, sessions: harness.manager })
    const role = history === 'originless' ? 'reviewer' : 'implementer'
    const start = (requestedRole: 'implementer' | 'reviewer' = role) => tools.dispatch('coding_session_start',
      { agent: 'claude', role: requestedRole, root: 'work', task: 'Read the ticket.' }, randomUUID())
    const started = await start()
    assert.equal(started.success, true, started.output)
    const [sessionId] = (await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })).sessionIds
    assert.ok(sessionId)
    assert.deepEqual(daemon.delivered[0]?.owner, owner)
    assert.equal(daemon.delivered[0]?.args.tool, 'session_start')

    const sessionOrigins = policy
      ? { [sessionId]: { policyId: policy.id, executorId, startedAt: new Date().toISOString() } } : {}
    await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { sessionOrigins } })
    const meta = join(harness.stateDir, 'sessions', sessionId, 'meta.json')
    await rename(meta, meta + '.saved')
    try {
      const scan = await codingBridge.report()
      assert.ok(scan)
      assert.deepEqual(scan, { sessions: [], complete: false })
      const key = await pairKey(prisma, executorId)
      await heartbeat(prisma, { executorId, key, localMcp: [{
        available: true, server: 'coding-sessions', observedAt: new Date().toISOString(),
        codingSessions: [], codingSessionsComplete: true,
      }] })
      assert.equal((await start()).success, false, 'an older scanner cannot release the retained role')
      await heartbeat(prisma, { executorId, key, localMcp: [{
        available: true, server: 'coding-sessions', observedAt: new Date().toISOString(),
        codingSessions: scan.sessions, codingSessionsVerifiedComplete: scan.complete,
      }] })
      assert.equal((await start()).success, false, 'an unreadable retained session still occupies its ticket role')
      const startPayload = body('session_start', { agent: 'claude', root: 'work', task: 'Read the ticket.' })
      await assert.rejects(enqueue('coding_session_start', startPayload, role), /yet to confirm/)
      assert.deepEqual((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: scope.workId } })).sessionIds,
        [sessionId])
    } finally {
      await rename(meta + '.saved', meta)
    }
    const list = async () => (await tools.dispatch('coding_session_list', {}, randomUUID())).output
    assert.match(await list(), /yet to confirm/)
    assert.ok(!(await list()).includes(sessionId))
    assert.equal((await start()).success, false)
    const report = async (ownerKey: string, id = sessionId) => {
      const data = bridgeReport([{ ownerKey, sessionId: id, title: scope.title }])
      await prisma.executor.update({ where: { id: executorId },
        data: { localMcp: data, localMcpObservedAt: new Date() } })
    }
    await report(`sha256:${'d'.repeat(64)}`)
    assert.ok(!(await list()).includes(sessionId))
    const conflicted = await start()
    assert.equal(conflicted.success, false)
    assert.match(conflicted.output, /yet to confirm/)
    const replacement = body('session_start', { agent: 'claude', root: 'work', task: 'Read the ticket.' })
    await assert.rejects(enqueue('coding_session_start', replacement, role), /yet to confirm/)
    const status = body('session_status', { sessionId })
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, status, actor))
    if (history === 'originless') {
      const unknown = randomUUID()
      await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { sessionIds: [unknown] } })
      await report(scope.ownerKey, unknown)
      for (const requestedRole of ['implementer', 'reviewer'] as const) {
        const refused = await start(requestedRole)
        assert.equal(refused.success, false)
        assert.match(refused.output, /yet to confirm/)
      }
      assert.ok(!(await list()).includes(unknown))
      await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { sessionIds: [sessionId] } })
    }
    await report(scope.ownerKey)
    assert.ok((await list()).includes(sessionId))
    // The report uses the implementer title for both histories. Only the original start identifies the reviewer.
    const wrongRole = role === 'reviewer' ? 'implementer' : 'reviewer'
    for (const tool of ['session_question_status', 'session_question_answer']) {
      const args = tool === 'session_question_status' ? { sessionId } : {
        sessionId, requestId: randomUUID(), providerRequestId: 'fixture-request',
        answers: [{ questionId: 'database', values: ['SQLite'] }],
      }
      await assertExecutorMcpCallPayload(prisma, binding.id, body(tool, { ...args, role }), actor)
      await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id,
        body(tool, { ...args, role: wrongRole }), actor))
    }
    const waited = await tools.dispatch('coding_session_wait', { role, wait: false }, randomUUID())
    assert.equal(waited.success, true, waited.output)
    assert.ok(daemon.delivered.some(call => call.args.tool === 'session_question_status'))
    await daemon.stop()
    daemon = undefined
    await prisma.executorCodingSessionCloseRequest.create({ data: { executorId, ownerKey: scope.ownerKey,
      sessionId, reason: 'machine_reassigned' } })
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, status, actor))
    assert.ok(!(await list()).includes(sessionId))
    await prisma.agentTicketWork.update({ where: { id: scope.workId }, data: { sessionIds: [], sessionOrigins: {} } })
    assert.ok(!(await list()).includes(sessionId), 'a late report must not readopt a withdrawn legacy session')
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_list', {}), actor))
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_user_action', {}), actor))
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.id, body('session_status', { sessionId: randomUUID() }), actor))
    assert.equal(await localTicketCodingBindingAvailable(prisma, actor, { ...target, executorId: randomUUID() }), false)
    assert.equal(await localTicketCodingBindingAvailable(prisma, { ...actor,
      actionContext: { ...actor.actionContext, purpose: 'other' } }, target), false)

    const commandId = await enqueue('coding_session_list', request)
    const poll = () => pollExecutorCommand(prisma, LANE_SECRET, executorId, new Date(),
      { humanAuthority: deps.humanAuthorityAdmission })
    assert.deepEqual((await poll())?.payload, request)
    const saved = await prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    assert.deepEqual((saved.humanAuthority as { actor: unknown }).actor, { actorId: s.agentId, actorType: 'agent' })
    await prisma.executorPrivateAssignment.deleteMany({ where: { executorId, agentId: s.agentId } })
    assert.equal(await poll(), null, 'a command waiting for its receipt is fenced on redelivery')
    assert.equal((await tools.dispatch('coding_session_list', {}, 'revoked-list')).success, false)
    assert.equal(catalogOf((await prepare()).descriptors).execute({ action: 'load', operationIds: ids }).success, false)
  } finally {
    try {
      await daemon?.stop()
      await harness?.cleanup()
      await deleteLocalAppsLane(prisma, { executorId, organizationId: s.organizationId, runIds })
      await s.cleanup()
    } finally { await prisma.$disconnect() }
  }
})
