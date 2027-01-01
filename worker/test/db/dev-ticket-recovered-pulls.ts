import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { stateSchema } from '../../src/control/repository-feedback-records.js'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { settleTicketImport } from '../../src/control/ticket-import-settlement.js'
import { backfillSessionHistory } from '../../src/control/ticket-session-history.js'
import { redactDetectedSecrets } from '@nessie/schemas'
import type { devT3Connection } from '@nessie/mcp-manage'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { canRecordMerge } from '../../src/run/dev-ticket-record-merge.js'
import { truncateToolResult } from '../../src/run/tool-util.js'
import { replay } from './dev-ticket-imports.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { checkTicketPulls } from '../../src/run/dev-ticket-linked-pulls.js'
import { readRepositoryFeedback } from '../../src/run/repository-feedback-read.js'
import type { Request } from '../../src/run/dev-ticket-pull-request.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'
import { checkIdleMoveEvidence, checkRetiredMove, checkSettledRetirement } from './dev-ticket-move-guards.js'
import { checkRetiredSessions } from './dev-ticket-legacy-retirement.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'
type Host = ReturnType<typeof createMockHost>
type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Context = ReturnType<typeof ticketWorkToolContext>

export async function checkRecoveredPulls(base: Context, seed: Seed, a: Host, b: Host, connect: typeof devT3Connection,
  routes: WorkspaceReader, environmentId: string, choiceId: string, heartbeat: () => Promise<void>) {
  for (const scenario of ['pending', 'follow-up', 'retired'] as const) {
    await heartbeat()
    await exerciseMove(base, seed, a, b, connect, routes, environmentId, choiceId, scenario, heartbeat)
  }
}
async function exerciseMove(base: Context, seed: Seed, a: Host, b: Host, connect: typeof devT3Connection,
  routes: WorkspaceReader, environmentId: string, choiceId: string, scenario: 'pending' | 'follow-up' | 'retired',
  heartbeat: () => Promise<void>) {
  const { prisma: db, executorCommandEncryptionSecret: key } = base
  const task = await newTask(db, seed)
  const { agentId, projectId, organizationId, triggerId } = seed
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, status: 'review' } })
  const thread = await db.thread.create({ data: { channelId: seed.channelId, agentId } })
  const work = await db.agentTicketWork.create({ data: { organizationId, projectId, taskId: task.id,
    agentId, threadId: thread.id, status: 'active', triggerId, startedByUserId: seed.editorId } })
  const ctx = ticketWorkToolContext(db, seed, work)
  ctx.run.id = (await db.run.create({ data: { agentId, threadId: thread.id, status: 'running',
    ticketWorkId: work.id, triggerId } })).id
  ctx.executorCommandEncryptionSecret = key
  ctx.mcpSecrets = base.mcpSecrets
  ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start', 'dev_thread_publish', 'dev_thread_recover'])
  const start = await runDevThread('dev_thread_start', { taskId: task.id, environmentId,
    t3ProjectId: 'proj-a', requestKey: randomUUID(), title: 'Verify follow-up', message: 'Implement the ticket.',
    role: 'implementer', workspaceStrategy: { type: 'worktree' }, modelSelection: { choiceId, model: 'gpt-5',
      effort: 'medium' }, selectionReason: 'Use the available model.' }, ctx, connect, routes)
  assert.ok('sessionId' in start && typeof start.sessionId === 'string')
  const sessionId = start.sessionId
  const writer = (await readWriter(db, sessionId))!
  const source = a.threads.get(writer.sessionId!)!
  source.status = 'completed'
  source.activeRunId = null
  const repo = { id: 4201, full_name: 'transferred/app' }
  const url = (n: number) => 'https://github.com/transferred/app/pull/' + n
  const link = (n: number) => ({ url: url(n), state: null })
  const head = 'a'.repeat(40)
  const tip = 'b'.repeat(40)
  const later = 'c63df2a69b84e52c7548907d61b3caf8dc3e29a0'
  const login = 'ticket-bot'
  const final = 'b5461f4d0c2fa2c5f9af429d84cc9b6cf2d9e8e3'
  let followUpMerged = false
  let openBranch = false
  let onBranch: (() => void) | undefined
  let verified = false, markerOverride: string | null = null
  let onBase = true
  const updatedAt = new Date().toISOString()
  const host: Request = async (path, post) => {
    assert.equal(post, undefined, 'recovering evidence must not create or edit a PR')
    if (path === '/user') return { login }
    assert.ok(path.startsWith('/repositories/4201'))
    const rest = path.slice('/repositories/4201'.length)
    if (!rest) return repo
    if (rest.startsWith('/pulls?')) {
      const query = new URLSearchParams(rest.split('?')[1])
      assert.equal(query.get('head'), 'transferred:' + writer.branch)
      if (query.get('state') === 'closed') return []
      assert.equal(query.get('state'), 'open')
      onBranch?.()
      return openBranch ? [{ number: 24, state: 'open', head: { repo, ref: writer.branch, sha: later } }] : []
    }
    const resource = rest.split('?')[0]!
    if (resource === '/actions/runs') return { workflow_runs: [] }
    if (resource === '/commits/' + head + '/check-runs') return { check_runs: [] }
    if (['/issues/20/comments', '/pulls/20/reviews', '/pulls/20/comments', '/commits/' + head + '/statuses']
      .includes(resource)) return []
    if (rest === '/branches/main') return { name: 'main', commit: { sha: tip } }
    if (rest === '/branches/' + encodeURIComponent(writer.branch)) {
      return { name: writer.branch, commit: { sha: later } }
    }
    if (rest === '/compare/' + head + '...' + tip + '?per_page=1') {
      return { status: 'ahead', base_commit: { sha: head }, merge_base_commit: { sha: onBase ? head : tip } }
    }
    const number = Number(rest.slice('/pulls/'.length))
    assert.ok([20, 23, 24].includes(number))
    const merged = number !== 24 || followUpMerged
    const body = markerOverride ?? (verified ? pullRequestMarker(writer) : 'no marker')
    return { number, html_url: url(number), user: { login }, body, state: merged ? 'closed' : 'open', merged,
      merge_commit_sha: merged ? head : null, base: { repo, ref: 'main', sha: tip },
      head: { repo, ref: writer.branch, sha: number !== 24 ? head : merged ? final : later },
      updated_at: updatedAt }
  }
  const tool = async (name: string, args: object, readRoutes = routes) => {
    await heartbeat()
    return runDevThread(name, args, ctx, connect, readRoutes, async () => host)
  }
  const claim = (settlementRef?: string) => tool('dev_thread_publish', replay('dev_thread_publish',
    { sessionId, head, pullRequestUrl: url(20), merged: true, ...(settlementRef ? { settlementRef } : {}) }))
  // An existing user-started assignment may record its own receipt. Another
  // person's assignment or an unanswered question is never permission.
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: null, assigneeUserId: seed.editorId } })
  assert.equal(await canRecordMerge(db, writer), triggerId)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { startedByUserId: null } })
  assert.equal(await canRecordMerge(db, writer), undefined)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { startedByUserId: seed.editorId } })
  const decision = { agentId, runId: ctx.run.id, at: new Date().toISOString() }
  const target = { sourceId: 'a', connectionId: 'b', epochId: 'c', repositoryId: 4201, pullNumber: 20,
    target: 'main', head }
  for (const gate of [
    { hold: decision }, { deliveryPolicy: { versionId: 'v', provider: 'codex', model: 'review' } },
    { consent: { id: randomUUID() } },
    { approval: { ...decision, ...target, reviewerSessionId: 'a', turn: 0, reviewEventId: 'b' } },
    { merge: { ...target, mergeCommit: head, mergedAt: decision.at, mergedByGitHubId: 1 } },
  ]) {
    await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: gate } })
    assert.equal(await canRecordMerge(db, writer), undefined)
  }
  await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: Prisma.DbNull } })
  if (scenario !== 'follow-up') {
    // A real send first observes and pins the worktree. A launch receipt
    // alone has no path, so it cannot prove the source of a later import.
    await tool('dev_thread_read', { sessionId })
    assert.equal((await readWriter(db, sessionId))?.worktree, source.worktreePath)
    const pendingTurn = randomUUID()
    await db.devTicketWriter.update({ where: { id: sessionId }, data: { pendingTurn, pendingDigest: 'd'.repeat(64) } })
    const settledAt = new Date().toISOString()
    const destination: MockThread = { ...source, projectId: 'proj-b', threadId: randomUUID(),
      worktreePath: '/wt/done', latestRunId: 'private', items: [{ runId: 'private', type: 'user_message',
        text: 'withheld message' }], settled: true, settledAt, pullRequests: [link(20)] }
    b.threads.set(destination.threadId, destination)
    source.movedTo = { threadId: destination.threadId, environmentId: 't3-env-linux-b' }
    const count = (id: string, action: string) => [...a.calls, ...b.calls]
      .filter(c => c.args.threadId === id && c.tool === 't3_thread_organize' && c.args.action === action).length
    const sends = () => [...a.calls, ...b.calls].filter(c => c.tool === 't3_thread_send').length
    const reconcile = () => reconcileWithdrawnWriter(db, sessionId, ctx.mcpSecrets!.resolver,
      connect, routes, async () => host, key)
    if (scenario === 'retired') return checkRetiredMove(ctx, seed, writer, pendingTurn, destination, reconcile, sends)
    const before = sends()
    assert.match(await checkTicketSession(db, { ...seed, taskId: task.id, workId: work.id }), /imports:true/)
    await assert.rejects(claim(), 'no permission to organize')
    ctx.resolvedBuiltinToolIds = new Set([...ctx.resolvedBuiltinToolIds!, 'dev_thread_organize'])
    await assert.rejects(claim(), /ownership/)
    verified = true
    const targetHost = await db.devEnvironment.findFirstOrThrow({ where: {
      organizationId, teamId: seed.teamId, remoteEnvironmentId: 't3-env-linux-b',
    } })
    assert.ok(targetHost.machineId)
    await db.devTicketPlacement.create({ data: { taskId: task.id, pinnedMachineId: targetHost.machineId,
      setByUserId: seed.editorId, platform: 'macos' } })
    await assert.rejects(claim(), /Recheck the confirmed T3 move/)
    await db.devTicketPlacement.update({ where: { taskId: task.id }, data: { platform: 'linux' } })
    await checkIdleMoveEvidence(source, destination, head, () => tool('dev_thread_read', { sessionId, imports: true }),
      claim, fn => { onBranch = fn })
    const proposal = await claim()
    assert.ok('settlementRef' in proposal && typeof proposal.settlementRef === 'string')
    const ref = proposal.settlementRef
    assert.equal(source.settled, false)
    openBranch = true
    await assert.rejects(claim(ref))
    openBranch = false
    destination.queued = true
    await assert.rejects(claim(ref))
    destination.queued = false
    destination.settledAt = new Date(Date.now() + 1000).toISOString()
    await assert.rejects(claim(ref))
    destination.settledAt = settledAt
    source.pending = 1
    await assert.rejects(claim(ref))
    source.pending = 0
    assert.equal(count(source.threadId, 'settle'), 0)
    assert.equal((await readWriter(db, sessionId))?.pendingTurn, pendingTurn)
    source.loseSettle = 'disconnect'
    await assert.rejects(claim(ref))
    assert.equal((await readWriter(db, sessionId))?.pendingTurn, pendingTurn)
    a.setOffline(false)
    await assert.rejects(claim(ref), 'a prior decision cannot be replayed after settlement')
    const again = await claim()
    assert.ok('settlementRef' in again && typeof again.settlementRef === 'string')
    assert.ok('originalSettled' in again && again.originalSettled)
    assert.notEqual(again.settlementRef, ref)
    const confirmed = await claim(again.settlementRef)
    assert.ok('originalSettled' in confirmed && confirmed.originalSettled && confirmed.delivery === 'unknown')
    const rebound = (await readWriter(db, sessionId))!
    assert.equal(rebound.pendingTurn, null)
    assert.equal(rebound.sessionId, destination.threadId)
    assert.equal(rebound.prNumber, 20)
    const receipt = await db.devTicketTurn.findFirstOrThrow({ where: { writerId: sessionId, requestKey: pendingTurn } })
    assert.equal((receipt.receipt as Prisma.JsonObject).delivery, 'unknown')
    await checkSettledRetirement(ctx, seed, task.id, work.id, sessionId, head, decision, destination, reconcile)
    const done = await db.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId } })
    assert.equal((done.feedbackState as Prisma.JsonObject).settledMerge, head)
    assert.ok(done.releasedAt)
    const readback = await claim()
    assert.ok('endedSessionId' in readback && readback.readOnly && !readback.published && !readback.reviewCarried)
    assert.deepEqual(readback.incomplete, [])
    assert.equal((await readWriter(db, sessionId))?.prHead, head)
    assert.equal(count(source.threadId, 'settle'), 1)
    assert.equal(count(destination.threadId, 'settle'), 0)
    assert.equal(count(destination.threadId, 'unsettle'), 0)
    assert.ok(!b.calls.some(c => c.tool === 't3_thread_interrupt' && c.args.threadId === destination.threadId))
    assert.equal(sends(), before)
    return
  }
  const old = { url: 'https://github.com/acme/app/pull/20', state: 'open' }
  await checkRetiredSessions(ctx, writer, a, source, tool, routes, value => { openBranch = value }, link, b,
    value => { markerOverride = value })
  assert.equal(source.settled, false)
  source.pullRequests = [link(20), old]
  await assert.rejects(claim(), /ownership/)
  verified = true
  onBase = false
  await assert.rejects(claim(), /linked pull/)
  onBase = true
  assert.equal((await readWriter(db, sessionId))!.prNumber, null)
  openBranch = true
  await assert.rejects(claim(), /linked pull/)
  openBranch = false
  source.queued = true
  await assert.rejects(claim(), /idle ticket/)
  source.queued = false
  // A move overtook an unconfirmed send. Rereading the private last turn must not give it an audience.
  const updated = await db.devTicketTurn.updateMany({ where: { writerId: sessionId, runId: writer.lastRunId! },
    data: { receipt: { continued: true } } })
  assert.equal(updated.count, 1)
  await db.devTicketWriter.update({ where: { id: sessionId }, data: {
    intent: { ...writer.intent, unconfirmedMoveRun: writer.lastRunId! } as Prisma.InputJsonValue } })
  const prompt = await claim()
  assert.ok('settlementRef' in prompt && typeof prompt.settlementRef === 'string')
  assert.equal((await readWriter(db, sessionId))!.prNumber, null)
  assert.ok(redactDetectedSecrets(truncateToolResult(JSON.stringify(prompt))).includes(prompt.settlementRef))
  source.pullRequests = [link(20)]
  await assert.rejects(claim(prompt.settlementRef), /idle ticket/)
  source.pullRequests = [link(20), old]
  const recorded = await claim(prompt.settlementRef)
  assert.ok('recorded' in recorded && recorded.recorded)
  const reconcile = () => reconcileWithdrawnWriter(db, sessionId, ctx.mcpSecrets!.resolver,
    connect, routes, async () => host, key)
  const setIntent = (data: object) => db.devTicketWriter.update({ where: { id: sessionId },
    data: { intent: { ...writer.intent, ...data } as Prisma.InputJsonValue } })
  const mergeState = () => db.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId },
    select: { feedbackState: true, prNumber: true, prHead: true } })
  // Late poll replies must no longer match after recovery, even after a final merge wake.
  const poll = async (id: string) => {
    const feedbackClaim = randomUUID()
    await db.devTicketWriter.update({ where: { id }, data: { feedbackClaim, feedbackCheckedAt: new Date() } })
    // Simulate a late observation using the same token fence as the monitor.
    return async () => (await db.devTicketWriter.updateMany({ where: { id, feedbackClaim },
      data: { feedbackCheckedAt: new Date() } })).count === 1
  }
  const pendingFeedback = async (action: () => Promise<unknown>) => {
    const { feedbackState } = await mergeState()
    const state = stateSchema.parse(feedbackState)
    assert.ok(state.snapshot)
    const outbox = { key: randomUUID(), historyId: randomUUID(), triggerId: randomUUID(), generation: randomUUID(),
      launchRevision: 'revision', workRevision: 'work', message: 'Review pending',
      snapshot: state.snapshot, deliveredSnapshot: state.snapshot }
    const pending = stateSchema.parse({ ...state, outbox })
    const where = { id: sessionId }
    await db.devTicketWriter.update({ where, data: { feedbackState: pending } })
    await assert.rejects(action())
    assert.deepEqual((await mergeState()).feedbackState, pending)
    await db.devTicketWriter.update({ where, data: { feedbackState: feedbackState as Prisma.InputJsonValue } })
  }
  // The confirmed merge and live publisher pin the decision even if the PR was linked on an earlier head.
  await db.devTicketWriter.update({ where: { id: sessionId }, data: { prHead: tip } })
  const receipt = await mergeState()
  await setIntent({ recoveredMergeRun: writer.lastRunId })
  await reconcile()
  assert.equal(source.settled, false, 'a private turn does not inherit authority from a recovered merge')
  await setIntent({ unconfirmedMoveRun: writer.lastRunId })
  const firstPoll = await poll(sessionId)
  await reconcile()
  assert.equal(source.settled, false, 'a PR linked before a move needs an explicit decision too')
  await assert.rejects(tool('dev_thread_publish', { sessionId, head: tip, merged: true, pullRequestUrl: url(20) }),
    /final head/)
  const fresh = await claim()
  assert.ok('settlementRef' in fresh && typeof fresh.settlementRef === 'string')
  await reconcile()
  assert.equal(source.settled, false, 'an unanswered selection prompt grants nothing')
  const selection = fresh.settlementRef
  await pendingFeedback(() => claim(selection))
  assert.ok(await firstPoll())
  await claim(fresh.settlementRef)
  assert.ok(!await firstPoll())
  assert.deepEqual(await mergeState(), receipt, 'selecting a linked writer must not rewrite the original PR')
  source.queued = true
  await reconcile()
  assert.ok(!source.settled, 'a queued run prevents settlement even if the parent looks finished')
  source.queued = false
  source.pullRequests = [link(20), { ...link(24), state: 'closed' }]
  await reconcile()
  assert.ok(!source.settled, 'another active PR prevents settlement')
  source.pullRequests = [old, link(20)]
  openBranch = true
  await reconcile()
  assert.ok(!source.settled, 'a PR created outside T3 prevents settlement')
  openBranch = false
  await reconcile()
  assert.ok(source.settled)
  await reconcile()
  assert.ok((await readWriter(db, sessionId))?.releasedAt)
  assert.ok(source.archived)
  const closed = await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  assert.equal((closed.organizeState as Prisma.JsonObject).settled, true, 'the final read replaces pre-merge state')
  assert.equal((closed.organizeState as Prisma.JsonObject).archived, true)
  const destination: MockThread = { ...source, projectId: 'proj-b', threadId: 'recovered-follow-up',
    archived: false, settled: false, worktreePath: '/wt/changed', latestRunId: 'private-turn',
    items: [{ runId: 'private-turn', type: 'user_message', text: 'private original' },
      { runId: 'private-turn', type: 'assistant_message', text: 'private reply' }],
    pullRequests: [link(20), link(23), link(24)] }
  source.movedTo = { threadId: destination.threadId, environmentId: 't3-env-linux-b' }
  b.threads.set(destination.threadId, destination)
  const origin = { environmentId: 't3-env-mac-a', threadId: source.threadId }
  const remote = { environmentId: 't3-env-linux-b', threadId: destination.threadId }
  const scope = { organizationId, projectId, teamId: seed.teamId, boardId: seed.boardId }
  const root = { ...origin, taskId: task.id, projectId: 'proj-a', source: 'writer', writerId: sessionId,
    parent: null, pr: 20, settled: true }
  const moved = { ...root, ...remote, projectId: 'proj-b', source: 'import', parent: origin, settled: false }
  const child = { ...moved, source: 'child', parent: remote, threadId: randomUUID() }
  const staged = { ...scope, observations: [root, moved, child] }
  assert.equal((await backfillSessionHistory(db, staged, true)).remaining, 0)
  const before = b.calls.length
  const prior = (await readWriter(db, sessionId))!
  await assert.rejects(checkTicketPulls(prior, [{ url: 'https://github.com/other/project/pull/24', state: null }],
    host), /linked pull/)
  assert.equal((await checkTicketPulls(prior, [link(20), link(23)], host)).followUp, undefined)
  const viewed = await tool('dev_thread_read', { sessionId, imports: true })
  assert.ok('candidates' in viewed)
  const selected = viewed.candidates[0]!
  assert.deepEqual(selected.followUp, { number: 24, head: later })
  assert.doesNotMatch(JSON.stringify(viewed), /private original|private reply/)
  const preview = redactDetectedSecrets(truncateToolResult(JSON.stringify(viewed)))
  assert.ok(preview.includes(later) && preview.includes(selected.importRef))
  const resume = (sha = later) => tool('dev_thread_recover', replay('dev_thread_recover', {
    sessionId, importRef: selected.importRef, followUp: { number: 24, head: sha },
  }))
  openBranch = true
  await assert.rejects(resume(), /Check the ticket/)
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, assigneeUserId: null } })
  await assert.rejects(resume(head), /Check the ticket/)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  await assert.rejects(resume(), /Check the ticket/)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
  openBranch = false
  await assert.rejects(resume(), /linked pull/)
  openBranch = true
  destination.queued = true
  await assert.rejects(resume())
  destination.queued = false
  // The branch scan no longer lists a copy someone settled while PR 24 was open.
  // A historic reference is insufficient without the original's move receipt.
  const movedTo = source.movedTo
  destination.settled = true
  const reopenSettledAt = new Date().toISOString()
  destination.settledAt = reopenSettledAt
  const observe = () => settleTicketImport(db, sessionId, ctx.mcpSecrets!.resolver, key!, connect, routes,
    async () => host)
  assert.equal(await observe(), false, 'an open follow-up prevents recording a final import receipt')
  delete source.movedTo
  const missing = await tool('dev_thread_read', { sessionId, imports: true })
  assert.ok('candidates' in missing && !missing.candidates.length && missing.status === 'unavailable')
  source.movedTo = movedTo
  // Record evidence when the destination was settled outside Nessie. This
  // receipt must not block a later verified PR or force a second T3 action.
  destination.pullRequests = [link(20), link(23)]
  assert.equal(await observe(), false, 'a branch PR can precede its T3 link')
  openBranch = false
  assert.equal(await observe(), true)
  const observed = (await readWriter(db, sessionId))!.intent
  assert.equal(observed.importAttempt, undefined)
  assert.equal(observed.importSettlement?.settledAt, reopenSettledAt)
  assert.equal(observed.importSettlement?.token, observed.importToken)
  assert.equal(await observe(), false, 'the same external receipt cannot be recorded twice')
  const pinned = await tool('dev_thread_read', { sessionId, imports: true, importRef: selected.importRef })
  assert.ok('status' in pinned && pinned.status === 'settled')
  openBranch = true
  destination.pullRequests = [link(20), link(23), link(24)]
  const reopen = () => tool('dev_thread_recover', replay('dev_thread_recover', {
    sessionId, importRef: selected.importRef, followUp: { number: 24, head: later, reopenSettledAt },
  }))
  await assert.rejects(resume(), 'an old follow-up cannot reopen a later settlement')
  await assert.rejects(reopen(), 'the organizing tool must be available')
  ctx.resolvedBuiltinToolIds = new Set([...ctx.resolvedBuiltinToolIds!, 'dev_thread_organize'])
  const inactive = await tool('dev_thread_read', { sessionId, imports: true })
  assert.ok('candidates' in inactive && inactive.candidates[0]?.settled)
  assert.deepEqual(inactive.candidates[0].followUp, { number: 24, head: later, reopenSettledAt })
  const byRef = () => tool('dev_thread_read', { sessionId, imports: true, importRef: selected.importRef })
  const currentPin = await byRef()
  assert.ok('candidates' in currentPin)
  assert.deepEqual(currentPin.candidates[0]?.followUp, inactive.candidates[0].followUp)
  assert.doesNotMatch(JSON.stringify(inactive), /private original|private reply/)
  destination.settledAt = new Date(Date.parse(reopenSettledAt) + 1).toISOString()
  await assert.rejects(reopen())
  destination.settledAt = reopenSettledAt
  destination.queued = true
  await assert.rejects(reopen())
  destination.queued = false
  const competing = { ...destination, threadId: randomUUID(), settled: false }
  b.threads.set(competing.threadId, competing)
  await assert.rejects(reopen())
  b.threads.delete(competing.threadId)
  assert.ok(!b.calls.slice(before).some(c => c.tool === 't3_thread_organize'))
  const mergePoll = await poll(sessionId)
  const historical = await mergeState()
  await pendingFeedback(reopen)
  assert.ok(await mergePoll())
  assert.ok(destination.settled)
  destination.loseReopen = true
  await assert.rejects(reopen())
  assert.equal(destination.settled, false)
  assert.ok(await mergePoll(), 'a rollback must preserve the previous token')
  assert.equal((await readWriter(db, sessionId))!.intent.importSuccessor, undefined)
  assert.equal(await db.devTicketWriter.count({ where: { taskId: task.id, releasedAt: null } }), 0)
  b.setOffline(false)
  await assert.rejects(reopen(), 'a stale reopen cannot be replayed')
  const rechecked = await tool('dev_thread_read', { sessionId, imports: true })
  assert.ok('candidates' in rechecked)
  assert.deepEqual(rechecked.candidates[0]?.followUp, { number: 24, head: later })
  const afterDisconnect = await byRef()
  assert.ok('candidates' in afterDisconnect)
  assert.deepEqual(afterDisconnect.candidates[0]?.followUp, { number: 24, head: later })
  assert.equal(afterDisconnect.candidates[0]?.settled, false)
  const concurrent = await Promise.allSettled([resume(), resume()])
  const resumed = concurrent.filter(r => r.status === 'fulfilled')
  assert.equal(resumed.length, 1)
  assert.ok(!await mergePoll())
  assert.deepEqual(await mergeState(), historical, 'the successor cannot rewrite the original merge')
  const result = resumed[0]!.value
  assert.ok('resumed' in result && 'sessionId' in result && typeof result.sessionId === 'string')
  assert.notEqual(result.sessionId, sessionId)
  assert.equal((await backfillSessionHistory(db, staged, false)).remaining, 0)
  const next = { ...moved, writerId: result.sessionId, source: 'writer', parent: null, pr: 24 }
  const recaptured = { ...scope, observations: [root, next, { ...child, writerId: result.sessionId }] }
  assert.equal((await backfillSessionHistory(db, recaptured, false)).remaining, 0)
  const linked = await db.devTicketSessionHistory.findMany({ where: { writerId: result.sessionId } })
  assert.deepEqual(linked.map(l => l.role).sort(), ['child', 'import'])
  assert.ok(linked.every(l => l.parentKey))
  await assert.rejects(resume(), /references:true/)
  const current = (await readWriter(db, result.sessionId))!
  assert.equal(current.sessionId, destination.threadId)
  assert.equal(current.prNumber, 24)
  assert.equal(current.prHead, later)
  assert.equal(pullRequestMarker(current), pullRequestMarker(writer))
  assert.equal((await readWriter(db, sessionId))!.prNumber, 20)
  const response = await tool('dev_thread_read', { sessionId: result.sessionId })
  assert.doesNotMatch(JSON.stringify(response), /private original|private reply/)
  const mutations = ['t3_thread_send', 't3_thread_launch', 't3_thread_organize']
  assert.deepEqual(b.calls.slice(before).filter(c => mutations.includes(c.tool))
    .map(c => [c.tool, c.args.action, c.args.threadId]), [['t3_thread_organize', 'unsettle', destination.threadId]])
  assert.equal(await db.devTicketWriter.count({ where: { taskId: task.id, releasedAt: null } }), 1)
  // Even a verified merge on the new PR does not transfer a private turn.
  openBranch = false
  followUpMerged = true
  const snapshot = await readRepositoryFeedback(current, host, { singlePull: true, stateOnly: true })
  assert.equal(snapshot.state, 'merged')
  assert.equal(snapshot.head, final)
  await db.devTicketWriter.update({ where: { id: current.id },
    data: { feedbackState: { status: 'confirmed', snapshot, mergeWake: head } as Prisma.InputJsonValue } })
  await db.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED' } })
  const finalPoll = await poll(current.id)
  const settleFollowUp = () => reconcileWithdrawnWriter(db, current.id, ctx.mcpSecrets!.resolver,
    connect, routes, async () => host, key)
  await settleFollowUp()
  assert.equal(destination.settled, false)
  const decide = (settlementRef?: string, sha = final) => tool('dev_thread_publish', replay('dev_thread_publish',
    { sessionId: current.id, head: sha, pullRequestUrl: url(24), merged: true,
      ...(settlementRef ? { settlementRef } : {}) }))
  await assert.rejects(decide(undefined, later), /final head/)
  const offered = await decide()
  assert.ok('settlementRef' in offered && typeof offered.settlementRef === 'string')
  await assert.rejects(decide(fresh.settlementRef))
  assert.ok(await finalPoll())
  await decide(offered.settlementRef)
  assert.ok(!await finalPoll())
  assert.equal((await readWriter(db, current.id))!.prHead, later, 'prior publication is immutable')
  followUpMerged = false
  await settleFollowUp()
  assert.equal(destination.settled, false, 'settlement must recheck fresh host evidence')
  followUpMerged = true
  await settleFollowUp()
  assert.equal(destination.settled, true)
}
