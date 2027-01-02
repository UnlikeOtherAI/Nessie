import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { linkedThreadLog, setAgentToolPolicyForRegistryEntry, type devT3Connection } from '@nessie/mcp-manage'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { describeWakeEvent } from '../../src/control/ticket-work-events.js'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { backfillSessionHistory } from '../../src/control/ticket-session-history.js'
import { settleTicketImport } from '../../src/control/ticket-import-settlement.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { truncateToolResult } from '../../src/run/tool-util.js'
import { redactMessageContent } from '../../src/run/message-redaction.js'
import { ProviderMessageSchema, redactDetectedSecrets } from '@nessie/schemas'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { digest, type WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { inspectPreviousLaunch } from '../../src/run/dev-ticket-restart.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'
import { checkDeferredImportScan, checkImportPeerRecoveryRecording } from './dev-ticket-import-peer-recovery.js'

// Replay the provider's immutable function call before dispatch, just as the
// loop does. A credential-shaped argument would block the call at this step.
export function replay(toolName: string, args: Record<string, unknown>) {
  const message = ProviderMessageSchema.parse({ role: 'assistant', content: null,
    toolCalls: [{ toolName, toolCallId: 'call', arguments: args }],
    responsesContinuation: { version: 1,
      inferenceSource: { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
        profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 1, consentRevision: 1 },
      providerModelId: 'gpt-6.1-sol', rootRunId: 'root', outputItemsJson: JSON.stringify([
        { type: 'function_call', id: 'item', call_id: 'call', name: toolName, arguments: JSON.stringify(args) },
      ]) },
  })
  assert.ok(message.role === 'assistant' && message.content === null && message.responsesContinuation)
  const safe = redactMessageContent({ ...message, content: null })
  assert.ok(safe.role === 'assistant' && safe.toolCalls?.[0])
  assert.deepEqual(safe.toolCalls[0].arguments, args)
  return safe.toolCalls[0].arguments
}

export async function checkArchivedImports(ctx: BuiltinToolRuntimeContext, sessionId: string, source: MockThread,
  host: ReturnType<typeof createMockHost>, connect: typeof devT3Connection, routes: WorkspaceReader,
  encryption: string, environmentId: string) {
  const db = ctx.prisma
  await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  const original = (await readWriter(db, sessionId))!
  const saved = source.items
  const updatedAt = new Date().toISOString()
  source.items = [
    { runId: source.latestRunId, type: 'user_message', text: 'ticket launch', createdBy: 'agent', creationSource: 'mcp', updatedAt },
    { runId: source.latestRunId, type: 'assistant_message', text: 'first reply', updatedAt },
  ]
  const add = (suffix: string) => {
    const threadId = 'thread:import:' + suffix.repeat(32)
    const copy: MockThread = { ...source, threadId, projectId: 'proj-b', archived: false, settled: false,
      worktreePath: '/imports/' + suffix, latestRunId: 'continued-' + suffix,
      items: source.items.map((i, index) => {
        const messageId = threadId + ':00000' + index
        return { ...i, runId: null, messageId, creationSource: 'server', itemId: 'thread-import:v1:turn-item:' + messageId }
      }) }
    copy.items.push({ type: 'user_message', runId: copy.latestRunId, text: 'continue',
      createdBy: 'agent', creationSource: 'mcp', messageId: threadId + ':continue' },
    { type: 'assistant_message', runId: copy.latestRunId, text: 'import result' })
    host.threads.set(threadId, copy)
    return copy
  }
  const inspect = async (importRef?: string) => {
    const args = importRef ? replay('dev_thread_read', { sessionId, imports: true, importRef })
      : { sessionId, imports: true }
    const result = await runDevThread('dev_thread_read', args, ctx, connect, routes)
    assert.ok('candidates' in result)
    return result
  }
  await checkDeferredImportScan(source, host, inspect)
  source.archived = source.settled = true
  const empty = await inspect()
  assert.equal(empty.status, 'none')
  assert.equal(empty.incomplete, false)
  assert.equal('unavailableSources' in empty, false)
  assert.deepEqual(empty.candidates, [])
  assert.match(empty.notice, /No unsettled imported copies/)
  // Unrelated T3 projects with a canonicalKey for another repo skip t3_project_read, while missing keys still check.
  host.extraProjects.push(
    { id: 'foreign-proj', title: 'Other', repositoryIdentity: { canonicalKey: 'github.com/other-org/unrelated' } },
    { id: 'scratch-proj', title: 'Scratch' },
  )
  const callOffset = host.calls.length
  try {
    const filtered = await inspect()
    assert.equal(filtered.status, 'none')
    assert.equal(filtered.incomplete, false)
    const readIds = host.calls.slice(callOffset)
      .filter(call => call.tool === 't3_project_read').map(call => call.args.projectId)
    assert.ok(readIds.includes('proj-b'))
    assert.ok(readIds.includes('scratch-proj'))
    assert.ok(!readIds.includes('foreign-proj'))
    assert.ok(!JSON.stringify(filtered).includes('unrelated'))
  } finally {
    host.extraProjects.length = 0
  }
  // A stale importRef on an empty scan must still stay unavailable rather than denying a known copy.
  const staleRef = await inspect('00000000-0000-8000-a000-000000000001')
  assert.equal(staleRef.status, 'unavailable')
  assert.equal(staleRef.incomplete, false)
  // Prove that a hex-valid copy verifies unpinned, then fails closed solely due to placement pin,
  // while pinned_elsewhere and platform_mismatch empty scans still report clean none (unless paused).
  const owner = (await db.mcpServerInstance.findUniqueOrThrow({ where: { id: original.intent.instanceId },
    select: { scopeId: true } })).scopeId!
  const sibling = await db.devEnvironment.findUniqueOrThrow({ where: { id: environmentId },
    select: { machineId: true } })
  const stray = add('c')
  try {
    assert.equal((await inspect()).status, 'verified')
    await db.devTicketPlacement.create({ data: { taskId: original.taskId, pinnedMachineId: original.machineId,
      setByUserId: owner } })
    try {
      const pinnedStray = await inspect()
      assert.equal(pinnedStray.status, 'unavailable')
      assert.equal(pinnedStray.incomplete, true)
      assert.deepEqual(pinnedStray.candidates, [])
      assert.deepEqual(pinnedStray.unavailableSources, [
        { environmentId, machineId: sibling.machineId, reason: 'candidate_unverified' },
      ])
      host.threads.delete(stray.threadId)
      const pinnedEmpty = await inspect()
      assert.equal(pinnedEmpty.status, 'none')
      assert.equal(pinnedEmpty.incomplete, false)
      // Owner pause on a pinned-away sibling must still fail closed.
      await db.executor.update({ where: { id: sibling.machineId! }, data: { ownerPausedAt: new Date() } })
      try {
        const pausedEmpty = await inspect()
        assert.equal(pausedEmpty.status, 'unavailable')
        assert.equal(pausedEmpty.incomplete, true)
        assert.deepEqual(pausedEmpty.unavailableSources, [
          { environmentId, machineId: sibling.machineId, reason: 'owner_paused' },
        ])
        assert.ok(pausedEmpty.notice.includes(environmentId) && pausedEmpty.notice.includes('owner_paused'))
      } finally {
        await db.executor.update({ where: { id: sibling.machineId! }, data: { ownerPausedAt: null } })
      }
      // An inaccessible sibling omits both IDs as null.
      await db.executor.update({ where: { id: sibling.machineId! }, data: { removedAt: new Date() } })
      try {
        const deniedPeer = await inspect()
        assert.equal(deniedPeer.status, 'unavailable')
        assert.deepEqual(deniedPeer.unavailableSources, [{ environmentId: null, machineId: null, reason: 'access_unavailable' }])
        assert.ok(!deniedPeer.notice.includes(environmentId))
      } finally {
        await db.executor.update({ where: { id: sibling.machineId! }, data: { removedAt: null } })
      }
      // Platform mismatch on an empty sibling also scans cleanly.
      await db.devTicketPlacement.update({ where: { taskId: original.taskId },
        data: { pinnedMachineId: null, platform: 'macos' } })
      const platformEmpty = await inspect()
      assert.equal(platformEmpty.status, 'none')
      assert.equal(platformEmpty.incomplete, false)
    } finally {
      await db.devTicketPlacement.delete({ where: { taskId: original.taskId } })
    }
  } finally {
    host.threads.delete(stray.threadId)
  }
  await checkImportPeerRecoveryRecording(ctx, original, environmentId, () => inspect(), host, source)
  // An archived source whose latest queued turn was cancelled before starting is terminal for
  // import scanning (empty -> none; a peer copy still requires full importProof, and withdrawn
  // writers with an empty peer pass both dev_thread_read imports:true and inspectPreviousLaunch),
  // while active, mismatched, non-cancelled unstarted, or duplicate latest-run snapshots stay fail-closed.
  const prevStatus = source.status
  const prevLatest = source.latestRunId
  const prevRuns = source.recentRuns
  const prevItems = [...source.items]
  const missingRunCopy = add('d')
  host.threads.delete(missingRunCopy.threadId)
  let presentRunCopy: MockThread | null = null
  try {
    source.status = 'cancelled'
    source.latestRunId = 'cancelled-queue'
    source.recentRuns = [
      { runId: 'cancelled-queue', status: 'cancelled', startedAt: null },
      { runId: prevLatest!, status: 'completed', startedAt: updatedAt },
    ]
    const cancelledEmpty = await inspect()
    assert.equal(cancelledEmpty.status, 'none')
    assert.equal(cancelledEmpty.incomplete, false)
    // Live IE-63 state: withdrawn + released writer with empty peer clears imports:true and restart guard.
    const endedAt = new Date()
    await db.devTicketWriter.update({ where: { id: original.id },
      data: { withdrawnAt: endedAt, releasedAt: endedAt } })
    try {
      const endedEmpty = await inspect()
      assert.equal(endedEmpty.status, 'none')
      assert.equal(endedEmpty.incomplete, false)
      const [originRoute] = (await routes(original)).filter(r => r.environmentId === original.intent.environmentId)
      assert.ok(originRoute)
      const previous = await inspectPreviousLaunch(ctx, { workId: original.workId, taskId: original.taskId,
        branch: original.branch, route: originRoute, readRoutes: routes, connect })
      assert.ok(previous)
      await previous.guard()
    } finally {
      await db.devTicketWriter.update({ where: { id: original.id },
        data: { withdrawnAt: null, releasedAt: null } })
    }
    // Peer copy whose cancelled latestRunId is absent from source history stays fail-closed.
    host.threads.set(missingRunCopy.threadId, missingRunCopy)
    const missingProof = await inspect()
    assert.equal(missingProof.status, 'unavailable')
    assert.equal(missingProof.incomplete, true)
    host.threads.delete(missingRunCopy.threadId)
    // Peer copy with the cancelled run present in source history verifies cleanly.
    source.items = [...prevItems, { runId: 'cancelled-queue', type: 'user_message', text: 'cancelled follow-up',
      createdBy: 'agent', creationSource: 'mcp', updatedAt }]
    presentRunCopy = add('e')
    presentRunCopy.status = 'completed'
    presentRunCopy.recentRuns = undefined
    const cancelledVerified = await inspect()
    assert.equal(cancelledVerified.status, 'verified')
    host.threads.delete(presentRunCopy.threadId)
    source.items = [...prevItems]
    source.recentRuns = [
      { runId: 'cancelled-queue', status: 'cancelled', startedAt: null },
      { runId: prevLatest!, status: 'running', startedAt: updatedAt },
    ]
    const activeEarlier = await inspect()
    assert.equal(activeEarlier.status, 'unavailable')
    assert.equal(activeEarlier.incomplete, true)
    source.recentRuns = [{ runId: 'cancelled-queue', status: 'completed', startedAt: null }]
    assert.equal((await inspect()).status, 'unavailable')
    source.recentRuns = [
      { runId: 'cancelled-queue', status: 'cancelled', startedAt: null },
      { runId: 'cancelled-queue', status: 'cancelled', startedAt: null },
    ]
    assert.equal((await inspect()).status, 'unavailable')
    source.status = 'completed'
    source.recentRuns = [{ runId: 'cancelled-queue', status: 'cancelled', startedAt: null }]
    assert.equal((await inspect()).status, 'unavailable')
  } finally {
    host.threads.delete(missingRunCopy.threadId)
    if (presentRunCopy) host.threads.delete(presentRunCopy.threadId)
    source.items = prevItems
    source.status = prevStatus
    source.latestRunId = prevLatest
    source.recentRuns = prevRuns
  }
  const first = add('a')
  await db.devEnvironment.update({ where: { id: environmentId }, data: { remoteEnvironmentId: null } })
  const missingReg = await inspect()
  assert.equal(missingReg.status, 'unavailable')
  assert.deepEqual(missingReg.unavailableSources, [
    { environmentId, machineId: sibling.machineId, reason: 'registration_incomplete' },
  ])
  await db.devEnvironment.update({ where: { id: environmentId }, data: { remoteEnvironmentId: 't3-env-linux-b' } })
  first.items[1]!.text = 'pasted'
  const unverified = await inspect()
  assert.equal(unverified.status, 'unavailable')
  assert.deepEqual(unverified.unavailableSources, [
    { environmentId, machineId: sibling.machineId, reason: 'candidate_unverified' },
  ])
  first.items[1]!.text = 'first reply'
  first.pending = 1
  const pending = await inspect()
  assert.equal(pending.status, 'busy')
  assert.match(pending.notice, /sessionId.*importRef.*settleOnly:true/)
  const mixed = { importRef: pending.candidates[0]?.importRef, refresh: true }
  for (const extra of [{}, { importRef: 'wrong' }, mixed]) {
    await assert.rejects(runDevThread('dev_thread_recover', { sessionId, settleOnly: true, ...extra },
      ctx, connect, routes), /dev_thread_read.*imports:true.*importRef.*settleOnly:true/)
  }
  const withLimit = await runDevThread('dev_thread_read', { sessionId, imports: true,
    limit: 15, mergedEvidence: false }, ctx, connect, routes)
  assert.ok('candidates' in withLimit && withLimit.status === 'busy')
  for (const extra of [{ mergedEvidence: true }, { before: '2' }, { importRef: 'wrong' }, { limit: 101 }]) {
    await assert.rejects(runDevThread('dev_thread_read', { sessionId, imports: true, ...extra }, ctx, connect, routes))
  }
  assert.deepEqual(pending.candidates[0]?.questions, ['Run tests?'])
  assert.ok(!JSON.stringify(pending).includes('private'))
  assert.match(JSON.stringify(pending), /import result/)
  const resolver = ctx.mcpSecrets!.resolver
  const { client } = await connect(db, resolver, original.organizationId, original.intent.instanceId, null)
  const refresh = async (afterLog?: () => void) => {
    const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    await linkedThreadLog(db, client, link, { limit: 10 }, null)
    afterLog?.()
    await reconcileWithdrawnWriter(db, sessionId, resolver, connect, routes, undefined, encryption)
    return (await readWriter(db, sessionId))!
  }
  const busy = await refresh()
  assert.equal(busy.withdrawnAt, null, 'an archived source can have a verified busy native import')
  assert.ok(busy.intent.importWatch && !JSON.stringify(busy.intent.importWatch).includes(first.threadId))
  host.setOffline(true)
  const offlineInspect = await inspect()
  assert.equal(offlineInspect.status, 'unavailable')
  assert.equal(offlineInspect.incomplete, true)
  assert.deepEqual(offlineInspect.unavailableSources, [
    { environmentId, machineId: sibling.machineId, reason: 't3_unreachable' },
  ])
  assert.ok(offlineInspect.notice.includes(environmentId) && offlineInspect.notice.includes('t3_unreachable'))
  const offline = await refresh()
  assert.equal(offline.withdrawnAt, null, 'an outage cannot retire a known writer after a log refresh')
  assert.deepEqual(offline.intent.importWatch, busy.intent.importWatch)
  assert.deepEqual(Object.keys(offline.intent.importWatch!), [digest(['t3-env-linux-b', 'proj-b'])],
    'the watch key survives local re-registration of the same T3 environment and project')
  await db.agentTicketWork.update({ where: { id: original.workId }, data: { status: 'parked' } })
  assert.equal((await refresh()).withdrawnAt, null, 'parked work retains a known import')
  await db.agentTicketWork.update({ where: { id: original.workId }, data: { status: 'active' } })
  host.setOffline(false)
  first.items[1]!.text = 'unproven launch'
  assert.equal((await refresh()).withdrawnAt, null, 'a writable match with unverified history still holds')
  assert.equal((await inspect()).status, 'unavailable')
  first.items[1]!.text = 'first reply'
  host.threads.delete(first.threadId)
  const reopened = await refresh(() => { source.archived = source.settled = false })
  assert.equal(source.archived, false, 'a stale closed log cannot retire the reopened original')
  assert.equal((await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).state, 'idle')
  assert.equal(reopened.withdrawnAt, null)
  assert.equal(reopened.intent.importWatch, undefined, 'a complete, empty scan clears a reopened source')
  source.archived = source.settled = true
  host.threads.set(first.threadId, first)
  const reviewer = { ...first, threadId: 'reviewer', readOnly: true as const }
  host.threads.set(reviewer.threadId, reviewer)
  assert.equal((await inspect()).status, 'busy', 'a read-only reviewer may share the writer checkout')
  host.threads.delete(reviewer.threadId)
  const second = add('b')
  const path = second.worktreePath
  second.worktreePath = first.worktreePath
  assert.equal((await inspect()).status, 'unavailable')
  second.worktreePath = path
  const ambiguous = await inspect()
  assert.equal(ambiguous.status, 'ambiguous')
  assert.ok(!JSON.stringify(ambiguous).includes('import result'))
  assert.ok(ambiguous.candidates.every(item => !item.previouslyLinked))
  const { organizationId, teamId, projectId, taskId } = original
  const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  const origin = await db.devEnvironment.findUniqueOrThrow({ where: { id: link.environmentId } })
  const board = await db.board.findFirstOrThrow({ where: { organizationId, projectId, isDefault: true } })
  const parent = { threadId: source.threadId, environmentId: origin.remoteEnvironmentId! }
  const root = { ...parent, taskId, writerId: sessionId, projectId: source.projectId, source: 'writer',
    parent: null, settled: true, pr: null }
  const copy = { ...root, environmentId: 't3-env-linux-b', projectId: first.projectId, parent, settled: false }
  await backfillSessionHistory(db, { organizationId, teamId, projectId, boardId: board.id, observations: [
    root, { ...copy, threadId: first.threadId, source: 'import' },
    { ...copy, threadId: second.threadId, source: 'child' },
  ] }, true)
  assert.equal((await readWriter(db, sessionId))?.intent.importBinding, undefined)
  const labelled = await inspect()
  assert.equal(labelled.status, 'ambiguous', 'history gives no authority to choose a copy')
  assert.equal(labelled.candidates.find(c => c.threadId === first.threadId)?.previouslyLinked, true)
  assert.equal(labelled.candidates.find(c => c.threadId === second.threadId)?.previouslyLinked, false)
  const token = ambiguous.candidates.find(c => c.threadId === first.threadId)!.importRef
  assert.equal((await inspect(token)).status, 'busy')
  const relink = () => runDevThread('dev_thread_recover', { sessionId, importRef: token }, ctx, connect, routes)
  await assert.rejects(relink(), /Do not launch/)
  first.pending = 0
  const env = await db.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
  const tool = await db.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: env.instanceId } })
  const instance = await db.mcpServerInstance.findUniqueOrThrow({ where: { id: env.instanceId! } })
  const grant = (enabled: boolean) => setAgentToolPolicyForRegistryEntry(db, { enabled,
    actorUserId: instance.scopeId!, actorTeamId: original.teamId, agentId: original.agentId,
    organizationId: original.organizationId, toolRegistryEntryId: tool.id })
  await grant(false)
  const deniedGrant = await inspect()
  assert.equal(deniedGrant.status, 'unavailable')
  assert.deepEqual(deniedGrant.unavailableSources, [
    { environmentId, machineId: sibling.machineId, reason: 'grant_unavailable' },
  ])
  await assert.rejects(relink(), /Do not launch/)
  await grant(true)
  await assert.rejects(relink(), /Do not launch/)
  const sha = 'a'.repeat(40)
  const at = new Date()
  await db.devTicketWriter.update({ where: { id: sessionId }, data: { releasedAt: at, withdrawnAt: at,
    prNumber: 18, prHead: sha, feedbackState: { mergeWake: sha, settledMerge: sha, status: 'confirmed',
      snapshot: { head: sha, base: sha, state: 'merged', mergeCommit: sha, conflicts: 'clear', queue: 'clear',
        draft: false, discussion: {}, checks: {}, incomplete: [] } } } })
  const work = { id: original.workId }
  await db.agentTicketWork.update({ where: work, data: { lastPrState: 'MERGED',
    pullRequestUrl: writerPullRequestUrl({ ...original, prNumber: 18 }) } })
  const settle = () => settleTicketImport(db, sessionId, ctx.mcpSecrets!.resolver, encryption, connect, routes)
  assert.equal(await settle(), false, 'ambiguous copies')
  assert.equal((await readWriter(db, sessionId))?.intent.importBinding, undefined)
  const where = { id: original.taskId }
  const { status } = await db.task.findUniqueOrThrow({ where })
  await db.task.update({ where, data: { status: 'review' } })
  const check = () => checkTicketSession(db, original)
  assert.equal(await checkTicketSession(db, { ...original, taskId: original.workId }), '')
  assert.equal(await check(), '', 'no evidence for a unique import')
  host.threads.delete(second.threadId)
  const different = writerPullRequestUrl({ ...original, prNumber: 42 })
  first.pullRequests = [{ url: different, state: null }]
  assert.equal(await settle(), false, 'unknown state of a different PR blocks automatic settlement')
  assert.match(await check(), /import receipt/)
  first.pullRequests = [{ url: different, state: 'open' }]
  first.pending = 1
  assert.equal(await settle(), false)
  assert.match(await check(), /import receipt/, 'unpinned busy copy')
  const legacyCopy = (await readWriter(db, sessionId))!.intent
  assert.match(legacyCopy.importBinding!, /^[0-9a-f]{64}$/)
  assert.equal(legacyCopy.importToken, undefined, 'a historical association is not a decision')
  assert.equal(legacyCopy.importAttempt, undefined)
  const inventory = await ticketReferences(ctx, { references: true })
  assert.ok(inventory.sessions.some(s => s.sessionId === sessionId && s.checkImports))
  assert.ok(!JSON.stringify(inventory).includes(first.threadId))
  assert.ok((await inspect()).candidates.some(c => c.threadId === first.threadId && c.previouslyLinked))
  const reminder = await db.agentReminder.create({ data: { agentId: original.agentId, workId: original.workId,
    threadId: ctx.run.threadId, note: 'Check delivery', dueAt: at, firedAt: at, status: 'fired' } })
  const wake = await describeWakeEvent(db, { organizationId: original.organizationId, projectId: original.projectId,
    taskId: original.taskId, at, reason: 'reminder', source: { kind: 'reminder', reminderId: reminder.id },
    untrusted: false, machineLess: false })
  assert.match(wake.text, /import receipt/)
  await db.$executeRaw`UPDATE dev_ticket_writers SET intent = intent ||
    jsonb_build_object('unsettledImportAt', '2000-01-01T00:00:00.000Z') WHERE id = ${sessionId}::uuid`
  assert.equal(await check(), '', 'expired observation')
  first.pending = 0
  first.pullRequests = []
  host.threads.set(second.threadId, second)
  const observation = await inspect()
  const chosen = observation.candidates.find(c => c.threadId === first.threadId)!
  assert.equal(chosen.previouslyLinked, true)
  assert.equal(observation.candidates.find(c => c.threadId === second.threadId)?.previouslyLinked, false)
  assert.ok(!JSON.stringify(observation).includes(legacyCopy.importBinding!))
  assert.match(chosen.importRef, /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/)
  const modelOutput = (value: unknown) => redactDetectedSecrets(truncateToolResult(JSON.stringify(value)))
  const visible = JSON.parse(modelOutput(observation)) as typeof observation
  const fromTool = visible.candidates.find(c => c.importRef === chosen.importRef)
  assert.ok(fromTool, 'the exact identifier must survive both tool and model redaction')
  const pinned = await runDevThread('dev_thread_recover', replay('dev_thread_recover',
    { sessionId, importRef: fromTool.importRef }),
    ctx, connect, routes)
  assert.ok('readOnly' in pinned && pinned.readOnly)
  const stored = (await readWriter(db, sessionId))?.intent.importToken
  assert.ok(stored && /^[a-f0-9]{64}$/.test(stored))
  assert.throws(() => replay('dev_thread_recover', { sessionId, importToken: chosen.importRef, settleOnly: true }),
    /RESPONSES_CONTINUATION_REDACTION_REQUIRED/)
  assert.ok(!JSON.stringify(observation).includes(stored), 'the internal fingerprint stays on the server')
  assert.ok(!modelOutput({ importToken: '0123456789abcdef'.repeat(4) }).includes('0123456789abcdef'.repeat(4)))
  const legacy = await runDevThread('dev_thread_read', { sessionId, imports: true, importToken: stored },
    ctx, connect, routes)
  assert.ok('candidates' in legacy && legacy.status === 'verified', 'existing pins remain valid across rollout')
  await assert.rejects(runDevThread('dev_thread_recover', { sessionId, importRef: chosen.importRef,
    importToken: stored, settleOnly: true }, ctx, connect, routes), /current importRef/)
  assert.equal((await readWriter(db, sessionId))?.sessionId, source.threadId)
  first.pending = 2
  assert.equal(await settle(), false)
  assert.match(await check(), /import receipt/)
  first.pending = 0
  first.background = true
  assert.equal(await settle(), false)
  first.background = false
  first.items.push({ type: 'user_message', runId: 'later', text: 'withheld private input' },
    { type: 'assistant_message', runId: 'later', text: 'withheld private reply' })
  first.latestRunId = 'later'
  // A private input copied from the source must hide the continuation without blocking cleanup.
  source.items.push({ type: 'user_message', runId: 'private-origin', text: 'private source input' })
  first.items.splice(2, 0, { type: 'user_message', runId: null,
    text: 'private source input', creationSource: 'server' })
  const selected = (await inspect()).candidates.find(c => c.threadId === first.threadId)!
  assert.notEqual(selected.importRef, chosen.importRef, 'a changed turn has a new public identifier')
  const hidden = await inspect(selected.importRef)
  assert.doesNotMatch(JSON.stringify(hidden), /private source input|import result|withheld private/)
  assert.equal(hidden.candidates.find(c => c.threadId === first.threadId)?.withheld, true)
  const cleanup = (importRef: string) => runDevThread('dev_thread_recover',
    replay('dev_thread_recover', { sessionId, importRef, settleOnly: true }), ctx, connect, routes)
  await assert.rejects(cleanup(chosen.importRef), /Do not launch/)
  await runDevThread('dev_thread_recover', { sessionId, importRef: selected.importRef }, ctx, connect, routes)
  assert.equal(await settle(), false, 'read-only pin cannot settle a private follow-up')
  assert.ok(!JSON.stringify(await inspect(selected.importRef)).includes('withheld private'))
  first.pullRequests = [{ url: writerPullRequestUrl({ ...original, prNumber: 18 }), state: 'open' }]
  await assert.rejects(cleanup(selected.importRef), /linked pull requests/)
  first.pullRequests = []
  const visibleSelection = JSON.parse(modelOutput(selected)) as typeof selected
  assert.equal(visibleSelection.importRef, selected.importRef)
  const requested = await cleanup(visibleSelection.importRef)
  assert.ok('cleanupRequested' in requested && requested.cleanupRequested)
  assert.ok(!JSON.stringify(await inspect(selected.importRef)).includes('withheld private'))
  first.pending = 1
  assert.equal(await settle(), false, 'a pending card blocks selected cleanup')
  first.pending = 0
  first.loseSettle = true
  assert.equal(await settle(), true)
  assert.equal(await check(), '')
  await db.task.update({ where, data: { status } })
  assert.equal((await inspect(selected.importRef)).status, 'settled')
  const remaining = await inspect()
  assert.ok(remaining.candidates.some(c => c.threadId === second.threadId && !c.settled),
    'one receipt must not hide another verified copy')
  assert.equal(first.settled, true)
  assert.equal(second.settled, false)
  await db.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'importSettlement' WHERE id = ${sessionId}::uuid`
  first.pullRequests = [{ url: different, state: null }]
  assert.equal(await settle(), true, 'read back lost settle response even when PR links changed')
  first.settled = false
  assert.equal(await settle(), false)
  assert.deepEqual(host.calls.filter(c => c.tool === 't3_thread_organize').map(c => c.args.action), ['settle'])
  assert.ok(!host.calls.some(c => ['t3_thread_interrupt', 't3_thread_launch'].includes(c.tool) || c.args.action === 'respond'))
  host.threads.clear()
  source.archived = source.settled = false
  source.items = saved
  await db.devTicketWriter.update({ where: { id: sessionId }, data: { withdrawnAt: null, releasedAt: null,
    prNumber: null, prHead: null, feedbackState: Prisma.DbNull, intent: original.intent as unknown as object } })
  await db.agentTicketWork.update({ where: work, data: { lastPrState: null, pullRequestUrl: null } })
}
