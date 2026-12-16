import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolveApprovalRequest } from '../../../api/src/services/approvals.js'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { checkDevThreadRequest } from '../../src/control/dev-thread-requests.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { queueTicketWorkRun } from '../../src/control/ticket-work-run.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { fixtureRead, fixtureRoute, fixtureStart } from './dev-ticket-writer.js'
import { newTask, ticketWorkToolContext, type TicketWorkSeed } from './ticket-work-fixture.js'

type Parent = ReturnType<typeof ticketWorkToolContext>
type Calls = { name: string; args: Record<string, unknown> }[]
const response = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
const ring = 'dev-fixture'

async function coordinationFixture(parent: Parent, seed: TicketWorkSeed, kind: 'ui' | 'backend') {
  const { prisma } = parent
  const { organizationId, teamId, projectId, agentId, channelId, triggerId } = seed
  const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
    pairingOwnerUserId: seed.editorId, label: 'Coordination', scopeKind: 'organization',
    status: 'online', lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 8 } } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId,
    catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId,
    accountLabel: 'Coordination ' + randomUUID(), lifecycleState: 'active' } })
  const env = await prisma.devEnvironment.create({ data: { organizationId, teamId,
    instanceId: instance.id, machineId: machine.id } })
  const environmentId = env.id
  await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
    descriptors: [DEV_T3_GRANT],
    classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
  const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
  await setAgentToolPolicyForRegistryEntry(prisma, { organizationId, agentId,
    actorUserId: seed.editorId, actorTeamId: teamId, toolRegistryEntryId: entry.id, enabled: true })
  const task = await newTask(prisma, seed, { detail: 'Approved ticket requirements' })
  const thread = await prisma.thread.create({ data: { channelId, agentId } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId, projectId, agentId, taskId: task.id,
    threadId: thread.id, triggerId, status: 'active', startedByUserId: seed.editorId } })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  const kickoff = await prisma.$transaction(async tx => {
    const delivery = await tx.agentTriggerDelivery.create({ data: { triggerId, source: 'ticket',
      launchRevision: trigger.launchRevision, status: 'delivered', deliveredAt: new Date(),
      payload: { eventType: 'moved', taskId: task.id, workId: work.id, originKind: 'session', outcome: 'pickup' } } })
    return queueTicketWorkRun(tx, { work, trigger: { ...trigger, agentId, organizationId }, deliveryId: delivery.id,
      event: { reason: 'pickup', at: new Date().toISOString(), summary: 'Ticket picked up', text: 'Read the ticket.' } })
  })
  assert.equal(kickoff.kind, 'started')
  const initial = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id, triggerId } })
  const run = await prisma.run.update({ where: { id: initial.id }, data: { status: 'running' } })
  const ctx = { ...ticketWorkToolContext(prisma, seed, work), mcpSecrets: parent.mcpSecrets,
    executorCommandEncryptionSecret: ring }
  ctx.run.id = run.id
  const route = fixtureRoute(seed, environmentId, machine.id)
  const routes = async () => [route]
  const calls: Calls = []
  const remote = { latest: null as string | null, terminal: 'completed', active: false, archived: false,
    lost: false, question: null as string | null, protectedItem: null as string | null }
  const messages = new Map<string, Record<string, unknown>>()
  const sentAnswers = new Set<string>()
  const threadId = randomUUID()
  const branch = 'nessie/' + task.id + '/' + work.id
  const connect = async () => ({ credentialDigest: 'first', client: new DevT3Client(async (name, args) => {
    calls.push({ name, args })
    const facts = fixtureRead(name)
    if (facts) return response(facts)
    if (name !== 't3_thread_launch') assert.equal(args.threadId, threadId)
    const at = new Date().toISOString()
    if (name === 't3_thread_launch') {
      assert.equal(args.message, undefined)
      assert.equal((args.workspaceStrategy as { branch: string }).branch, branch)
      return response({ threadId, projectId: 'demo', modelSelection: args.modelSelection, runId: null, status: null })
    }
    if (name === 't3_thread_read') return response({
      thread: { threadId, projectId: 'demo', title: 'Coordinated writer', archived: remote.archived, settled: false,
        branch, worktreePath: '/fixture/worktree', status: remote.active ? 'running' : remote.terminal,
        latestRunId: remote.latest, activeRunId: remote.active ? remote.latest : null,
        pendingRequestCount: Number(!!remote.question) + Number(!!remote.protectedItem),
        pendingQuestionRequestIds: remote.question ? [remote.question] : [], runtimeMode: 'approval-required',
        providerInstanceId: 'codex', model: 'fixture', updatedAt: at },
      recentRuns: remote.latest ? [{ runId: remote.latest, status: remote.active ? 'running' : remote.terminal,
        startedAt: at, providerInstanceId: 'codex', model: 'fixture' }] : [],
      items: remote.protectedItem ? [{ sourceThreadId: threadId, itemId: remote.protectedItem, runId: remote.latest,
        position: 1, visibility: 'local', status: 'pending', type: 'secret_request', title: null,
        text: 'protected prompt text', textTruncated: false, updatedAt: at }] : [],
      hasMore: false, nextPosition: null,
    })
    if (name === 't3_thread_send') {
      assert.equal(args.mode, 'queue')
      const key = String(args.clientRequestId)
      const seen = messages.get(key)
      if (seen) {
        assert.equal(seen.message, args.message)
        return response(seen.receipt as Record<string, unknown>)
      }
      remote.latest = randomUUID()
      remote.active = true
      const receipt = { threadId, runId: remote.latest, messageId: remote.latest, status: 'running', delivery: 'started' }
      messages.set(key, { message: args.message, receipt })
      if (remote.lost) {
        remote.lost = false
        throw new Error('The remote accepted the send before the connection failed')
      }
      return response(receipt)
    }
    if (name === 't3_pending_request') {
      assert.equal(args.requestId, remote.question)
      if (args.action === 'read') return response({ requestId: remote.question,
        questions: [{ id: 'q', header: 'Fixture', question: String(remote.question), options: [] }] })
      assert.equal(args.action, 'respond')
      assert.ok(!sentAnswers.has(String(args.requestId)))
      sentAnswers.add(String(args.requestId))
      remote.question = null
      return response({ sequence: 3 })
    }
    if (name === 't3_thread_interrupt') {
      remote.active = false
      remote.terminal = 'interrupted'
      return response({ threadId, runId: remote.latest, status: 'no_active_run' })
    }
    assert.equal(name, 't3_thread_organize')
    remote.archived = true
    return response({ sequence: 5 })
  }, async () => {}) })
  const launch = await runDevThread('dev_thread_start', { ...fixtureStart(seed, task.id, environmentId),
    coordination: kind }, ctx, connect, routes)
  assert.ok('sessionId' in launch)
  const sessionId = launch.sessionId as string
  const session = await prisma.devTicketCoordination.findFirstOrThrow({ where: { writerId: sessionId, kind: 'session' } })
  assert.equal(session.coordinatorRunId, run.id)
  const update = () => ({ wakeTicketWork: async (tx, input) => {
    assert.ok(!JSON.stringify(input.event).includes('protected prompt text'))
    await tx.agentTicketWork.update({ where: { id: work.id }, data: { wakeCount: { increment: 1 } } })
    return { outcome: 'woken', workId: work.id }
  }, startTicketWork: async () => assert.fail('The request path must not launch a writer') }) satisfies TicketWorkSeam
  const check = (humanAuthority?: HumanAuthorityAdmission) => checkDevThreadRequest(prisma,
    { id: sessionId, workId: work.id, instanceId: env.instanceId!, triggerId },
    parent.mcpSecrets!.resolver, update(), connect, routes,
    { ring, humanAuthority, realtimeTransport: ctx.realtimeTransport })
  const tool = (args: Record<string, unknown>) => runDevThread('dev_thread_coordinate', { ...args, sessionId }, ctx, connect, routes)
  const assign = async (role: string) => {
    const specialist = await prisma.agent.create({ data: { name: role + ' ' + work.id.slice(0, 8),
      organizationId, teamId, projectId, ownerUserId: seed.editorId, visibility: 'team', model: role === 'design' ? 'claude-fable-5' : 'fixture-model' } })
    const edge = await prisma.agentSpecialist.create({ data: { organizationId, coordinatorAgentId: agentId,
      specialistAgentId: specialist.id, targetOwnerUserId: seed.editorId, createdByUserId: seed.editorId,
      enlistmentActorContext: seed.actorContext, purpose: role } })
    const result = await tool({ action: 'assign', role, agentId: specialist.id, evidence: 'Approved criteria and evidence' })
    assert.ok('assignmentId' in result)
    const item = await prisma.devTicketCoordination.findFirstOrThrow({ where: { writerId: sessionId,
      delegationId: result.assignmentId as string } })
    return { item, edge, finish: (resultText: string) => prisma.agentDelegation.update({ where: {
      id: result.assignmentId as string }, data: { status: 'completed', resultText } }) }
  }
  const finish = (terminal = 'completed') => { remote.active = false; remote.terminal = terminal }
  const query = () => prisma.devTicketCoordination.findMany({ where: { writerId: sessionId } })
  const release = (itemId: string) => tool({ action: 'release', itemId })
  const interrupt = (retire = false) => runDevThread('dev_thread_interrupt', {
    sessionId, retire, requestKey: randomUUID(),
  }, ctx, connect, routes)
  const send = (message: string, requestKey = randomUUID()) => runDevThread('dev_thread_send', {
    sessionId, requestKey, message,
  }, ctx, connect, routes)
  return { prisma, work, task, sessionId, tool, assign, release, check, finish, query, interrupt, send,
    calls, remote, messages, sentAnswers, connect, routes, ctx, environmentId }
}

export async function checkTicketSpecialistTurns(parent: Parent, seed: TicketWorkSeed) {
  const f = await coordinationFixture(parent, seed, 'ui')
  if (!await f.prisma.agent.count({ where: { organizationId: seed.organizationId, agentKind: 'personal_assistant' } })) {
    await f.prisma.agent.create({ data: { organizationId: seed.organizationId, name: 'Personal Assistant',
      agentKind: 'personal_assistant' } })
  }
  const html = '<!doctype html><html><body><main>Mockup</main></body></html>'
  const design = await f.assign('design')
  const architect = await f.assign('architect')
  const tester = await f.assign('tester')
  const researcher = await f.assign('researcher')
  await tester.finish('Acceptance criteria')
  await architect.finish('Can the writer reuse the existing view?')
  await researcher.finish('Finding: https://example.test/source')
  const researchBasis = { scopeType: 'project', scopeId: seed.projectId } as const
  await f.prisma.agentDelegation.update({
    where: { id: researcher.item.delegationId! }, data: { resultDisclosureBasis: [researchBasis] },
  })
  const research = await f.tool({ action: 'result', itemId: researcher.item.id })
  assert.match(JSON.stringify(research), /example.test\/source/)
  assert.deepEqual(f.ctx.consumedSources!.list(), [researchBasis])
  await f.release(tester.item.id)
  await f.release(architect.item.id)
  await f.check()
  assert.equal(f.messages.size, 0)
  const designResult = await design.finish(html)
  const initialRunId = f.ctx.run.id
  await f.prisma.run.update({ where: { id: initialRunId }, data: { status: 'completed' } })
  await returnDelegationResults(f.prisma, designResult)
  await returnDelegationResults(f.prisma, designResult)
  const deliveries = await f.prisma.agentTriggerDelivery.findMany({
    where: { triggerId: seed.triggerId, dedupeKey: 'specialist-return:' + f.sessionId + ':' + initialRunId },
  })
  assert.equal(deliveries.length, 1)
  const resumed = await f.prisma.run.findFirstOrThrow({
    where: { ticketWorkId: f.work.id, triggerDeliveryId: deliveries[0]!.id },
  })
  const job = await f.prisma.queueJob.findFirstOrThrow({ where: { payload: { path: ['runId'], equals: resumed.id } } })
  const actor = (job.payload as { actorContext: typeof f.ctx.actorContext }).actorContext
  assert.equal(actor.actor.actorType, 'agent')
  assert.equal(actor.actionContext.effectiveUserId, undefined)
  assert.equal(actor.actionContext.ticketWorkId, f.work.id)
  await f.prisma.run.update({ where: { id: resumed.id }, data: { status: 'running' } })
  f.ctx.run.id = resumed.id
  assert.deepEqual(await f.tool({ action: 'result', itemId: design.item.id }), { status: 'completed', result: html })
  await f.release(design.item.id)
  await f.check()
  assert.equal(f.messages.size, 1)
  await f.check()
  assert.equal(f.messages.size, 1)
  const completedRun = f.remote.latest
  f.finish()
  await Promise.all([f.check(), f.check()])
  await f.check()
  assert.equal((await f.query()).filter(row => row.kind === 'turn' && row.runId === completedRun).length, 1)
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].map(row => String(row.message).split('\n\n')[1]),
    [html, 'Can the writer reuse the existing view?', 'Acceptance criteria'])
  assert.equal(f.calls.filter(call => call.name === 't3_thread_launch').length, 1)
  assert.equal(await f.prisma.devTicketWriter.count({ where: { taskId: f.task.id } }), 1)

  f.finish('failed')
  const waking = (await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).wakeCount
  await Promise.all([f.check(), f.check()])
  await f.check()
  const terminal = (await f.query()).filter(row => row.kind === 'turn' && row.runId === f.remote.latest)
  assert.equal(terminal.length, 1)
  assert.equal(terminal[0]?.status, 'failed')
  assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).wakeCount, waking + 1)
  assert.equal(await f.prisma.agentTriggerDelivery.count({ where: { payload: { path: ['workId'], equals: f.work.id } } }), waking + 1)

  const requestKey = randomUUID()
  await f.send('Repair the failed check.', requestKey)
  f.remote.lost = true
  await assert.rejects(f.check(), /unreachable/)
  await assert.rejects(f.send('Different text', requestKey), /being reconciled/)
  await assert.rejects(f.send('Different key'), /being reconciled/)
  const generation = (await readWriter(f.prisma, f.sessionId))?.generation
  await Promise.all([f.check(), f.check()])
  assert.equal(f.messages.size, 4)
  assert.equal((await readWriter(f.prisma, f.sessionId))?.pendingTurn, null)
  assert.equal((await readWriter(f.prisma, f.sessionId))?.generation, generation)
  const replay = f.calls.filter(call => call.name === 't3_thread_send').slice(-2)
  assert.equal(replay[0]?.args.clientRequestId, replay[1]?.args.clientRequestId)

  const engineering = 'Which scope contains this password-free secret fixture?'
  f.remote.question = engineering
  await f.check()
  const question = (await f.query()).find(row => row.requestId === engineering)
  assert.ok(question)
  await f.tool({ action: 'decide', itemId: question.id, verdict: 'unknown' })
  assert.equal((await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: question.id } })).status, 'open')
  const answer = () => f.tool({ action: 'decide', itemId: question.id, verdict: 'engineering', answers: { q: 'Use the fixture.' } })
  const race = await Promise.allSettled([answer(), answer()])
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1)
  await Promise.all([f.check(), f.check()])
  await f.check()
  assert.deepEqual([...f.sentAnswers], [engineering])
  assert.equal((await f.query()).filter(row => row.requestId === engineering).length, 1)

  for (const [text, verdict] of [
    ['Přidáme placený plán a změníme rozsah?', 'scope'],
    ['pls add payed servise, neu subscripton', 'spend'],
  ] as const) {
    f.remote.question = text
    await f.check()
    const item = (await f.query()).find(row => row.requestId === text)
    assert.ok(item)
    await f.tool({ action: 'decide', itemId: item.id, verdict })
    await Promise.all([f.check(), f.check()])
    assert.equal(await f.prisma.approvalRequest.count({ where: { id: item.id,
      requiredApproverUserId: seed.editorId } }), 1)
    f.remote.question = null
    await f.check()
  }
  f.remote.protectedItem = randomUUID()
  await Promise.all([f.check(), f.check()])
  const secret = (await f.query()).find(item => item.verdict === 'secret')
  assert.ok(secret)
  assert.equal(await f.prisma.approvalRequest.count({ where: { id: secret.id,
    requiredApproverUserId: seed.editorId } }), 1)
  const notices = await f.prisma.userAlert.findMany({ where: { approvalRequestId: secret.id } })
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.userId, seed.editorId)
  assert.ok(notices[0]?.messageId && notices[0].channelId !== seed.channelId)
  const outsider = { ...seed.actorContext, actor: {
    ...seed.actorContext.actor, actorId: seed.outsiderId as typeof seed.actorContext.actor.actorId,
  } }
  const refused = await resolveApprovalRequest(f.prisma, secret.id, outsider, 'approved')
  assert.ok(!refused || 'error' in refused)
  const resolved = await resolveApprovalRequest(f.prisma, secret.id, seed.actorContext, 'approved')
  assert.ok(resolved && !('error' in resolved))
  assert.equal(f.messages.size, 4)
  assert.equal(f.sentAnswers.size, 1)
  f.remote.protectedItem = null
  f.finish()

  const selection = fixtureStart(seed, f.task.id, f.environmentId).modelSelection
  const switched = await f.tool({ action: 'model', requestKey: randomUUID(), selection, reason: 'Use the admitted model' })
  assert.ok('status' in switched && switched.status === 'deferred_to_next_launch')
  await f.send('Cancelled follow-up')
  await f.interrupt(true)
  const stopped = await readWriter(f.prisma, f.sessionId)
  assert.ok(stopped?.withdrawnAt && !stopped.releasedAt)
  await assert.rejects(f.check(), /Stale/)
  await reconcileWithdrawnWriter(f.prisma, f.sessionId, parent.mcpSecrets!.resolver, f.connect, f.routes)
  assert.ok((await readWriter(f.prisma, f.sessionId))?.releasedAt)
  assert.equal(f.messages.size, 4)
  assert.equal(f.calls.filter(call => call.name === 't3_thread_launch').length, 1)
}

export async function checkTicketSpecialistRefusals(parent: Parent, seed: TicketWorkSeed) {
  const f = await coordinationFixture(parent, seed, 'backend')
  await assert.rejects(f.assign('design'), /no design assignment/)
  assert.ok(!(await f.query()).some(item => item.verdict === 'design'))
  const architect = await f.assign('architect')
  const tester = await f.assign('tester')
  await tester.finish('Exact acceptance cases')
  await architect.finish('Approved architect contribution')
  await f.release(tester.item.id)
  await f.release(architect.item.id)
  await f.check()
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].map(row => String(row.message).split('\n\n')[1]),
    ['Approved architect contribution', 'Exact acceptance cases'])
  const selection = fixtureStart(seed, f.task.id, f.environmentId).modelSelection
  await assert.rejects(f.tool({ action: 'model', requestKey: randomUUID(), selection,
    reason: 'Do not switch during work' }), /Wait for the current T3 turn/)
  await f.send('First queued instruction')
  await f.send('Second queued instruction')
  await f.check()
  assert.equal(f.messages.size, 2)
  f.finish()
  await f.check()
  await f.check()
  assert.equal(f.messages.size, 3)
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].slice(2).map(row => row.message),
    ['First queued instruction', 'Second queued instruction'])
  const researcher = await f.assign('researcher')
  await researcher.finish('restricted findings')
  await f.prisma.agentDelegation.update({ where: { id: researcher.item.delegationId! }, data: {
    resultDisclosureBasis: [{ scopeType: 'channel', scopeId: randomUUID() }],
  } })
  await assert.rejects(f.tool({ action: 'result', itemId: researcher.item.id }), /no longer read the sources/)
  f.remote.question = randomUUID()
  await f.check()
  const staleQuestion = (await f.query()).find(item => item.requestId === f.remote.question)
  assert.ok(staleQuestion)
  await f.prisma.task.update({ where: { id: f.task.id }, data: { startGeneration: { increment: 1 } } })
  const messageCount = f.calls.length
  await assert.rejects(f.tool({ action: 'decide', itemId: staleQuestion.id,
    verdict: 'engineering', answers: { q: 'Stale answer' } }), /Stale/)
  await assert.rejects(f.check(), /Stale/)
  assert.equal(f.calls.length, messageCount)

  const other = await coordinationFixture(parent, seed, 'backend')
  const old = await other.assign('architect')
  await old.finish('Do not deliver this after revocation.')
  await other.release(old.item.id)
  const unavailable = async () => ({ status: 'unavailable' } as const)
  const authUnavailable: HumanAuthorityAdmission = Object.assign(unavailable, {
    prepare: async () => ({ decision: await unavailable() }), consume: unavailable,
  })
  const beforeUnavailable = other.calls.length
  await assert.rejects(other.check(authUnavailable), /SPECIALIST_AUTHORITY_UNAVAILABLE/)
  assert.equal(other.calls.length, beforeUnavailable)
  assert.equal((await other.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: old.item.id } })).status, 'ready')
  await other.prisma.agentSpecialist.update({ where: { id: old.edge.id }, data: { enabled: false } })
  const beforeRevocationCheck = other.calls.length
  await assert.rejects(other.check(), /REVOKED/)
  assert.equal(other.calls.length, beforeRevocationCheck)
  await assert.rejects(other.tool({ action: 'result', itemId: old.item.id }), /REVOKED/)
  assert.equal(other.messages.size, 0)

  const otherProject = await other.prisma.project.create({ data: { name: 'Other team', organizationId: seed.organizationId } })
  const otherTeam = await other.prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  const actorContext = { ...other.ctx.actorContext, tenant: { ...other.ctx.actorContext.tenant,
    teamId: otherTeam.id as typeof other.ctx.actorContext.tenant.teamId } }
  const calls = other.calls.length
  await assert.rejects(runDevThread('dev_thread_coordinate', { action: 'status', sessionId: other.sessionId },
    { ...other.ctx, actorContext }, other.connect, other.routes), /No access/)
  assert.equal(other.calls.length, calls)
  const session = (await other.query()).find(item => item.kind === 'session')!
  const dedupe = { writerId: other.sessionId, workId: session.workId, organizationId: session.organizationId,
    projectId: session.projectId, generation: session.generation, coordinatorRunId: session.coordinatorRunId,
    key: 'same-observation', kind: 'turn', status: 'completed' }
  const scopedRows = await other.prisma.devTicketCoordination.createMany({ skipDuplicates: true,
    data: [{ ...dedupe, teamId: seed.teamId }, { ...dedupe, teamId: otherTeam.id }] })
  assert.equal(scopedRows.count, 2)
  await other.interrupt()
  await other.check()
  assert.equal(other.messages.size, 0)

  await other.prisma.task.update({ where: { id: other.task.id }, data: { startGeneration: { increment: 1 } } })
  await assert.rejects(other.check(), /Stale/)
  assert.equal(other.messages.size, 0)
}
