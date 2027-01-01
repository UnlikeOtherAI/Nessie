import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { DecisionModelClient, HumanAuthorityAdmission } from '@nessie/runtime'
import { createTicketPullInspector } from '../../src/control/dev-thread-wake.js'
import { checkDevThreadRequest } from '../../src/control/dev-thread-requests.js'
import { captureScheduledLaunchOrigin } from '@nessie/team-admin'
import { createTicketWorkSeam } from '../../src/control/ticket-work.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { queueTicketWorkRun } from '../../src/control/ticket-work-run.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { assertCompletionBrief, fixtureRead, fixtureRoute, fixtureStart } from './dev-ticket-writer.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { newTask, ticketWorkToolContext, type TicketWorkSeed } from './ticket-work-fixture.js'

export type Parent = ReturnType<typeof ticketWorkToolContext>
type Calls = { name: string; args: Record<string, unknown> }[]
const response = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
export const ring = 'dev-fixture'

export async function coordinationFixture(parent: Parent, seed: TicketWorkSeed, kind: 'ui' | 'backend' | 'ordinary' | 'stock-backend',
  ownerIdentity?: UoaSessionIdentity, githubPublisher?: Parameters<typeof createTicketPullInspector>[1]) {
  const { prisma } = parent
  const { organizationId, teamId, projectId, agentId, channelId, triggerId } = seed
  const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
    pairingOwnerUserId: seed.editorId, label: 'Coordination', scopeKind: 'organization',
    status: 'online', lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 8 } } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId,
    catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId,
    accountLabel: 'Coordination ' + randomUUID(), lifecycleState: 'active' } })
  const env = await prisma.devEnvironment.create({ data: { organizationId, teamId,
    instanceId: instance.id, machineId: machine.id, remoteEnvironmentId: 'fixture:remote' } })
  const environmentId = env.id
  await bindFixtureDevHost(prisma, environmentId, machine.id)
  await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
    descriptors: [DEV_T3_GRANT],
    classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
  const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
  await setAgentToolPolicyForRegistryEntry(prisma, { organizationId, agentId,
    actorUserId: seed.editorId, actorTeamId: teamId, toolRegistryEntryId: entry.id, enabled: true })
  const task = await newTask(prisma, seed, { detail: 'Approved ticket requirements' })
  const thread = await prisma.thread.create({ data: { channelId, agentId } })
  const actorContext = ownerIdentity ? { ...seed.actorContext, actionContext: {
    ...seed.actorContext.actionContext, uoaIdentity: ownerIdentity,
  } } : seed.actorContext
  const owner = captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured: Boolean(ownerIdentity) })
  if (owner.kind !== 'captured') throw new Error('Missing ticket owner')
  const work = await prisma.agentTicketWork.create({ data: {
    ownerOrigin: owner.launchOrigin, organizationId, projectId, agentId, taskId: task.id,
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
  if (kind === 'ordinary' || kind === 'stock-backend') route.isolation = 'stock'
  if (githubPublisher) route.repository = { ...route.repository, host: 'github.com', provider: 'github' }
  const routes = async () => [route]
  const calls: Calls = []
  const remote = { latest: null as string | null, terminal: 'completed', active: false, archived: false,
    carry: null as { prior: string; privateInput: boolean } | null,
    historyPage: null as ((id: string, args: Record<string, unknown>) => Record<string, unknown>) | null,
    queued: null as string | null, earlierCancellation: null as string | null, cancelled: false, queueStarted: false,
    heldRun: null as 'queued' | 'running' | null, quietChild: false,
    updatedAt: null as string | null, background: false, blocked: false, hasMore: false,
    position: null as number | null, monitor: false,
    childLists: 0, child: false, hideChild: false, runless: false, lost: false, link: undefined as string | undefined,
    failWake: false, activity: false, failRead: false, failChild: false, noCard: false, openPr: false,
    pullUrl: 'https://github.com/example/demo/pull/10', closedPulls: 0, secondOpen: false,
    reportedOpen: undefined as number | undefined, malformedTotal: false, pullTime: 0,
    pullSummary: null as 'fail' | 'changed' | 'ok' | null, summaryReads: 0,
    childOrigin: undefined as string | undefined, completedChild: false, priorChild: false,
    protectedType: 'secret_request' as 'secret_request' | 'approval_request',
    beforeParentRead: undefined as undefined | (() => Promise<void>),
    beforeChildRead: undefined as undefined | (() => Promise<void>),
    beforeClassification: undefined as undefined | (() => Promise<void>),
    question: null as string | null, questionRunId: null as string | null,
    pendingCount: null as number | null, protectedItem: null as string | null,
    classification: 'engineering' as 'engineering' | 'scope' | 'spend' | 'unknown' | 'error',
    model: 'fixture', refuseLaunch: false, questionToolActivity: false }
  const questionKey = (question: string) => createHash('sha256').update(question).digest('hex')
  const classificationInputs: unknown[] = []
  const classifier: DecisionModelClient = { evaluate: async input => {
    await remote.beforeClassification?.()
    classificationInputs.push(input.state)
    if (remote.classification === 'error') throw new Error('Classifier unavailable')
    const choice = remote.classification
    return { decision: { type: 'choice', choice, probabilities: Object.fromEntries(
      ['engineering', 'scope', 'spend', 'unknown'].map(value => [value, Number(value === choice)]),
    ) } }
  } }
  const messages = new Map<string, Record<string, unknown>>()
  const sentAnswers = new Set<string>()
  let threadId = randomUUID()
  const branch = 'nessie/' + task.id + '/' + work.id
  const connect = async () => ({ credentialDigest: 'first', client: new DevT3Client(async (name, args) => {
    calls.push({ name, args })
    const facts = fixtureRead(name)
    if (githubPublisher && facts?.repositoryIdentity) {
      facts.repositoryIdentity.locator.remoteUrl = 'git@github.com:demo/app.git'
    }
    if (facts && 'providers' in facts && facts.providers) {
      facts.providers[0]!.models.push({ ...facts.providers[0]!.models[0]!, id: 'claude-fable-5' })
    }
    if (facts) return response(facts)
    const at = remote.updatedAt ?? new Date().toISOString()
    if (name === 't3_thread_launch') {
      if (remote.refuseLaunch) return { isError: true, content: [],
        structuredContent: { code: 'invalid_request', message: 'Unknown approved branch' } }
      if (kind === 'ordinary') {
        assert.match(String(args.message), /Merge prerequisite branches into it\./)
        assert.match(String(args.message), /one Neon high unless specified/)
        assert.match(String(args.message), /resolve conflicts/i)
        assert.match(String(args.message), /After three rounds the CTO decides on further focused reviews/)
        assert.match(String(args.message), /API ticket comment cannot wake the CTO/)
        assert.match(String(args.message), /structured T3 question with the revision and options/)
        assert.match(String(args.message), /If unavailable, finish checks and end your turn with the question/)
        assert.match(String(args.message), /Avoid optional PR watches and monitors/)
        assert.match(String(args.message), /Keep required watches/)
        assert.match(String(args.message), /merge your own PR once checks, Evals and review pass/)
        assertCompletionBrief(args.message)
        assert.doesNotMatch(String(args.message), /Escalate remaining blockers after three/)
        remote.latest = randomUUID()
        remote.active = true
      } else assert.equal(args.message, undefined)
      assert.equal((args.workspaceStrategy as { branch: string }).branch, branch)
      threadId = randomUUID()
      return response({ threadId, projectId: 'demo', modelSelection: args.modelSelection,
        runId: remote.latest, status: remote.active ? 'running' : null })
    }
    const child = { threadId: remote.runless ? 'reviewer' : 'thread:delegated-task:command%3Afixture',
      projectId: 'demo', title: 'protected prompt text',
      parentThreadId: threadId, relationshipToParent: 'subagent' }
    if (name === 't3_thread_list') {
      assert.equal(args.projectId, 'demo')
      assert.equal(args.includeSubagents, true)
      remote.childLists++
      if (remote.priorChild && !args.statuses && args.cursor === 0) {
        return response({ projectId: 'demo', nextCursor: 1,
          threads: [{ ...child, threadId: 'unrelated', relationshipToParent: 'fork' }] })
      }
      if ((remote.completedChild || remote.priorChild) && !args.statuses) {
        return response({ projectId: 'demo', nextCursor: null,
          threads: [child, { ...child, threadId: 'unrelated' }] })
      }
      return response({ projectId: 'demo', nextCursor: null,
        threads: remote.child && !remote.hideChild ? [child, { ...child, threadId: 'fork', relationshipToParent: 'fork' }] : [] })
    }
    if (name === 't3_thread_read' && args.threadId === child.threadId) {
      if (remote.failChild) throw new Error('Reviewer read interrupted')
      await remote.beforeChildRead?.()
    }
    if (name === 't3_thread_read' && args.threadId === child.threadId) return response({
      thread: { ...child, status: 'running', archived: false, settled: false,
        pendingRequestCount: remote.quietChild ? 0 : 2,
        activeRunId: remote.runless ? null : 'review', providerInstanceId: 'codex', model: 'fixture', updatedAt: at },
      items: remote.quietChild ? [] : ['approval_request', 'secret_request'].map((type, position) => ({
        itemId: type, sourceThreadId: child.threadId, runId: remote.runless ? null : 'review', type, position,
        visibility: 'local',
        status: 'waiting', title: null, text: 'protected prompt text', textTruncated: false, updatedAt: at,
      })), hasMore: false, nextPosition: null,
    })
    assert.equal(args.threadId, threadId)
    if (name === 't3_thread_wait' && remote.carry) return response({
      threadId, runId: args.runId ?? remote.queued, status: 'running', timedOut: true,
    })
    const older = args.beforePosition === 7
    const continuation = remote.carry && !args.itemId
      ? (older ? [[remote.carry.prior, 'checkpoint'], ['between', remote.carry.privateInput
        ? 'user_message' : 'notification'], ['between', 'command_execution']]
        : [[remote.latest, 'notification'], [remote.queued, 'user_message']]) : []
    if (name === 't3_thread_read') await remote.beforeParentRead?.()
    if (name === 't3_thread_read' && remote.failRead) throw new Error('Read interrupted')
    const summary = name === 't3_thread_read' && remote.pullSummary && args.limit === 1
      && args.afterPosition === undefined && args.beforePosition === undefined
    if (summary) {
      remote.summaryReads++
      if (remote.pullSummary === 'fail') throw new Error('PR header unavailable')
    }
    const header = !remote.pullSummary || args.afterPosition === undefined
    const open = remote.openPr ? [{ url: remote.pullUrl, state: 'open' }] : []
    if (remote.secondOpen) open.push({ url: 'https://forge.example/demo/app/pulls/11', state: 'open' })
    const total = remote.closedPulls + open.length
    const details = header && (open.length > 0 || remote.reportedOpen !== undefined)
    if (name === 't3_thread_read') return response({
      thread: { threadId, projectId: 'demo', title: 'Coordinated writer', archived: remote.archived, settled: false,
        blockedOnThreadWait: remote.blocked, link: remote.link,
        pullRequestCount: remote.malformedTotal ? 'bad' : total || undefined,
        openPullRequestCount: details ? remote.reportedOpen ?? open.length : undefined,
        pullRequests: details ? open : undefined,
        // A background command interrupts the quiet interval without proving a reviewer exists.
        pendingBackgroundTasks: [
          ...(remote.monitor ? [{ kind: 'monitor', taskId: 'background-monitor' }] : []),
          ...(remote.background ? [{ kind: 'command', taskId: 'background-command' }] : []),
          ...(!remote.active && remote.child ? [{ kind: 'subagent', taskId: 'still-working',
            childThreadId: child.threadId, runId: remote.childOrigin ?? remote.latest }] : []),
        ],
        branch, worktreePath: '/fixture/worktree', status: remote.active ? 'running'
          : remote.cancelled ? remote.child ? 'waiting' : 'cancelled' : remote.terminal,
        latestRunId: summary && remote.pullSummary === 'changed' ? 'replacement' : remote.queued ?? remote.latest,
        activeRunId: remote.active ? remote.latest : null,
        pendingRequestCount: remote.pendingCount ?? (Number(!!remote.question) + Number(!!remote.protectedItem)),
        runtimeMode: 'approval-required',
        providerInstanceId: 'codex', model: remote.model, updatedAt: at },
      recentRuns: remote.latest ? [...(remote.queued ? [{ runId: remote.queued,
        status: remote.cancelled ? 'cancelled' : 'queued', startedAt: remote.queueStarted ? at : null,
        providerInstanceId: 'codex', model: 'fixture' }] : []),
        ...(remote.earlierCancellation ? [{ runId: remote.earlierCancellation, status: 'cancelled', startedAt: null,
          providerInstanceId: 'codex', model: 'fixture' }] : []),
        { runId: remote.latest, status: remote.active ? 'running' : remote.terminal,
        startedAt: at, providerInstanceId: 'codex', model: 'fixture' },
        ...(remote.carry ? ['between', remote.carry.prior].map(runId => ({
          runId, status: 'completed', startedAt: at, providerInstanceId: 'codex', model: 'fixture',
        })) : []),
        ...(remote.heldRun ? [{ runId: 'held', status: remote.heldRun,
          startedAt: remote.heldRun === 'queued' ? null : at, providerInstanceId: 'codex', model: 'fixture',
        }] : [])] : [],
      items: [...continuation.map(([runId, type], i) => ({
        sourceThreadId: threadId, visibility: 'local', itemId: 'carry-' + runId + i, runId, type,
        position: (older ? 4 : 7) + i, status: 'completed', title: null, updatedAt: at,
        text: type === 'user_message' ? 'withheld input' : 'continuation', textTruncated: false,
      })), ...((remote.completedChild && !args.itemId)
        || (remote.priorChild && args.itemId === 'turn-item:delegated-task:command%3Afixture') ? [{
        sourceThreadId: threadId, visibility: 'local', itemId: 'turn-item:delegated-task:command%3Afixture',
        subagentId: 'node:delegated-task:command%3Afixture', runId: remote.childOrigin ?? remote.latest,
        type: 'subagent', status: 'completed', title: null, text: null, textTruncated: false, position: 0, updatedAt: at,
      }] : []), ...(remote.activity ? [{
        sourceThreadId: threadId, itemId: 'checked', runId: remote.latest, visibility: 'local',
        type: 'dynamic_tool', status: 'completed', text: null, title: null, textTruncated: false,
        position: remote.position, updatedAt: at,
      }] : []), ...(remote.child && remote.active && !remote.runless
        && args.itemId === 'turn-item:delegated-task:command%3Afixture' ? [{
        sourceThreadId: threadId, visibility: 'local', itemId: 'turn-item:delegated-task:command%3Afixture',
        subagentId: 'node:delegated-task:command%3Afixture', runId: remote.childOrigin ?? remote.latest,
        type: 'subagent', status: 'running', title: null, text: null, textTruncated: false, position: 0, updatedAt: at,
      }] : []), ...(remote.question ? [{ sourceThreadId: threadId,
        itemId: questionKey(remote.question), runId: remote.questionRunId ?? remote.latest,
        position: 1, visibility: 'local', status: 'pending', type: 'user_input_request', title: remote.question,
        text: remote.question, textTruncated: false, updatedAt: at }] : []),
      ...(remote.question && remote.questionToolActivity ? [{
        sourceThreadId: threadId, itemId: 'question-tool', runId: remote.latest, position: 2,
        visibility: 'local', status: 'running', type: 'dynamic_tool', title: null,
        text: JSON.stringify({ toolName: 'AskUserQuestion',
          input: { questions: [{ question: remote.question }] } }, null, 2).slice(0, -2),
        textTruncated: true, updatedAt: at,
      }, { sourceThreadId: threadId, itemId: 'ordinary-tool', runId: remote.latest, position: 3,
        visibility: 'local', status: 'running', type: 'dynamic_tool', title: null,
        text: JSON.stringify({ toolName: 'Read', input: { path: 'reference.md' } }, null, 2),
        textTruncated: false, updatedAt: at }] : []),
      ...(remote.protectedItem ? [{ sourceThreadId: threadId, itemId: remote.protectedItem, runId: remote.latest,
        position: 1, visibility: 'local', status: 'pending', type: remote.protectedType, title: null,
        text: 'protected prompt text', textTruncated: false, updatedAt: at }] : [])],
      earlierPosition: continuation.length && !older ? 7 : undefined,
      hasMore: older || remote.hasMore, nextPosition: summary ? 99 : continuation.length ? older ? 6 : 8 : remote.position,
      ...(!args.itemId && remote.historyPage ? remote.historyPage(threadId, args) : {}),
    })
    if (name === 't3_thread_wait') {
      const target = typeof args.runId === 'string' ? args.runId : remote.queued ?? remote.latest
      return response({ threadId, runId: target, status: remote.active ? 'running' : remote.terminal, timedOut: false })
    }
    if (name === 't3_thread_send') {
      assert.equal(args.mode, kind === 'ordinary' ? undefined : 'queue')
      const key = String(args.clientRequestId)
      const seen = messages.get(key)
      if (seen) {
        assert.equal(seen.message, args.message)
        return response(seen.receipt as Record<string, unknown>)
      }
      remote.latest = randomUUID()
      remote.queued = null
      remote.earlierCancellation = null
      remote.cancelled = false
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
      if (args.action === 'list') return response({ requestIds: remote.question ? [questionKey(remote.question)] : [] })
      assert.ok(remote.question)
      assert.equal(args.requestId, questionKey(remote.question))
      if (args.action === 'read') return response({ requestId: args.requestId,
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
  const launch = (override?: Record<string, unknown>) =>
    runDevThread('dev_thread_start', { ...fixtureStart(seed, task.id, environmentId),
      ...(kind === 'ordinary' ? {} : { coordination: kind === 'stock-backend' ? 'backend' : kind }),
      ...override }, ctx, connect, routes)
  const started = await launch(kind === 'stock-backend' ? { message: 'Check the approved change. '.repeat(550) } : {})
  assert.ok('sessionId' in started)
  const sessionId = started.sessionId as string
  const session = await prisma.devTicketCoordination.findFirst({ where: { writerId: sessionId, kind: 'session' } })
  assert.equal(session?.coordinatorRunId, kind === 'ordinary' ? undefined : run.id)
  const wakes = () => prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } }).then(row => row.wakeCount)
  const wakeNotices: string[] = []
  const update = () => ({ wakeTicketWork: async (tx, input) => {
    wakeNotices.push(JSON.stringify(input.event))
    assert.ok(!JSON.stringify(input.event).includes('protected prompt text'))
    await tx.agentTicketWork.update({ where: { id: work.id }, data: { wakeCount: { increment: 1 } } })
    if (remote.failWake) throw new Error('Channel unavailable after wake write')
    return { outcome: 'woken', workId: work.id }
  }, startTicketWork: async () => assert.fail('The request path must not launch a writer') }) satisfies TicketWorkSeam
  const inspectPull = createTicketPullInspector(() => remote.pullTime, githubPublisher)
  const check = (humanAuthority?: HumanAuthorityAdmission, real = false) => checkDevThreadRequest(prisma,
    { id: sessionId, workId: work.id, instanceId: env.instanceId!, triggerId },
    parent.mcpSecrets!.resolver, real ? createTicketWorkSeam(prisma, humanAuthority) : update(), connect, routes,
    { ring, humanAuthority, classifier, realtimeTransport: remote.noCard ? undefined : ctx.realtimeTransport }, inspectPull)
  const tool = (args: Record<string, unknown>) => runDevThread('dev_thread_coordinate', { ...args, sessionId }, ctx, connect, routes)
  const assign = async (role: string, model = role === 'design' ? 'claude-fable-5' : 'fixture-model',
    sourceDelegationIds?: string[]) => {
    const specialist = await prisma.agent.create({ data: { name: role + ' ' + randomUUID().slice(0, 8),
      organizationId, teamId, projectId, ownerUserId: seed.editorId, visibility: 'team', model,
      provider: role === 'design' ? 'claude' : null } })
    const edge = await prisma.agentSpecialist.create({ data: { organizationId, coordinatorAgentId: agentId,
      specialistAgentId: specialist.id, targetOwnerUserId: seed.editorId, createdByUserId: seed.editorId,
      enlistmentActorContext: seed.actorContext, purpose: role } })
    const result = await tool({ action: 'assign', role, agentId: specialist.id,
      evidence: 'Approved criteria and evidence', sourceDelegationIds })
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
  const send = (message: string, requestKey = randomUUID(), sourceDelegationIds?: string[]) => runDevThread('dev_thread_send', {
    sessionId, requestKey, message, sourceDelegationIds,
  }, ctx, connect, routes)
  return { prisma, work, task, sessionId, tool, assign, release, check, finish, query, interrupt, send,
    calls, remote, messages, sentAnswers, connect, routes, ctx, environmentId,
    launch, questionKey, classificationInputs, wakes, wakeNotices }
}
