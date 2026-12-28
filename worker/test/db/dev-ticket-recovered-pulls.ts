import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { redactDetectedSecrets } from '@nessie/schemas'
import type { devT3Connection } from '@nessie/mcp-manage'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { canRecordMerge } from '../../src/run/dev-ticket-record-merge.js'
import { truncateToolResult } from '../../src/run/tool-util.js'
import { replay } from './dev-ticket-imports.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { checkTicketPulls } from '../../src/run/dev-ticket-linked-pulls.js'
import type { Request } from '../../src/run/dev-ticket-pull-request.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import type { WorkspaceReader } from '../../src/run/dev-ticket-workspace.js'
import type { createMockHost, MockThread } from './dev-ticket-migration-host.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'

type Host = ReturnType<typeof createMockHost>
type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Context = ReturnType<typeof ticketWorkToolContext>

export async function checkRecoveredPulls(base: Context, seed: Seed, a: Host, b: Host, connect: typeof devT3Connection,
  routes: WorkspaceReader, environmentId: string, choiceId: string) {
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
  let verified = false
  let onBase = true
  const host: Request = async (path, post) => {
    assert.equal(post, undefined, 'recovering evidence must not create or edit a PR')
    if (path === '/user') return { login }
    assert.ok(path.startsWith('/repositories/4201'))
    const rest = path.slice('/repositories/4201'.length)
    if (!rest) return repo
    if (rest === '/branches/main') return { name: 'main', commit: { sha: tip } }
    if (rest === '/branches/' + encodeURIComponent(writer.branch)) {
      return { name: writer.branch, commit: { sha: later } }
    }
    if (rest === '/compare/' + head + '...' + tip + '?per_page=1') {
      return { status: 'ahead', base_commit: { sha: head }, merge_base_commit: { sha: onBase ? head : tip } }
    }
    const number = Number(rest.slice('/pulls/'.length))
    assert.ok([20, 23, 24].includes(number))
    const merged = number !== 24
    return { number, html_url: url(number), user: { login }, body: verified ? pullRequestMarker(writer) : 'no marker',
      state: merged ? 'closed' : 'open', merged, merge_commit_sha: merged ? head : null,
      base: { repo, ref: 'main', sha: tip }, head: { repo, ref: writer.branch, sha: merged ? head : later },
      updated_at: new Date().toISOString() }
  }
  const tool = (name: string, args: object) => runDevThread(name, args, ctx, connect, routes, async () => host)
  const claim = () => tool('dev_thread_publish',
    replay('dev_thread_publish', { sessionId, head, pullRequestUrl: url(20), merged: true }))
  // An existing user-started assignment may record its own receipt. Another
  // person's assignment or an unanswered question is never permission.
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: null, assigneeUserId: seed.editorId } })
  assert.equal(await canRecordMerge(db, writer), triggerId)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { startedByUserId: null } })
  assert.equal(await canRecordMerge(db, writer), undefined)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { startedByUserId: seed.editorId } })
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, assigneeUserId: null } })
  source.pullRequests = [link(20)]
  await assert.rejects(claim(), /ownership/)
  verified = true
  onBase = false
  await assert.rejects(claim(), /linked pull/)
  onBase = true
  assert.equal((await readWriter(db, sessionId))!.prNumber, null)
  assert.equal((await claim() as { published: boolean }).published, false)
  const reconcile = () => reconcileWithdrawnWriter(db, sessionId, ctx.mcpSecrets!.resolver,
    connect, routes, undefined, key)
  source.pullRequests = [link(20), { ...link(24), state: 'open' }]
  await reconcile()
  assert.ok(!source.settled, 'another active PR prevents settlement')
  source.pullRequests = [{ url: 'https://github.com/acme/app/pull/20', state: null }]
  await reconcile()
  assert.ok(source.settled)
  await reconcile()
  assert.ok((await readWriter(db, sessionId))?.releasedAt)
  assert.ok(source.archived)
  const destination: MockThread = { ...source, projectId: 'proj-b', threadId: 'recovered-follow-up',
    archived: false, settled: false, worktreePath: '/wt/changed', latestRunId: 'private-turn',
    items: [{ runId: 'private-turn', type: 'user_message', text: 'private original' },
      { runId: 'private-turn', type: 'assistant_message', text: 'private reply' }],
    pullRequests: [link(20), link(23), link(24)] }
  source.movedTo = { threadId: destination.threadId, environmentId: 't3-env-linux-b' }
  b.threads.set(destination.threadId, destination)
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
  await assert.rejects(resume(head), /Check the ticket/)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
  await assert.rejects(resume(), /Check the ticket/)
  await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
  const result = await resume()
  assert.ok('resumed' in result && 'sessionId' in result && typeof result.sessionId === 'string')
  assert.notEqual(result.sessionId, sessionId)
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
  assert.ok(!b.calls.slice(before).some(c => mutations.includes(c.tool)))
  assert.equal(await db.devTicketWriter.count({ where: { taskId: task.id, releasedAt: null } }), 1)
}
