import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { SourceFetchInput } from '@nessie/board-sources'
import { executorCodingSessionOwnerKey } from '@nessie/executor-manage'
import { ticketWorkCodingSessionContext } from '@nessie/schemas'

import {
  seedLocalBoardSourceAuthority,
} from '../../../packages/team-admin/test/board-source-local-authority-fixture.js'
import { CODING_FACTS } from '../../../packages/team-admin/test/standing-policy-fixture.js'
import { createExecutorCodingSessions } from '../../src/run/executor-coding-sessions.js'
import {
  ticketWorkCodingDescriptors, ticketWorkCodingObserver, ticketWorkCodingSessions, type TicketWorkCodingScope,
} from '../../src/run/ticket-work-coding-sessions.js'
import { completeTicketWorkOnMergedPullRequest } from '../../src/run/ticket-work-merged-pr.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'

const encryption = 'ticket-work-merge-test-encryption'
const url = 'https://github.com/acme/engineering/pull/42'

runDatabaseTest('an implementing session only completes its native ticket on an exact GitHub merge, once', async t => {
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
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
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
  const contextId = ticketWorkCodingSessionContext(work.policyId ?? work.id, task.id)
  const scope: TicketWorkCodingScope = {
    agentId: s.agentId, allowedRootNames: ['nessie'], codingAgents: ['claude'],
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
  const { humanAuthority } = await seedLocalBoardSourceAuthority(prisma, {
    connectionId: connection.id, projectId: s.projectId, userId: s.editorId, encryption,
  })
  const source = await prisma.boardSource.create({ data: {
    boardId: externalBoard.id, connectionId: connection.id, organizationId: s.organizationId, projectId: s.projectId,
    provider: 'github', name: 'acme/engineering', containerKey: 'repo:acme/engineering', createdByUserId: s.editorId,
    container: { kind: 'repository', owner: 'acme', repo: 'engineering' }, writeMode: 'read_only',
  } })
  const actor = { actor: { actorId: s.agentId, actorType: 'agent' as const },
    tenant: { organizationId: s.organizationId, teamId: s.teamId, projectId: s.projectId },
    actionContext: { ticketWorkId: work.id, purpose: 'ticket.work', requestId: 'merge-test' } }
  const mergedAt = new Date().toISOString()
  const exact = { html_url: url, number: 42, merged: true, state: 'closed', created_at: work.startedAt.toISOString(),
    merged_at: mergedAt, merge_commit_sha: 'a'.repeat(40), base: { repo: { full_name: 'Acme/Engineering', id: 123 } },
    body: `Fixes [the ticket](https://nessie.works/api/tasks/${task.id})` }
  let githubAnswer: unknown = { ...exact, state: 'open', merged: false, merged_at: null }
  let duringRead: (() => Promise<unknown>) | undefined
  let reads = 0
  const readGitHub = async <T>(request: SourceFetchInput): Promise<T> => {
    reads++
    assert.equal(request.url, 'https://api.github.com/repos/acme/engineering/pulls/42')
    await request.assertCurrent?.()
    await duringRead?.()
    return githubAnswer as T
  }
  const sessionId = randomUUID()
  const base = createExecutorCodingSessions({
    call: async (_toolName, envelope) => {
      const { tool } = envelope as { tool: string }
      const body = tool === 'session_start' ? { sessionId, status: 'starting' }
        : { pullRequest: { url, state: 'MERGED' } }
      return { kind: 'result', result: { inputSummary: '', success: true,
        output: JSON.stringify({ content: [{ text: JSON.stringify(body), type: 'text' }] }) } }
    },
    descriptors: ticketWorkCodingDescriptors(CODING_FACTS, scope), facts: CODING_FACTS, ticket: true,
    endRecord: async () => undefined, personWrote: async () => false, stopRequested: async () => false,
    observe: ticketWorkCodingObserver(prisma, scope, id =>
      completeTicketWorkOnMergedPullRequest(prisma, scope, id, { actor, encryption, humanAuthority, readGitHub })),
  })
  const tools = ticketWorkCodingSessions(prisma, base, scope)
  const call = (tool: Parameters<typeof tools.execute>[0], args: Record<string, unknown> = {}) =>
    tools.execute(tool, args, randomUUID())
  const status = async () => (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status
  const completionMessages = () => prisma.message.findMany({
    where: { metadata: { path: ['ticketWorkMerged', 'workId'], equals: work.id } },
    include: { thread: { include: { channel: { include: { members: true } } } } },
  })
  assert.equal((await call('coding_session_start', { root: 'nessie', task: 'Fix the ticket' })).success, true)
  await call('coding_session_review')
  assert.equal(reads, 1)
  assert.equal(await status(), 'in_progress', 'machine MERGED disagrees with the host')
  githubAnswer = { ...exact, base: { repo: { full_name: 'Acme/Other', id: 987 } } }
  await call('coding_session_review')
  githubAnswer = { ...exact, body: `Fixes [another ticket](https://nessie.works/api/tasks/${randomUUID()})` }
  await call('coding_session_review')
  githubAnswer = { ...exact, created_at: new Date(0).toISOString() }
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'other repositories, other tickets and older PRs are refused')
  githubAnswer = exact
  await prisma.boardColumn.update({ where: { id: s.columns.done },
    data: { stateBindings: [{ sourceId: source.id, externalStateId: 'closed:completed' }] } })
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'a provider-bound column is refused')
  assert.equal(reads, 4)
  await prisma.boardColumn.update({ where: { id: s.columns.done }, data: { stateBindings: [] } })
  await prisma.boardSource.update({ where: { id: source.id }, data: { healthState: 'paused' } })
  await call('coding_session_review')
  assert.equal(reads, 4, 'a disconnected source is refused before the GitHub read')
  await prisma.boardSource.update({ where: { id: source.id }, data: { healthState: 'active' } })

  duringRead = () => prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: false } })
  await call('coding_session_review')
  assert.equal(await status(), 'in_progress', 'the trigger changed before the merge result was applied')
  assert.equal((await completionMessages()).length, 0)
  duringRead = undefined
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: true } })

  const attempts = await Promise.all([call('coding_session_review'), call('coding_session_review')])
  assert.equal(attempts.filter(attempt => attempt.output.startsWith('GitHub confirmed')).length, 1)
  await call('coding_session_review', { sessionId })
  assert.equal(await status(), 'done')
  const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.deepEqual([ended.status, ended.endedReason], ['done', 'merged'])
  assert.equal(await prisma.taskEvent.count({ where: { taskId: task.id, eventType: 'work_ended' } }), 1)
  const messages = await completionMessages()
  assert.equal(messages.length, 1)
  assert.match(messages[0]!.content, /https:\/\/github\.com\/acme\/engineering\/pull\/42/)
  assert.deepEqual(messages[0]!.thread.channel.members.map(m => m.userId), [s.editorId])
  assert.equal(await prisma.queueJob.count({ where: { topic: 'scheduled-message.publish',
    payload: { path: ['messageId'], equals: messages[0]!.id } } }), 1)
})
