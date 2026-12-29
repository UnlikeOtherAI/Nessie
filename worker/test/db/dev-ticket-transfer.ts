import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { devT3Connection } from '@nessie/mcp-manage'
import type { Prisma } from '@prisma/client'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import type { Request } from '../../src/run/dev-ticket-pull-request.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { replay } from './dev-ticket-imports.js'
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
  for (const legacy of [false, true]) {
    const { prisma: db } = base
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
    const source = a.threads.get(original.sessionId!)!
    source.status = 'completed'
    source.activeRunId = null
    source.observedUpdate = new Date().toISOString()
    source.items.unshift({ type: 'user_message', createdBy: 'agent', creationSource: 'mcp',
      runId: source.latestRunId, text: 'private source launch' })
    await runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(),
      message: 'Finish the original turn.' }, ctx, connect, routes)
    const requestKey = randomUUID()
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
      delete receipt.departure
      await db.devTicketTurn.update({ where, data: { receipt } })
      // The earlier Computer sometimes remained visible after a failed archive.
      source.archived = false
    }
    const writer = (await readWriter(db, sessionId))!
    const dest = b.threads.get(writer.sessionId!)!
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
    const firstRead = await inspect()
    assert.equal(firstRead.incomplete, false)
    assert.doesNotMatch(JSON.stringify(firstRead), /private source|thread-|credential|environmentId/)
    const stale = firstRead.transfers[0]!.transferRef
    source.observedUpdate = new Date(Date.now() + 10_000).toISOString()
    await assert.rejects(settle(stale))
    const ref = (await inspect()).transfers[0]!.transferRef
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
      source.disconnectAfter = 'unarchive'
      await assert.rejects(settle(ref))
      delete source.disconnectAfter
      a.setOffline(false)
      assert.equal(source.archived, false)
    }
    const nextRef = (await inspect()).transfers[0]!.transferRef
    await settle(nextRef)
    assert.deepEqual(actions().slice(before), legacy ? ['settle'] : ['unarchive', 'settle', 'archive'])
    assert.equal(source.archived, !legacy)
    assert.ok(source.settled && dest.settled && dest.archived)
    const checked = await inspect()
    assert.equal(checked.transfers[0]!.confirmed, true)
    assert.doesNotMatch(await hint(), /transfer source/)
    const again = checked.transfers[0]!.transferRef
    await settle(again)
    source.settled = false
    await assert.rejects(settle(again))
    assert.equal((await inspect()).incomplete, true, 'never undo a deliberate reopening')
    assert.equal(actions().length, before + (legacy ? 1 : 3))
    source.settled = true
  }
}
