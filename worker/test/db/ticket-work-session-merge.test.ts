import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { isJsonRecord, resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import type { SourceFetchInput } from '@nessie/board-sources'
import { executorCodingSessionOwnerKey } from '@nessie/executor-manage'
import { RunExecuteJobPayloadSchema, ticketWorkCodingSessionContext } from '@nessie/schemas'

import {
  seedLocalBoardSourceAuthority,
} from '../../../packages/team-admin/test/board-source-local-authority-fixture.js'
import { persistBoardSourceConnection } from '../../../api/src/routes/board-sources/connection-persist.js'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { createExecutorCodingSessions } from '../../src/run/executor-coding-sessions.js'
import {
  ticketWorkCodingDescriptors, ticketWorkCodingObserver, ticketWorkCodingSessions, type TicketWorkCodingScope,
} from '../../src/run/ticket-work-coding-sessions.js'
import { runTicketMoveTool, runTicketTransitionTool } from '../../src/run/pa-tools/tickets.js'
import { admitRunAgentCore } from '../../src/run/execute/agent-core-admission.js'
import { admitTicketDeliveryPolicy, publishedReviewerPolicy, deliveryReceipt } from '../../src/run/ticket-work-delivery.js'
import { preparePrivateTicketHome } from './private-ticket-home-fixture.js'
import { checkTicketDelivery } from '../../src/run/ticket-work-merged-pr.js'
import { assignProjectTask, createTaskComment, loadBoardSourceConnectionContext, isBoardSourceCredentialError } from '@nessie/team-admin'
import { syncTicketMerges } from '../../src/control/ticket-work-merge-sync.js'
import { fireTicketWorkReminder } from '../../src/control/agent-reminder-fire.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, drainTicketWorkNews, move, newTask, seedTicketWork, ticketWorkToolContext,
} from './ticket-work-fixture.js'

const encryption = 'ticket-work-merge-test-encryption'
const url = 'https://github.com/acme/engineering/pull/42'

const cases = {
  early: 'An external merge during a requester hold wakes the CTO once and remains in Review',
  unwitnessed: 'A same-second merge without an open read after consent stays in Review',
  replacedCheck: 'A merge first observed with a replacement check run stays in Review after a fresh verdict',
  normal: 'A fresh authorized review survives replay and completes only once',
  unnotified: 'Done reports zero requester messages after the original requester loses board access',
  private: 'Private CTO delivery checks owner access at commit and messages only the requester in their home',
}
for (const [scenario, title] of Object.entries(cases)) runDatabaseTest(title, async t => {
  const earlyMerge = scenario === 'early'
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma, { machineAccess: true })
  const executorId = s.executorId!
  t.after(async () => {
    try {
      await prisma.executorBinding.deleteMany({ where: { executorId } })
      await s.cleanup()
    } finally {
      await prisma.$disconnect()
    }
  })
  const privateHome = scenario === 'private' ? await preparePrivateTicketHome(prisma, s) : undefined
  const requesterLosesAccess = scenario === 'unnotified'
  const requesterId = requesterLosesAccess ? s.outsiderId : s.editorId
  if (requesterLosesAccess) {
    await prisma.teamMember.create({ data: { teamId: s.teamId, userId: requesterId } })
    await prisma.projectMember.create({ data: { projectId: s.projectId, userId: requesterId } })
  }
  const task = await newTask(prisma, s, { detail: 'Use Claude instead of the published reviewer.' })
  await move(prisma, { ...s, editorId: requesterId }, task.id, s.columns.inProgress)
  if (privateHome) {
    const assignment = await assignProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId,
      actorContext: s.actorContext, assigneeAgentId: s.agentId, origin: { kind: 'session' } })
    assert.ok(!('error' in assignment))
  }
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
  assert.equal(work.startedByUserId, requesterId)
  const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
  await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })
  const revision = await prisma.executorCapabilityRevision.create({ data: {
    executorId, descriptor: {}, localPolicyDigest: 'sha256:test',
    reviewStatus: 'active', revision: 1, signature: 'test',
  } })
  await prisma.executorBinding.create({ data: {
    runId: run.id, operationKey: 'mcp.call', authorizationRevision: 1, fence: 1n,
    executorId, capabilityRevisionId: revision.id, candidateHandleDigest: 'test', ticketWorkId: work.id,
  } })
  const kickoff = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: run.id } } })
  const payload = RunExecuteJobPayloadSchema.parse(kickoff.payload)
  const actor = payload.actorContext
  assert.equal(actor.actionContext.ticketWorkId, work.id)
  assert.equal(actor.tenant.projectId, privateHome?.home.id ?? s.projectId)
  const contextId = ticketWorkCodingSessionContext(work.policyId ?? work.id, task.id)
  const model = 'gpt-6.2-sol'
  const facts = { ...CODING_FACTS, agents: ['claude', 'codex'], models: { claude: ['opus'], codex: [model] } } as const
  const published = 'Delivery reviewer: codex gpt-6.2-sol'
  let core: readonly { role: string; markdown: string; versionId: string }[] = [
    { role: 'identity', markdown: published, versionId: randomUUID() },
  ]
  if (scenario === 'normal') {
    const storage = await mkdtemp(join(tmpdir(), 'ticket-delivery-core-'))
    const prior = process.env.NESSIE_STORAGE_LOCAL_PATH
    process.env.NESSIE_STORAGE_LOCAL_PATH = storage
    t.after(async () => {
      if (prior === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
      else process.env.NESSIE_STORAGE_LOCAL_PATH = prior
      await rm(storage, { recursive: true, force: true })
    })
    const agent = await prisma.agent.update({ where: { id: s.agentId }, data: { systemPrompt: published } })
    const admitted = await admitRunAgentCore({
      prisma, organizationId: s.organizationId, run: { ...run, agent }, payload,
    })
    core = admitted.coreDocuments ?? []
  }
  const reviewer = publishedReviewerPolicy(core)
  assert.ok(reviewer)
  if (scenario !== 'normal') await admitTicketDeliveryPolicy(prisma, {
    workId: work.id, organizationId: s.organizationId, runId: run.id, agentId: s.agentId, reviewer })
  const scope: TicketWorkCodingScope = {
    agentId: s.agentId, allowedRootNames: ['nessie'], codingAgents: facts.agents, codingChoices: { models: facts.models }, reviewer,
    contextId, executorId, organizationId: s.organizationId, actorUserId: s.editorId,
    ownerKey: executorCodingSessionOwnerKey(executorId, { agentId: s.agentId, actorUserId: s.editorId, contextId }),
    runId: run.id, taskId: task.id, title: 'Fix login redirect', workId: work.id,
  }
  const externalBoard = await prisma.board.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, name: 'GitHub Issues', position: 1,
  } })
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: s.organizationId, provider: 'github', ownerUserId: s.editorId, externalAccountId: '42',
  } })
  const { humanAuthority, authorityEpochId } = await seedLocalBoardSourceAuthority(prisma, {
    connectionId: connection.id, projectId: s.projectId, userId: s.editorId, encryption,
  })
  const source = await prisma.boardSource.create({ data: {
    boardId: externalBoard.id, connectionId: connection.id, organizationId: s.organizationId, projectId: s.projectId,
    provider: 'github', name: 'acme/engineering', containerKey: 'repo:acme/engineering', createdByUserId: s.editorId,
    container: { kind: 'repository', owner: 'acme', repo: 'engineering' }, writeMode: 'read_only',
  } })
  const head = 'b'.repeat(40)
  const mergedAt = new Date().toISOString()
  const exact = { html_url: url, number: 42, merged: true, state: 'closed', created_at: work.startedAt.toISOString(),
    merged_at: mergedAt, merge_commit_sha: 'a'.repeat(40), base: { ref: 'main', repo: { full_name: 'Acme/Engineering', id: 123 } },
    head: { sha: head }, merged_by: { id: 543 },
    body: `Fixes [the ticket](https://nessie.works/api/v1/tasks/${task.id})` }
  const open = { ...exact, state: 'open', merged: false, merged_at: null, merge_commit_sha: null, merged_by: null }
  let githubAnswer: unknown = open
  let checkHead = head
  let checkRunId = 'CR_1_80962374461'
  let checkState = 'COMPLETED'
  let conclusion = 'SUCCESS'
  let appId = 15368
  let required = true
  let ruleset = false
  let hiddenRequired = false
  let behindBy = 0
  let runPresent = true
  let forcePushId = 'initial'
  let afterChecks: (() => Promise<void>) | undefined
  let duringRead: (() => Promise<unknown>) | undefined
  let reads = 0
  const readGitHub = async <T>(request: SourceFetchInput): Promise<T> => {
    if (request.url === 'https://api.github.com/repos/acme/engineering') return exact.base.repo as T
    if (request.url.endsWith('/rules/branches/main?per_page=100')) return (ruleset ? [{
      type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true,
        required_status_checks: [{ context: 'Test', integration_id: 15368 }] },
    }] : []) as T
    if (request.url === 'https://api.github.com/graphql') {
      const current = githubAnswer as typeof exact
      assert.equal(request.method, 'POST')
      const answer = { data: { repository: { databaseId: 123, pullRequest: { headRefOid: current.head.sha,
        baseRefName: current.base.ref, state: current.merged ? 'MERGED' : 'OPEN',
        timelineItems: { nodes: [{ id: forcePushId }] } },
        ref: { target: { oid: head }, compare: { behindBy, headTarget: { oid: current.head.sha },
            baseTarget: { oid: head } },
          refUpdateRule: { requiredStatusCheckContexts: hiddenRequired ? ['Private required check'] : [] },
          branchProtectionRule: { requiresStatusChecks: required, requiresStrictStatusChecks: false,
          requiredStatusChecks: [
          { context: 'Test', app: { databaseId: 15368 } },
        ] } },
        object: { oid: current.head.sha, statusCheckRollup: { contexts: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: runPresent ? [{ __typename: 'CheckRun', id: checkRunId, name: 'Test', status: checkState, conclusion,
            checkSuite: { app: { databaseId: appId }, commit: { oid: checkHead },
              repository: { databaseId: 123 } } }] : [],
        } } },
      } } } as T
      const pending = afterChecks
      afterChecks = undefined
      await pending?.()
      return answer
    }
    reads++
    assert.equal(request.url, 'https://api.github.com/repos/acme/engineering/pulls/42')
    await request.assertCurrent?.()
    await duringRead?.()
    return githubAnswer as T
  }
  const sessionId = randomUUID()
  let reviewerId = randomUUID()
  let reviewTurn = 1
  let review = 'Unresolved finding: the exported workbook omits the required sheet.'
  let key = ''
  let promptRead = ''
  let measured: string | undefined = model
  let subtype = 'success'
  const approved = () => 'APPROVED ' + url + ' ' + head + ' ' + key
  const base = createExecutorCodingSessions({
    call: async (_toolName, envelope) => {
      const { tool, arguments: args } = envelope as { tool: string; arguments: Record<string, unknown> }
      if ((tool === 'session_start' && String(args.title).startsWith('Review:')) || tool === 'session_send') {
        const prompt = String(args.prompt ?? args.message)
        promptRead = prompt
        if (tool === 'session_start') assert.deepEqual([args.agent, args.model], ['codex', model])
        assert.match(prompt, /outstanding findings/)
        key = /<full reviewed head SHA> ([a-f0-9-]{36})$/.exec(prompt)?.[1] ?? ''
        assert.ok(key, prompt)
      }
      const body = tool === 'session_close' ? { sessionId: args.sessionId, status: 'closed' }
        : tool === 'session_send' ? { sessionId: args.sessionId, status: 'working' }
        : tool === 'session_start' ? { sessionId: String(args.title).startsWith('Review:') ? reviewerId : sessionId, status: 'starting' }
        : tool === 'session_status' ? { sessionId: args.sessionId, status: 'waiting_for_input', turn: reviewTurn,
          agent: 'codex', model, lastResult: { text: review, providerModel: measured, subtype, isError: false, permissionDenials: [] } } : { pullRequest: { url, state: 'MERGED' } }
      return { kind: 'result', result: { inputSummary: '', success: true,
        output: JSON.stringify({ content: [{ text: JSON.stringify(body), type: 'text' }] }) } }
    },
    descriptors: ticketWorkCodingDescriptors(facts, scope), facts, ticket: true,
    endRecord: async () => undefined, personWrote: async () => false, stopRequested: async () => false,
    observe: ticketWorkCodingObserver(prisma, scope, (id, decision, body) =>
      checkTicketDelivery(prisma, scope, id, decision, body, { actor, encryption, humanAuthority, readGitHub })),
  })
  const tools = ticketWorkCodingSessions(prisma, base, scope)
  const call = (tool: Parameters<typeof tools.execute>[0], args: Record<string, unknown> = {}) =>
    tools.execute(tool, args, randomUUID())
  const status = async () => (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status
  const completionMessages = () => prisma.message.findMany({
    where: { AND: [{ metadata: { path: ['ticketWorkNews', 'workId'], equals: work.id } },
      { metadata: { path: ['ticketWorkNews', 'event'], equals: 'merged' } }] },
    include: { basisScopes: true, thread: { include: { channel: { include: { members: true } } } } },
  })
  const receipt = async () => deliveryReceipt.parse((await prisma.agentTicketWork.findUniqueOrThrow({
    where: { id: work.id }, select: { deliveryReceipt: true },
  })).deliveryReceipt ?? {})
  const reconnect = () => persistBoardSourceConnection(prisma, {
    organizationId: s.organizationId, ownerUserId: s.editorId,
    teamId: s.teamId, actorContext: s.actorContext, humanAuthority, targetConnectionId: connection.id,
    provider: 'github', authMethod: 'oauth', encryptionSecret: encryption,
    result: { externalAccountId: connection.externalAccountId, externalTenantId: connection.externalTenantId,
      credential: { accessToken: 'synthetic-reconnect-token', scopes: ['repo'] }, grantedScopes: ['repo'] } })
  const sync = async () => {
    const authority = await loadBoardSourceConnectionContext(prisma, connection.id, encryption,
      { humanAuthority, projectId: s.projectId })
    assert.ok(!isBoardSourceCredentialError(authority))
    await syncTicketMerges({ prisma, humanAuthority, publicApiUrl: null }, source, authority, readGitHub)
  }
  assert.equal((await call('coding_session_start', { root: 'nessie', model: 'opus', task: 'Fix the ticket' })).success, true)
  githubAnswer = null
  await call('coding_session_review')
  assert.equal((await receipt()).repository, undefined)
  githubAnswer = open
  await sync()
  assert.equal((await receipt()).repository?.repositoryId, 123)
  assert.equal(reads, 2)
  assert.equal(await status(), 'in_progress', 'machine MERGED disagrees with the host')
  githubAnswer = { ...exact, base: { repo: { full_name: 'Acme/Other', id: 987 } } }
  await call('coding_session_review')
  githubAnswer = { ...exact, body: `Fixes [another ticket](https://nessie.works/api/v1/tasks/${randomUUID()})` }
  await call('coding_session_review')
  githubAnswer = { ...exact, created_at: new Date(0).toISOString() }
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'other repositories, other tickets and older PRs are refused')
  githubAnswer = open
  await prisma.boardColumn.update({ where: { id: s.columns.done },
    data: { stateBindings: [{ sourceId: source.id, externalStateId: 'closed:completed' }] } })
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'a provider-bound column is refused')
  assert.equal(reads, 5)
  await prisma.boardColumn.update({ where: { id: s.columns.done }, data: { stateBindings: [] } })
  await prisma.boardSource.update({ where: { id: source.id }, data: { healthState: 'paused' } })
  await call('coding_session_review')
  assert.equal(reads, 5, 'a disconnected source is refused before the GitHub read')
  await prisma.boardSource.update({ where: { id: source.id }, data: { healthState: 'active' } })

  duringRead = () => prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: false } })
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'the trigger changed before the merge result was applied')
  assert.equal((await completionMessages()).length, 0)
  duringRead = undefined
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: true } })

  await call('coding_session_review')
  const context = ticketWorkToolContext(prisma, s, work)
  context.run.id = run.id
  context.actorContext = actor
  if (privateHome) {
    context.channel.id = privateHome.channel.id
    context.channel.projectId = privateHome.home.id
  }
  const boardMove = (columnId: string) => runTicketMoveTool(context, { ticketId: task.id, columnId })
  await boardMove(s.columns.review)
  assert.equal(await status(), 'review')
  await assert.rejects(boardMove(s.columns.done))
  await assert.rejects(runTicketTransitionTool(context, { ticketId: task.id, status: 'done' }))
  const startReview = () => call('coding_session_start', { root: 'nessie', role: 'reviewer',
    agent: 'claude', model: 'opus', task: 'Inspect the reviewed head.' })
  assert.equal((await startReview()).success, true)
  if (privateHome) {
    const live = await prisma.run.findUniqueOrThrow({ where: { id: run.id }, include: { thread: true } })
    assert.deepEqual([live.status, live.triggerId, live.thread.channelId],
      ['running', s.triggerId, privateHome.channel.id])
    assert.equal(await prisma.executorBinding.count({ where: {
      runId: live.id, ticketWorkId: work.id, executorId, operationKey: 'mcp.call' } }), 1)
    const authority = await resolvePrivateTicketWorkAuthority(prisma, { organizationId: s.organizationId,
      agentId: s.agentId, runId: run.id, threadId: work.threadId, ticketWorkId: work.id,
      taskId: task.id, mode: 'mutate' })
    assert.equal(authority?.ownerUserId, s.editorId, 'the private owner retains access through review')
  }
  const decide = (delivery: string) => call('coding_session_wait', { role: 'reviewer', delivery })
  const fresh = async () => {
    const sent = await call('coding_session_send', { role: 'reviewer', message: 'Recheck the fix and prior findings.' })
    assert.equal(sent.success, true, sent.output)
    reviewTurn++
    review = approved()
  }
  assert.match((await decide('authorize_merge')).output, /has not approved/)
  review = approved()
  assert.equal((await decide('authorize_merge')).success, false, 'a finding cannot be erased within its turn')
  await fresh()
  const requester = { organizationId: s.organizationId, teamId: s.teamId, userId: requesterId,
    isOrganizationAdmin: false }
  if (earlyMerge) {
    await prisma.executor.update({ where: { id: executorId }, data: { status: 'offline' } })
    const hold = await createTaskComment(prisma, { ...requester, origin: { kind: 'session' } },
      { taskId: task.id, body: 'Hold merge' }, { requesterContext: s.actorContext })
    assert.ok('comment' in hold)
    const saved = (await receipt()).hold
    assert.ok(saved && 'commentId' in saved)
    assert.deepEqual([saved.userId, saved.commentId], [s.editorId, hold.comment.id])
    const [manual, cto, repeatedHold] = await Promise.all([
      move(prisma, s, task.id, s.columns.done), decide('authorize_merge'),
      createTaskComment(prisma, { ...requester, origin: { kind: 'session' } }, { taskId: task.id, body: 'Hold merge' }, { requesterContext: s.actorContext }),
    ])
    assert.ok('comment' in repeatedHold)
    assert.ok('error' in manual)
    assert.match(cto.output, /Hold active/)
    const otherRun = { ...context, run: { ...context.run, id: randomUUID() } }
    await assert.rejects(runTicketMoveTool(otherRun, { ticketId: task.id, columnId: s.columns.done }),
      /Cannot move/)
    await assert.rejects(runTicketTransitionTool(otherRun, { ticketId: task.id, status: 'done' }),
      /Cannot transition/)
    githubAnswer = exact
    await reconnect()
    await sync()
    const reminder = await prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
    await sync()
    const replay = await prisma.agentReminder.findMany({ where: { workId: work.id, status: 'pending' } })
    assert.deepEqual(replay.map(r => [r.id, r.dueAt]), [[reminder.id, reminder.dueAt]])
    assert.match(reminder.note, /confirmed the merge/)
    await fireTicketWorkReminder(prisma, reminder.id, { humanAuthorityAdmission: humanAuthority })
    await sync()
    const wakes = await prisma.agentTriggerDelivery.findMany({ where: {
      triggerId: s.triggerId, dedupeKey: 'reminder:' + reminder.id,
    }, select: { status: true, errorMessage: true } })
    assert.deepEqual(wakes, [{ status: 'delivered', errorMessage: null }])
    assert.equal(await prisma.agentReminder.count({ where: { workId: work.id, status: 'pending' } }), 0)
    assert.match((await decide('done')).output, /remains in Review/)
    assert.equal(await status(), 'review')
    assert.equal((await completionMessages()).length, 0)
    return
  }
  if (scenario === 'unwitnessed') {
    duringRead = async () => {
      const prior = (await receipt()).approval
      if (prior) githubAnswer = { ...exact, merged_at: prior.at.replace(/\.\d+Z$/, 'Z') }
    }
    assert.match((await decide('authorize_merge')).output, /did not confirm the PR was still open/)
    assert.equal((await receipt()).consent?.openAfterConsentAt, undefined)
    assert.match((await decide('done')).output, /remains in Review/)
    assert.equal(await status(), 'review')
    return
  }
  if (scenario === 'normal') {
    for (const wrong of [undefined, 'different-model']) {
      measured = wrong
      assert.match((await decide('authorize_merge')).output, /has not approved/)
      await fresh()
    }
    measured = model
    subtype = 'error'
    assert.match((await decide('authorize_merge')).output, /has not approved/)
    subtype = 'success'
    await fresh()
    const noChecks = async () => assert.match((await decide('authorize_merge')).output, /checks have not passed/)
    runPresent = false
    await noChecks()
    runPresent = true
    checkState = 'QUEUED'
    await noChecks()
    checkState = 'COMPLETED'
    conclusion = 'FAILURE'
    await noChecks()
    conclusion = 'SUCCESS'
    appId = 456
    await noChecks()
    appId = 15368
    checkHead = 'c'.repeat(40)
    await noChecks()
    checkHead = head
    required = false
    await noChecks()
    ruleset = true
    hiddenRequired = true
    assert.match((await decide('authorize_merge')).output, /GitHub connection owner/)
    hiddenRequired = false
    await call('coding_session_review')
    await fresh()
    behindBy = 1
    await noChecks()
    behindBy = 0
    assert.match((await decide('authorize_merge')).output, /authorized merge/)
    ruleset = false
    required = true
    assert.match((await decide('authorize_merge')).output, /authorized merge/)
    const readStarted = Promise.withResolvers<void>()
    const continueRead = Promise.withResolvers<void>()
    afterChecks = async () => {
      readStarted.resolve()
      await continueRead.promise
    }
    const earlier = decide('authorize_merge')
    await Promise.race([readStarted.promise, earlier.then(answer => assert.fail(answer.output))])
    try {
      conclusion = 'FAILURE'
      await noChecks()
      assert.equal((await receipt()).approval, undefined)
    } finally {
      continueRead.resolve()
    }
    assert.equal((await earlier).success, false, 'slow prior success cannot overwrite the newer failure')
    conclusion = 'SUCCESS'
    githubAnswer = { ...open, base: { ...open.base, ref: 'release' } }
    assert.match((await decide('authorize_merge')).output, /targeting main/)
    githubAnswer = { ...open, head: { sha: 'c'.repeat(40) } }
    await call('coding_session_review')
    githubAnswer = open
    await call('coding_session_review')
    assert.match((await decide('authorize_merge')).output, /has not approved/)
    await fresh()
    assert.match((await decide('authorize_merge')).output, /authorized merge/)
    forcePushId = 'new-force-push'
    assert.match((await decide('authorize_merge')).output, /has not approved/)
    await fresh()
    assert.match((await decide('authorize_merge')).output, /authorized merge/)
    await prisma.boardSourceAuthorityEpoch.update({ where: { id: authorityEpochId }, data: { revokedAt: new Date() } })
    await reconnect()
    await sync()
    assert.notEqual((await receipt()).repository?.epochId, authorityEpochId)
    assert.equal((await receipt()).approval, undefined)
    assert.match((await decide('authorize_merge')).output, /has not approved/)
    await fresh()
    assert.match((await decide('authorize_merge')).output, /authorized merge/)
    reviewTurn++
    review = 'Unresolved finding in the replacement result'
    await call('coding_session_wait', { role: 'reviewer', wait: false })
    assert.equal((await receipt()).approval, undefined)
    assert.equal((await call('coding_session_close', { role: 'reviewer' })).success, true)
    const superseded = reviewerId + ':' + reviewTurn
    assert.ok((await receipt()).openFindings?.[superseded])
    reviewerId = randomUUID()
    reviewTurn = 1
    assert.equal((await startReview()).success, true)
    assert.ok(promptRead.includes(superseded))
    review = approved()
  }
  assert.equal((await call('coding_session_review', { delivery: 'hold' })).success, true)
  const release = { taskId: task.id, body: 'Release merge hold ' + url + ' ' + head }
  await createTaskComment(prisma, requester, release)
  assert.equal((await decide('authorize_merge')).success, false, 'a system-origin comment cannot release a hold')
  const released = await createTaskComment(prisma, { ...requester, origin: { kind: 'session' } }, release)
  assert.ok('comment' in released)
  assert.match((await decide('authorize_merge')).output, /authorized merge/)
  assert.match((await decide('authorize_merge')).output, /already authorized merge/)
  assert.ok(Object.keys((await receipt()).approval?.resolvedFindings ?? {}).length)
  assert.equal((await receipt()).openFindings, undefined)
  const original = (await receipt()).approval!
  assert.ok((await receipt()).consent?.openAfterConsentAt)
  if (scenario === 'replacedCheck') {
    const openAt = (await receipt()).consent!.openAfterConsentAt!
    githubAnswer = { ...exact, merged_at: openAt }
    checkRunId = 'CR_2_80962374462'
    await call('coding_session_review')
    const observed = (await receipt()).consent!
    assert.equal(observed.mergeCommit, undefined)
    assert.ok(Date.parse(observed.withdrawnAt!) > Date.parse(openAt), 'withdrawal followed the reported merge')
    await fresh()
    const result = await decide('done')
    assert.equal(result.success, false)
    assert.match(result.output, /remains in Review/)
    assert.equal(await status(), 'review')
    assert.equal((await completionMessages()).length, 0)
    return
  }
  githubAnswer = { ...exact, merged_at: privateHome ? new Date().toISOString() : original.at.replace(/\.\d+Z$/, 'Z') }
  // The private case first observes the merge with the new grant. The shared case saw it before reconnecting.
  if (!privateHome) {
    await call('coding_session_review')
    assert.equal((await receipt()).consent?.mergeCommit, exact.merge_commit_sha)
    if (scenario === 'normal') checkRunId = 'CR_2_80962374462'
  }
  await reconnect()
  await sync()
  assert.notEqual((await receipt()).repository?.epochId, original.epochId)
  assert.equal((await receipt()).approval, undefined)
  assert.equal((await decide('done')).success, false, 'a changed grant needs a fresh independent verdict')
  await fresh()
  assert.match((await decide('authorize_merge')).output, /already merged/)
  if (scenario === 'normal') {
    const valid = githubAnswer
    githubAnswer = { ...exact, head: { sha: 'e'.repeat(40) } }
    assert.equal((await decide('done')).success, false)
    githubAnswer = valid
    await call('coding_session_review')
    await fresh()
    reviewTurn++
    review = 'One more finding after reconnect'
    assert.equal((await decide('done')).success, false)
    assert.ok(Object.keys((await receipt()).openFindings ?? {}).length)
    await fresh()
  }
  assert.equal(await status(), 'review', 'a GitHub merge wakes the agent without moving the ticket')
  if (privateHome) {
    const boardMembership = { projectId: s.projectId, userId: s.editorId }
    afterChecks = async () => {
      await prisma.projectMember.delete({ where: { projectId_userId: boardMembership } })
    }
    const revoked = await decide('done').catch(() => ({ success: false }))
    assert.equal(await prisma.projectMember.count({ where: boardMembership }), 0)
    assert.equal(revoked.success, false)
    assert.equal(await status(), 'review')
    assert.equal((await completionMessages()).length, 0)
    await prisma.projectMember.create({ data: boardMembership })
  }
  if (requesterLosesAccess) {
    await prisma.projectMember.delete({ where: { projectId_userId: { projectId: s.projectId, userId: requesterId } } })
  }
  const attempts = await Promise.all([decide('done'), decide('done')])
  const winners = attempts.filter(attempt => attempt.output.startsWith('You moved'))
  assert.equal(winners.length, 1, attempts.map(attempt => attempt.output.split('\n', 1)[0]).join(' / '))
  assert.ok(winners[0]!.output.includes('The merge is posted under the ticket\'s card'))
  assert.doesNotMatch((await decide('done')).output, /You moved/)
  // The end is news under the work's card, queued by the move that ended it.
  await drainTicketWorkNews(prisma, s, new Set())
  assert.equal(await status(), 'done')
  const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.deepEqual([ended.status, ended.endedReason, ended.endedBy], ['done', 'merged', 'agent:' + s.agentId])
  assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id, eventType: 'work_ended' } }), 1)
  assert.deepEqual((ended.deliveryReceipt as { merge: unknown }).merge, {
    sourceId: source.id, connectionId: connection.id, epochId: (await receipt()).repository?.epochId, repositoryId: 123, pullNumber: 42, target: 'main', head,
    mergeCommit: exact.merge_commit_sha, mergedAt: (githubAnswer as typeof exact).merged_at, mergedByGitHubId: 543,
  })
  const terminal = await prisma.auditLog.findMany({ where: { organizationId: s.organizationId,
    action: 'ticket.work.ended', resourceType: 'agent_ticket_work', resourceId: work.id, entryHash: { not: null } },
    select: { actorId: true, metadata: true } })
  assert.equal(terminal.length, 1)
  assert.equal(terminal[0]!.actorId, 'agent:' + s.agentId)
  const metadata = terminal[0]!.metadata
  assert.ok(isJsonRecord(metadata) && isJsonRecord(metadata['merge']))
  const evidence = metadata['merge']
  assert.deepEqual([evidence['authorizationId'], evidence['authorizedEpochId'], evidence['epochId']],
    [original.consentId, original.epochId, (await receipt()).repository!.epochId])
  assert.deepEqual([evidence['reviewedHead'], evidence['mergeCommit'], evidence['reviewerModel']],
    [head, exact.merge_commit_sha, model])
  assert.equal((await receipt()).openFindings, undefined)
  const messages = await completionMessages()
  assert.equal(messages.length, requesterLosesAccess ? 0 : 1)
  if (requesterLosesAccess) return
  assert.match(messages[0]!.content, /https:\/\/github\.com\/acme\/engineering\/pull\/42/)
  assert.deepEqual(messages[0]!.thread.channel.members.map(m => m.userId), [s.editorId])
  if (privateHome) {
    assert.equal(messages[0]!.thread.channelId, privateHome.channel.id)
    assert.deepEqual(messages[0]!.basisScopes.map(b => b.scopeType + ':' + b.scopeId).sort(),
      ['agent:' + s.agentId, 'project:' + s.projectId])
  }
  assert.equal(await prisma.queueJob.count({ where: { topic: 'scheduled-message.publish',
    payload: { path: ['messageId'], equals: messages[0]!.id } } }), 1)
})
