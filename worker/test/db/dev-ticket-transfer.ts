import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setAgentToolPolicyForRegistryEntry, ticketLaunchGrants, type devT3Connection } from '@nessie/mcp-manage'
import type { Prisma } from '@prisma/client'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { ticketPeerRegistration } from '../../src/run/dev-ticket-import.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import type { Request } from '../../src/run/dev-ticket-pull-request.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import {
  currentWorkspace, endedWriter, pullRequestMarker, readableEndedSession, readWriter,
} from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { checkStockLaunchRecovery } from './dev-ticket-stock-recovery.js'
import { replay } from './dev-ticket-imports.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'
import type { createMockHost } from './dev-ticket-migration-host.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'

type Host = ReturnType<typeof createMockHost>
type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>
type Inspection = { incomplete: boolean; transfers: { transferRef: string; confirmed: boolean }[] }

// Exercise a real rebind, not two independent writer rows or a native import.
// Older transfers have no departure receipt. Neither path may use a branch
// name, a shared status reference or a stale turn as permission to settle.
export async function checkTransferSources(base: Ctx, seed: Seed, a: Host, b: Host, connect: typeof devT3Connection,
  routes: WorkspaceReader, first: string, next: string, choiceId: (id: string, provider: string) => string) {
  const { prisma: db } = base
  const peerEnv = await db.devEnvironment.findUniqueOrThrow({ where: { id: next } })
  const run = async (scenario: 'departure' | 'legacy' | 'legacy-archive' | 'return' | 'repeat') => {
    const legacy = scenario === 'legacy' || scenario === 'legacy-archive'
    const { organizationId, projectId, agentId, triggerId } = seed
    const task = await newTask(db, seed)
    await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, status: 'in_progress' } })
    const thread = await db.thread.create({ data: { channelId: seed.channelId, agentId } })
    const work = await db.agentTicketWork.create({ data: { organizationId, agentId, projectId, taskId: task.id,
      threadId: thread.id, status: 'active', triggerId, startedByUserId: seed.editorId } })
    const ctx = ticketWorkToolContext(db, seed, work)
    ctx.run.id = (await db.run.create({ data: { agentId, threadId: thread.id, status: 'running',
      ticketWorkId: work.id, triggerId } })).id
    ctx.executorCommandEncryptionSecret = base.executorCommandEncryptionSecret
    ctx.mcpSecrets = base.mcpSecrets
    ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start', 'dev_thread_move', 'dev_thread_organize'])
    const start = await runDevThread('dev_thread_start', { taskId: task.id, environmentId: first,
      t3ProjectId: 'proj-a', requestKey: randomUUID(), title: 'Transfer check', message: 'Implement this ticket.',
      role: 'implementer', workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium' },
      selectionReason: 'Start on the first Computer.' }, ctx, connect, routes)
    assert.ok('sessionId' in start && typeof start.sessionId === 'string')
    const sessionId = start.sessionId
    const original = (await readWriter(db, sessionId))!
    if (scenario === 'legacy') {
      // Both endpoints are valid for this team. Only a separate transfer
      // may cross owners. The same peer cannot inherit a native transcript.
      const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
      const route = (await routes(seed)).find(r => r.environmentId === first)!
      const deps = { db, writer: original, link, route, readRoutes: routes, resolver: ctx.mcpSecrets!.resolver,
        connect, encryption: ctx.executorCommandEncryptionSecret!, triggerId, ownerUserId: null }
      const peer = { id: next, instanceId: peerEnv.instanceId!, machineId: peerEnv.machineId!,
        remoteEnvironmentId: peerEnv.remoteEnvironmentId! }
      assert.ok(await ticketPeerRegistration(db, deps, peer, 'ticket-transfer'))
      assert.equal(await ticketPeerRegistration(db, deps, peer, 'native-import'), undefined)
    }
    const source = a.threads.get(original.sessionId!)!
    source.status = 'completed'
    source.activeRunId = null
    source.observedUpdate = new Date().toISOString()
    source.items.unshift({ type: 'user_message', createdBy: 'agent', creationSource: 'mcp',
      runId: source.latestRunId, text: 'private source launch' })
    await runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(),
      message: 'Finish the original turn.' }, ctx, connect, routes)
    // Keep the original first in the stable request ordering so a sibling
    // cannot mask a bad result for the first source.
    const requestKey = '00000000-0000-4000-8000-000000000001'
    const move = { sessionId, requestKey, environmentId: next, t3ProjectId: 'proj-b',
      modelSelection: { choiceId: choiceId(next, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
      selectionReason: 'Move the next turn to the second Computer.' }
    const moved = await runDevThread('dev_thread_move', move, ctx, connect, routes)
    assert.deepEqual(await runDevThread('dev_thread_move', move, ctx, connect, routes), moved)
    assert.ok(source.archived && !('departure' in moved))
    const where = { writerId_requestKey: { writerId: sessionId, requestKey } }
    const receipt = (await db.devTicketTurn.findUniqueOrThrow({ where })).receipt as Prisma.JsonObject
    assert.ok(receipt.departure)
    if (legacy) {
      if (scenario === 'legacy') delete receipt.departure
      else receipt.departure = null
      await db.devTicketTurn.update({ where, data: { receipt } })
      if (scenario === 'legacy') {
        // No Computer heartbeat recorded the session before the move.
        const removed = await db.devUsageThread.deleteMany({ where: {
          taskId: task.id, environmentId: first, threadId: source.threadId,
        } })
        assert.equal(removed.count, 1)
        source.archived = false
      }
    }
    const current = async (host: Host) => host.threads.get((await readWriter(db, sessionId))!.sessionId!)!
    const toolMove = (args: object) => runDevThread('dev_thread_move', args, ctx, connect, routes)
    const arrive = async (from: Host, to: Host, back: boolean) => {
      const origin = await current(from)
      Object.assign(origin, { observedUpdate: new Date().toISOString(), status: 'completed', activeRunId: null })
      await toolMove(back ? { ...move, requestKey: randomUUID(), environmentId: first, t3ProjectId: 'proj-a',
        modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'high' } }
        : { ...move, requestKey: randomUUID() })
      assert.equal(origin.archived, true)
      return current(to)
    }
    const roundTrip = scenario === 'return' || scenario === 'repeat'
    let dest = await current(b)
    const intermediate = dest
    if (roundTrip) dest = await arrive(b, a, true)
    if (scenario === 'repeat') {
      // A second departure from A, with two old A sources left visible.
      const other = dest
      dest = await arrive(a, b, false)
      source.archived = false
      other.archived = false
    }
    const writer = (await readWriter(db, sessionId))!
    // A direct ticket send predating audience capture still has an
    // unambiguous last-turn receipt. It cannot expose that turn's contents.
    if (!legacy) await db.devTicketTurn.updateMany({
      where: { writerId: sessionId, runId: source.latestRunId! }, data: { receipt: { resumeFollowUp: true } },
    })
    if (legacy) {
      const grants = await ticketLaunchGrants(db, writer, writer.intent.instanceId)
      assert.ok(grants)
      await db.$executeRaw`UPDATE dev_ticket_writers SET intent = jsonb_set(intent,
        '{grant}', to_jsonb(${grants.revision}::text)) WHERE id = ${writer.id}::uuid`
    }
    const sha = 'a'.repeat(40)
    const tip = 'b'.repeat(40)
    const repo = { id: 4201, full_name: 'acme/app' }
    const url = writerPullRequestUrl({ ...writer, prNumber: 42 })
    let open = false
    const host: Request = async (path, post) => {
      assert.equal(post, undefined)
      if (path === '/user') return { login: 'ticket-bot' }
      const rest = path.slice('/repositories/4201'.length)
      if (!rest) return repo
      if (rest.startsWith('/pulls?')) {
        return open ? [{ number: 43, state: 'open', head: { repo, ref: writer.branch, sha } }] : []
      }
      if (rest === '/branches/main') return { name: 'main', commit: { sha: tip } }
      if (rest === '/compare/' + sha + '...' + tip + '?per_page=1') {
        return { status: 'ahead', base_commit: { sha }, merge_base_commit: { sha } }
      }
      assert.equal(rest, '/pulls/42')
      return { number: 42, html_url: url, user: { login: 'ticket-bot' }, body: pullRequestMarker(writer),
        state: 'closed', merged: true, merge_commit_sha: sha, base: { repo, ref: 'main', sha: tip },
        head: { repo, ref: writer.branch, sha }, updated_at: new Date().toISOString() }
    }
    const tool = (name: string, input: object) => runDevThread(name, input, ctx, connect, routes, async () => host)
    const inspect = async () => await tool('dev_thread_read', { sessionId, transfers: true }) as Inspection
    const settle = (transferRef: string) => tool('dev_thread_organize', replay('dev_thread_organize',
      { sessionId, retire: true, action: 'settle', transferRef }))
    const hint = () => checkTicketSession(db, { organizationId, agentId, projectId, taskId: task.id, workId: work.id })
    const actions = () => a.calls.filter(c => c.tool === 't3_thread_organize' && c.args.threadId === source.threadId)
      .map(c => c.args.action)
    const before = actions().length
    assert.equal((await inspect()).incomplete, true, 'the destination is still active')
    assert.doesNotMatch(await hint(), /transfer source/)
    assert.doesNotMatch(JSON.stringify(await tool('dev_thread_read', { references: true })), /"checkTransfers":true/)
    await assert.rejects(settle(randomUUID()))
    await assert.rejects(tool('dev_thread_read', { sessionId, transfers: true, imports: true }))
    await assert.rejects(tool('dev_thread_organize', { sessionId, transferRef: 'invalid', action: 'settle' }))
    const at = new Date()
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    await db.agentTicketWork.update({ where: { id: work.id }, data: { lastPrState: 'MERGED', pullRequestUrl: url } })
    await db.devTicketWriter.update({ where: { id: sessionId }, data: { releasedAt: at, withdrawnAt: at,
      prNumber: 42, prHead: sha, feedbackState: { mergeWake: sha, settledMerge: sha, status: 'confirmed',
        snapshot: { head: sha, base: sha, state: 'merged', mergeCommit: sha, conflicts: 'clear', queue: 'clear',
          draft: false, discussion: {}, checks: {}, incomplete: [] } } } })
    await db.devThreadLink.update({ where: { id: sessionId }, data: { fencedAt: at, state: 'closed' } })
    assert.equal((await inspect()).incomplete, true, 'trust neither a stale receipt nor a busy destination')
    Object.assign(dest, { status: 'completed', activeRunId: null, settled: true, archived: true })
    assert.match(await hint(), /transfer source/)
    const refs = await tool('dev_thread_read', { references: true })
    assert.match(JSON.stringify(refs), /"checkTransfers":true/)
    // A destination pin controls new work only. It must not prevent the
    // old Computer from settling a finished session.
    await db.devTicketPlacement.create({ data: { taskId: task.id, setByUserId: seed.editorId,
      pinnedMachineId: writer.machineId, platform: scenario === 'return' ? 'macos' : 'linux' } })
    const firstRead = await inspect()
    assert.equal(firstRead.incomplete, false)
    assert.doesNotMatch(JSON.stringify(firstRead), /private source|thread-|credential|environmentId/)
    if (roundTrip) {
      const count = scenario === 'repeat' ? 3 : 2
      assert.equal(firstRead.transfers.length, count)
      const duplicate = { ...source, threadId: 'foreign', worktreePath: '/wt/foreign', archived: false }
      a.threads.set(duplicate.threadId, duplicate)
      const originalRef = firstRead.transfers[0]!.transferRef
      const refuseFamily = async () => {
        const blocked = await inspect()
        assert.equal(blocked.incomplete, true)
        assert.deepEqual(blocked.transfers, [])
        await assert.rejects(settle(originalRef))
        assert.equal(actions().length, before)
      }
      await refuseFamily()
      a.threads.delete(duplicate.threadId)
      b.threads.set('foreign', { ...duplicate, projectId: intermediate.projectId })
      await refuseFamily()
      b.threads.delete('foreign')
      b.setOffline(true)
      try { await refuseFamily() } finally { b.setOffline(false) }
      intermediate.queued = true
      await refuseFamily()
      intermediate.queued = false
      intermediate.pullRequests = [{ url: url.replace('/42', '/43'), state: null }]
      await refuseFamily()
      delete intermediate.pullRequests
      for (let i = 0; i < count; i++) {
        const scan = await inspect()
        assert.equal(scan.incomplete, false)
        assert.equal(scan.transfers.filter(t => t.confirmed).length, i)
        const pending = scan.transfers.find(t => !t.confirmed)!.transferRef
        if (scenario === 'repeat' && i === 1) {
          assert.ok(source.settled && !source.archived)
          source.settled = false
          assert.deepEqual((await inspect()).transfers, [])
          for (const sibling of scan.transfers.filter(t => !t.confirmed)) await assert.rejects(settle(sibling.transferRef))
          assert.equal(intermediate.settled, false)
          source.settled = true
        }
        await settle(pending)
      }
      assert.equal((await inspect()).transfers.filter(t => t.confirmed).length, count)
      assert.equal(source.settled, true)
      assert.equal(source.archived, scenario === 'return')
      assert.deepEqual(actions().slice(before), scenario === 'return' ? ['unarchive', 'settle', 'archive'] : ['settle'])
      assert.equal(intermediate.settled, true)
      assert.doesNotMatch(await hint(), /transfer source/)
      return
    }
    if (legacy) {
      assert.ok(a.calls.some(c => c.tool === 't3_thread_read' && c.args.threadId === source.threadId
        && c.args.view === 'messages' && c.args.afterPosition === -1 && c.args.limit === 1))
      if (scenario === 'legacy') {
        source.archived = true
        assert.equal((await inspect()).incomplete, true, 'a missing usage row cannot identify a hidden archive')
        source.archived = false
      }
    }
    const stale = firstRead.transfers[0]!.transferRef
    source.observedUpdate = new Date(Date.now() + 10_000).toISOString()
    await assert.rejects(settle(stale))
    const ref = (await inspect()).transfers[0]!.transferRef
    for (const page of [source, dest]) {
      page.omitRuns = true
      await assert.rejects(settle(ref))
      page.omitRuns = false
    }
    if (!legacy) {
      const decision = { agentId, runId: ctx.run.id, at: at.toISOString() }
      const pr = { sourceId: 'git', connectionId: 'c', epochId: 'e', repositoryId: 4201, pullNumber: 42,
        target: 'main', head: sha }
      for (const deliveryReceipt of [
        { hold: decision }, { consent: { id: randomUUID() } },
        { approval: { ...pr, ...decision, reviewerSessionId: sessionId, turn: 1, reviewEventId: 'e' } },
        { merge: { ...pr, mergeCommit: sha, mergedAt: decision.at, mergedByGitHubId: 1 } },
        { deliveryPolicy: { versionId: 'v', provider: 'codex', model: 'gpt-5' } },
      ]) {
        await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt } })
        await assert.rejects(settle(ref))
      }
      await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: {} } })
      await withPausedGoal(db, work.id, async () => { await assert.rejects(settle(ref)) })
      await db.executor.update({ where: { id: original.machineId }, data: { devPausedAt: at } })
      try { await assert.rejects(settle(ref)) } finally {
        await db.executor.update({ where: { id: original.machineId }, data: { devPausedAt: null } })
      }
      await db.executor.update({ where: { id: original.machineId }, data: { ownerPausedAt: at } })
      try { await assert.rejects(settle(ref)) } finally {
        await db.executor.update({ where: { id: original.machineId }, data: { ownerPausedAt: null } })
      }
      await assert.rejects(runDevThread('dev_thread_organize',
        { sessionId, retire: true, action: 'settle', transferRef: ref },
        { ...ctx, agentId: randomUUID() }, connect, routes, async () => host))
      ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start'])
      await assert.rejects(settle(ref))
      ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start', 'dev_thread_move', 'dev_thread_organize'])
    }
    source.queued = true
    await assert.rejects(settle(ref))
    source.queued = false
    const oldRun = source.latestRunId
    source.latestRunId = 'owner-resumed'
    assert.equal((await inspect()).incomplete, true)
    await assert.rejects(settle(ref))
    source.latestRunId = oldRun
    if (legacy) {
      source.items[0]!.createdBy = 'user'
      await assert.rejects(settle(ref))
      source.items[0]!.createdBy = 'agent'
    }
    open = true
    await assert.rejects(settle(ref))
    open = false
    a.setOffline(true)
    await assert.rejects(settle(ref))
    a.setOffline(false)
    assert.equal(actions().length, before)
    if (!legacy) {
      if (scenario === 'departure') {
        source.dropAction = 'unarchive'
        await assert.rejects(settle(ref), /may still have gone through/)
        delete source.dropAction
        assert.equal(source.archived, true)
        assert.equal((await inspect()).incomplete, true)
        await assert.rejects(settle(ref), /reversed/)
        source.archived = false
      } else {
        source.disconnectAfter = 'unarchive'
        await assert.rejects(settle(ref))
        delete source.disconnectAfter
        a.setOffline(false)
        assert.equal(source.archived, false)
      }
      source.loseSettle = 'disconnect'
      await assert.rejects(settle((await inspect()).transfers[0]!.transferRef))
      delete source.loseSettle
      a.setOffline(false)
      assert.equal(source.settled, true)
      source.disconnectAfter = 'archive'
      await assert.rejects(settle((await inspect()).transfers[0]!.transferRef))
      delete source.disconnectAfter
      a.setOffline(false)
      assert.equal(source.archived, true)
    }
    const nextRef = (await inspect()).transfers[0]!.transferRef
    await settle(nextRef)
    const visible = scenario === 'legacy'
    assert.deepEqual(actions().slice(before), visible ? ['settle'] : ['unarchive', 'settle', 'archive'])
    assert.equal(source.archived, !visible)
    assert.ok(source.settled && dest.settled && dest.archived)
    const checked = await inspect()
    assert.equal(checked.transfers[0]!.confirmed, true)
    assert.doesNotMatch(await hint(), /transfer source/)
    const again = checked.transfers[0]!.transferRef
    await settle(again)
    source.settled = false
    await assert.rejects(settle(again))
    assert.equal((await inspect()).incomplete, true, 'never undo a deliberate reopening')
    assert.equal(actions().length, before + (visible ? 1 : 3))
    source.settled = true
  }
  await run('departure')
  await run('return')
  await run('legacy-archive')
  // Two people lend their Computers to the same selected team and agent.
  // The destination owner has a distinct signed endpoint and grant.
  const member = { userId: seed.outsiderId, teamId: seed.teamId }
  const change = async (userId: string) => db.$transaction([
    db.mcpServerInstance.update({ where: { id: peerEnv.instanceId! }, data: { scopeId: userId, installedBy: userId } }),
    db.executor.update({ where: { id: peerEnv.machineId! }, data: { pairingOwnerUserId: userId } }),
  ])
  const added = await db.teamMember.createMany({ data: [member], skipDuplicates: true })
  try {
    await change(seed.outsiderId)
    await run('legacy')
    await run('repeat')
  } finally {
    await change(seed.editorId)
    if (added.count) await db.teamMember.deleteMany({ where: member })
  }
  await checkGrantRotationRestart(base, seed, a, b, connect, routes, first, choiceId)
}

async function checkGrantRotationRestart(base: Ctx, seed: Seed, a: Host, b: Host, connect: typeof devT3Connection,
  routes: WorkspaceReader, first: string, choiceId: (id: string, provider: string) => string) {
  const { prisma: db } = base
  const { organizationId, projectId, agentId, triggerId } = seed
  const task = await newTask(db, seed)
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, status: 'in_progress' } })
  const thread = await db.thread.create({ data: { channelId: seed.channelId, agentId } })
  const work = await db.agentTicketWork.create({ data: { organizationId, projectId, taskId: task.id,
    agentId, threadId: thread.id, status: 'active', triggerId, startedByUserId: seed.editorId } })
  const ctx = ticketWorkToolContext(db, seed, work)
  ctx.run.id = (await db.run.create({ data: { agentId, threadId: thread.id, status: 'running',
    ticketWorkId: work.id, triggerId } })).id
  ctx.executorCommandEncryptionSecret = base.executorCommandEncryptionSecret
  ctx.mcpSecrets = base.mcpSecrets
  ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start'])
  const startOnFirst = (requestKey = randomUUID()) => runDevThread('dev_thread_start', {
    taskId: task.id, environmentId: first, t3ProjectId: 'proj-a', requestKey,
    title: 'Grant rotation check', message: 'Implement this ticket.', role: 'implementer',
    workspaceStrategy: { type: 'worktree' },
    modelSelection: { choiceId: choiceId(first, 'codex'), model: 'gpt-5', effort: 'medium' },
    selectionReason: 'Start on the first Computer.',
  }, ctx, connect, routes)
  const started = await startOnFirst()
  assert.ok('sessionId' in started && typeof started.sessionId === 'string')
  const firstId = started.sessionId
  const original = (await readWriter(db, firstId))!
  const source = a.threads.get(original.sessionId!)!
  source.status = 'completed'
  source.activeRunId = null
  const trigger = await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId }, select: { config: true } })
  const savedConfig = trigger.config
  const firstLink = await db.devThreadLink.findUniqueOrThrow({ where: { id: firstId } })
  const entry = await db.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: original.intent.instanceId } })
  const setGrant = (enabled: boolean) => setAgentToolPolicyForRegistryEntry(db, {
    actorUserId: seed.editorId, actorTeamId: seed.teamId, agentId, organizationId,
    toolRegistryEntryId: entry.id, enabled,
  })
  let replacementId: string | undefined
  try {
    // Rotate trigger authority (e.g. pickup/end rule change) so the running writer is withdrawn and released.
    await db.agentTrigger.update({ where: { id: triggerId }, data: {
      config: { ...(savedConfig as Record<string, unknown>), endOn: [{ category: 'done' }] } as Prisma.InputJsonValue,
    } })
    await db.devTicketWriter.update({ where: { id: firstId }, data: { withdrawnAt: new Date() } })
    const unreleased = (await readWriter(db, firstId))!
    // Unreleased writers never qualify for grant rotation.
    await assert.rejects(endedWriter(db, unreleased, firstLink, { allowGrantRotation: true }), /grant changed/)
    await assert.rejects(currentWorkspace(db, unreleased, firstLink, routes, { allowGrantRotation: true }),
      /grant changed/)
    await reconcileWithdrawnWriter(db, firstId, ctx.mcpSecrets!.resolver, connect, routes, undefined,
      ctx.executorCommandEncryptionSecret!)
    const released = (await readWriter(db, firstId))!
    assert.ok(released.withdrawnAt && released.releasedAt && source.archived)
    // Reading the retired session stays restricted to its original grant and guides replacement.
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: firstId }, ctx, connect, routes),
      /grant changed.*dev_thread_start/)
    assert.equal(await readableEndedSession(db, { workId: work.id, taskId: task.id, teamId: seed.teamId, agentId }),
      undefined)
    // An active copy or offline sibling still blocks launch with non-circular human-recovery guidance.
    const strayCopyId = 'thread:import:' + 'f'.repeat(32)
    b.threads.set(strayCopyId, { ...source, threadId: strayCopyId, projectId: 'proj-b', archived: false,
      settled: false, worktreePath: '/wt/stray', latestRunId: 'stray-run' })
    try {
      await assert.rejects(startOnFirst(), /finish or archive the copy in T3 Code.*Do not launch another writer/)
    } finally {
      b.threads.delete(strayCopyId)
    }
    // Disabling the trigger or revoking the tool grant still fails closed on the relaxed helpers.
    await db.agentTrigger.update({ where: { id: triggerId }, data: { enabled: false } })
    await assert.rejects(endedWriter(db, released, firstLink, { allowGrantRotation: true }), /revoked/)
    await assert.rejects(currentWorkspace(db, released, firstLink, routes, { allowGrantRotation: true }), /revoked/)
    await db.agentTrigger.update({ where: { id: triggerId }, data: { enabled: true } })
    await setGrant(false)
    await assert.rejects(endedWriter(db, released, firstLink, { allowGrantRotation: true }), /revoked/)
    await assert.rejects(currentWorkspace(db, released, firstLink, routes, { allowGrantRotation: true }), /revoked/)
    await setGrant(true)
    // With current authority active and no stray import, dev_thread_start succeeds under the rotated grant.
    const replaced = await startOnFirst()
    assert.ok('sessionId' in replaced && typeof replaced.sessionId === 'string' && replaced.sessionId !== firstId)
    replacementId = replaced.sessionId
    const fresh = (await readWriter(db, replacementId))!
    assert.notEqual(fresh.intent.grant, original.intent.grant)
    assert.equal(fresh.withdrawnAt, null)
  } finally {
    if (replacementId) {
      const fresh = await readWriter(db, replacementId)
      if (fresh?.sessionId) {
        const t = a.threads.get(fresh.sessionId)
        if (t) { t.archived = true; t.status = 'completed'; t.activeRunId = null }
      }
      await db.devTicketWriter.update({ where: { id: replacementId },
        data: { withdrawnAt: new Date(), releasedAt: new Date() } })
      await db.devThreadLink.update({ where: { id: replacementId },
        data: { state: 'closed', fencedAt: new Date() } })
    }
    await setGrant(true)
    await db.agentTrigger.update({ where: { id: triggerId }, data: { config: savedConfig as Prisma.InputJsonValue,
      enabled: true } })
  }
  await checkStockLaunchRecovery(base, seed, a, b, connect, routes, first, next, choiceId)
}
