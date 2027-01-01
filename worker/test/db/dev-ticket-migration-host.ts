import assert from 'node:assert/strict'
import { DevT3Client } from '@nessie/mcp-manage'
import { EXECUTOR_HEARTBEAT_FRESHNESS_MS } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'

// The simulated Computers have no daemon. A slow runner may outlive the
// lease during one scenario. Refresh only the two observed timestamps at
// operation boundaries. Pauses, membership and disconnects still apply.
export async function computerHeartbeat(db: PrismaClient, ids: [string, string]) {
  let last = 0
  const refresh = async () => {
    const now = new Date()
    if (+now - last < EXECUTOR_HEARTBEAT_FRESHNESS_MS / 3) return
    // Admission may already hold one row inside the calling transaction.
    // Never wait on it. A partial refresh remains due at the next boundary.
    const refreshed = await db.$executeRaw`
      UPDATE executors SET last_seen_at = ${now}, t3_connect_observed_at = ${now}
      WHERE id IN (
        SELECT id FROM executors WHERE id IN (${ids[0]}::uuid, ${ids[1]}::uuid)
        FOR NO KEY UPDATE SKIP LOCKED
      )`
    if (refreshed === ids.length) last = +now
  }
  const where = { id: { in: ids } }
  const stale = { ...where, lastSeenAt: new Date(0) }
  await db.executor.updateMany({ where, data: { lastSeenAt: stale.lastSeenAt } })
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM executors WHERE id = ${ids[0]}::uuid FOR NO KEY UPDATE`
    await refresh()
    assert.equal(await tx.executor.count({ where: stale }), 1, 'only the unlocked Computer refreshed')
  })
  await refresh()
  assert.equal(await db.executor.count({ where: stale }), 0, 'a partial heartbeat must retry after unlock')
  return refresh
}

type ProviderSpec = { instanceId: string; driver: string; models: { id: string; efforts?: string[] }[] }
export type MockThread = {
  observedUpdate?: string
  group?: { id: string; name: string }
  queued?: boolean
  omitRuns?: boolean
  pullRequests?: { url: string; state: string | null }[]
  pending?: number
  background?: boolean
  loseSettle?: boolean | 'disconnect'
  settledAt?: string
  loseReopen?: boolean
  disconnectAfter?: 'unarchive' | 'archive'
  dropAction?: 'unarchive' | 'settle' | 'archive'
  refuseArchive?: boolean
  beforeOrganize?: () => Promise<void>
  pinned?: boolean
  movedTo?: { environmentId: string; threadId: string }
  parentThreadId?: string | null
  relationshipToParent?: string | null
  recentRuns?: Array<{ runId: string; status: string; startedAt: string | null }>
  threadId: string; projectId: string; branch: string; worktreePath: string; providerInstanceId: string; model: string
  options: { id: string; value: string | boolean }[]
  status: 'running' | 'waiting' | 'completed' | 'idle' | 'cancelled'
  activeRunId: string | null; latestRunId: string | null; archived: boolean; settled: boolean; readOnly?: true
  items: Array<{ runId: string | null; type: string; text: string; itemId?: string; messageId?: string
    createdBy?: string; creationSource?: string; updatedAt?: string }>
}

export function createMockHost(spec: {
  projectId: string; remoteUrl: string; providers: ProviderSpec[]; rejectOriginBranch?: () => boolean; groups?: boolean
  extraProjects?: Array<{ id: string; title: string; repositoryIdentity?: { canonicalKey: string } | null }>
}) {
  // Settings → Labs → Thread groups on this Computer. T3 hides the tool and the field while it is off.
  const labs = { groups: spec.groups ?? false }
  const threads = new Map<string, MockThread>()
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  let seq = 0
  let offline = false
  const extraProjects = [...(spec.extraProjects ?? [])]
  const client = new DevT3Client(async (tool, args) => {
    calls.push({ tool, args })
    if (offline) throw new Error('Host unreachable')
    const ok = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
    const err = (code: string, message = code) => ({ isError: true, content: [], structuredContent: { code, message } })
    const at = new Date().toISOString()
    if (tool === 't3_environment_read') return ok({ environmentId: 'env', label: 'Mock', serverVersion: '0.1.40' })
    if (tool === 't3_project_list') return ok({
      projects: [{ id: spec.projectId, title: 'App' }, ...extraProjects], nextCursor: null,
    })
    if (tool === 't3_project_read') {
      if (args.projectId !== spec.projectId) return err('invalid_request', 'The project was not found.')
      return ok({ id: spec.projectId,
        repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: spec.remoteUrl } } })
    }
    if (tool === 'orchestrator_capabilities') {
      return ok({ providers: spec.providers.map(p => ({
        providerInstanceId: p.instanceId, driverKind: p.driver, canRunChildTask: true, constraints: [],
        models: p.models.map(m => ({ id: m.id,
          ...(m.efforts ? { options: [{ id: 'effort', values: m.efforts }] } : {}) })),
      })) })
    }
    if (tool === 't3_thread_list') {
      return ok({ projectId: spec.projectId, nextCursor: null, threads: [...threads.values()]
        .filter(t => !t.archived && (args.settled !== false || !t.settled))
        .map(t => ({
          threadId: t.threadId, title: 'Ticket', projectId: t.projectId,
          parentThreadId: t.parentThreadId ?? null, relationshipToParent: t.relationshipToParent ?? null,
        })) })
    }
    if (tool === 't3_thread_launch') {
      const ws = args.workspaceStrategy as { type: string; baseRef?: string; branch: string; startFromOrigin?: boolean }
      if (ws.baseRef?.startsWith('origin/nessie/') && spec.rejectOriginBranch?.()) {
        return err('invalid_request', 'Missing branch')
      }
      const sel = args.modelSelection as {
        instanceId: string; model: string; options?: { id: string; value: string | boolean }[]
      }
      const threadId = 'thread-' + (++seq)
      const runId = 'run-' + seq
      const created: MockThread = {
        threadId, projectId: spec.projectId, branch: ws.branch, worktreePath: '/wt/' + threadId,
        providerInstanceId: sel.instanceId, model: sel.model, options: sel.options ?? [],
        status: 'running', activeRunId: runId, latestRunId: runId, archived: false, settled: false,
        items: [{ runId, type: 'assistant_message', text: 'started-' + threadId }],
      }
      threads.set(threadId, created)
      return ok({ threadId, projectId: spec.projectId, runId, status: 'running', modelSelection: sel,
        link: `t3-thread://v2/env/${threadId}` })
    }
    const threadId = String(args.threadId ?? '')
    const t = threads.get(threadId)
    if (!t) return err('thread_not_found', 'Missing thread')
    if (tool === 't3_thread_read') {
      const after = typeof args.afterPosition === 'number' ? args.afterPosition : -1
      const items = t.items.map((item, position) => ({
        itemId: t.threadId + ':' + position, sourceThreadId: t.threadId,
        visibility: 'local', position, status: 'completed', title: null,
        textTruncated: false, updatedAt: at, ...item,
      })).filter(item => item.position > after).slice(0, Number(args.limit ?? 100))
      const runIds = [...new Set(t.items.flatMap(item => item.runId ?? []))]
      if (t.latestRunId && !runIds.includes(t.latestRunId)) runIds.push(t.latestRunId)
      return ok({
        thread: { threadId: t.threadId, projectId: t.projectId, title: 'Ticket', status: t.status,
          pullRequests: t.pullRequests, pendingBackgroundTasks: t.background ? [{}] : [], movedTo: t.movedTo,
          archived: t.archived, settled: t.settled, settledAt: t.settledAt, pendingRequestCount: t.pending ?? 0,
          pinned: t.pinned, ...(labs.groups && t.group ? { group: t.group } : {}),
          ...(t.readOnly ? { readOnly: true } : {}),
          branch: t.branch, worktreePath: t.worktreePath, latestRunId: t.latestRunId, activeRunId: t.activeRunId,
          parentThreadId: t.parentThreadId ?? null, relationshipToParent: t.relationshipToParent ?? null,
          providerInstanceId: t.providerInstanceId, model: t.model, updatedAt: t.observedUpdate ?? at,
          link: `t3-thread://v2/env/${t.threadId}` },
        recentRuns: t.omitRuns ? undefined : t.recentRuns
          ? t.recentRuns.map(r => ({ ...r, providerInstanceId: t.providerInstanceId, model: t.model }))
          : (t.queued ? [...runIds, 'future'] : runIds).map(runId => ({
            runId, startedAt: runId === 'future' ? null : at,
            status: runId === 'future' ? 'queued' : t.activeRunId === runId ? 'running' : 'completed',
            providerInstanceId: t.providerInstanceId, model: t.model })),
        items, nextPosition: t.items.length ? t.items.length - 1 : null, hasMore: false,
      })
    }
    if (tool === 't3_thread_configure') {
      const sel = args.modelSelection as {
        instanceId: string; model: string; options?: Record<string, string | boolean>
      } | undefined
      if (sel) {
        t.providerInstanceId = sel.instanceId
        t.model = sel.model
        t.options = sel.options ? Object.entries(sel.options).map(([id, value]) => ({ id, value })) : []
      }
      return ok({ threadId: t.threadId,
        modelSelection: { instanceId: t.providerInstanceId, model: t.model, options: t.options } })
    }
    if (tool === 't3_thread_send') {
      const runId = 'sent-' + (++seq)
      t.latestRunId = runId
      t.activeRunId = null
      t.status = 'completed'
      t.items.push({ runId, type: 'assistant_message', text: 'reply:' + String(args.message).slice(0, 40) })
      return ok({ threadId: t.threadId, runId, messageId: 'msg-' + seq, status: 'completed', delivery: 'started' })
    }
    if (tool === 't3_pending_request') {
      if (args.action === 'list') return ok({ requestIds: ['q'] })
      if (args.action === 'read') return ok({ requestId: 'q',
        questions: [{ id: '1', header: 'Process', question: 'Run tests?', options: [], initialAnswer: 'private' }] })
    }
    if (tool === 't3_thread_organize') {
      await t.beforeOrganize?.()
      if (t.dropAction && args.action === t.dropAction) throw new Error('Timed out before commit')
      if (t.archived && args.action !== 'unarchive') return err('orchestration_error', 'Thread is archived.')
      if (args.action === 'unarchive') {
        if (!t.archived) return err('orchestration_error', 'Thread is not archived.')
        t.archived = false
      }
      if (args.action === 'unsettle') {
        t.settled = false
        delete t.settledAt
        if (t.loseReopen) {
          offline = true
          throw new Error('Lost reply and connection')
        }
      }
      if (args.action === 'settle') {
        t.settled = true
        t.settledAt ??= new Date().toISOString()
        if (t.loseSettle === 'disconnect') offline = true
        if (t.loseSettle) throw new Error('Lost reply')
      }
      if (args.action === 'archive' && t.refuseArchive) return err('orchestration_error')
      if (args.action === 'archive') t.archived = true
      if (t.disconnectAfter && args.action === t.disconnectAfter) {
        offline = true
        throw new Error('Lost archive reply')
      }
      return ok({ sequence: ++seq })
    }
    if (tool === 't3_thread_group') {
      if (!labs.groups) return err('capability_denied')
      const group = args.group as MockThread['group']
      if (args.action === 'group' && t.group && t.group.id !== group?.id) return err('invalid_request', 'Ungroup it first.')
      t.group = args.action === 'group' ? group : undefined
      return ok({ sequence: ++seq })
    }
    if (tool === 't3_thread_interrupt') {
      t.activeRunId = null
      t.status = 'completed'
      return ok({ threadId: t.threadId, runId: t.latestRunId, status: 'completed' })
    }
    throw new Error('Unexpected mock tool: ' + tool)
  }, async () => {}, async () => [{ name: 't3_thread_organize' }, ...(labs.groups ? [{ name: 't3_thread_group' }] : [])])
  return { client, threads, calls, labs, extraProjects, setOffline: (value: boolean) => { offline = value } }
}
