import assert from 'node:assert/strict'
import test from 'node:test'

import { DevT3Client, t3TurnBusy, t3WorkInFlight } from '../src/dev-t3-client.js'

const AT = '2026-12-31T20:48:32.855Z'
const BASE_THREAD = {
  threadId: 'mcp:launch:ie30',
  projectId: 'mcp:erp',
  title: 'IE-30',
  archived: false,
  settled: false,
  pendingRequestCount: 0,
  providerInstanceId: 'codex',
  model: 'gpt-6.3-astra',
  updatedAt: AT,
}

const readWith = async (
  threadPatch: Record<string, unknown>,
  recentRuns?: Array<{ runId: string; status: string; startedAt: string | null }>,
) => {
  const client = new DevT3Client(async () => ({
    isError: false,
    content: [],
    structuredContent: {
      thread: { ...BASE_THREAD, ...threadPatch },
      ...(recentRuns ? {
        recentRuns: recentRuns.map((run) => ({
          ...run, providerInstanceId: 'codex', model: 'gpt-6.3-astra',
        })),
      } : {}),
      items: [],
      hasMore: false,
      nextPosition: null,
    },
  }), async () => {})
  return (await client.read(BASE_THREAD.threadId, { limit: 1 })).thread
}

test('a lingering prior-run command task does not keep an idle terminal thread busy', async () => {
  const staleCmd = { kind: 'command', taskId: 'exec-dev-server', runId: 'run:ordinal:2', description: 'dev server' }
  for (const status of ['failed', 'completed', 'interrupted', 'rolled_back'] as const) {
    const thread = await readWith(
      { status, activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [staleCmd] },
      [
        { runId: 'run:ordinal:7', status, startedAt: AT },
        { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
      ],
    )
    assert.equal(thread.pendingBackgroundTasks, false, status)
    assert.equal(t3WorkInFlight(thread), false, status)
    assert.equal(t3TurnBusy(thread), false, status)
  }

  // Also works for started terminal statuses when recentRuns is omitted.
  const withoutRuns = await readWith({
    status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [staleCmd],
  })
  assert.equal(withoutRuns.pendingBackgroundTasks, false)
  assert.equal(t3TurnBusy(withoutRuns), false)
})

test('current-turn commands, waiting/active turns, subagents, monitors, and unknown tasks remain busy', async () => {
  const currentCmd = { kind: 'command', taskId: 'exec-current', runId: 'run:ordinal:7' }
  const staleCmd = { kind: 'command', taskId: 'exec-old', runId: 'run:ordinal:2' }
  const priorSubagent = { kind: 'subagent', childThreadId: 'child-1', runId: 'run:ordinal:2' }
  const monitor = { kind: 'monitor', taskId: 'mon-1' }
  const runs = [
    { runId: 'run:ordinal:7', status: 'failed', startedAt: AT },
    { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
  ]

  const sameTurn = await readWith(
    { status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [currentCmd] },
    [{ runId: 'run:ordinal:7', status: 'completed', startedAt: AT }],
  )
  assert.equal(sameTurn.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(sameTurn), true)

  const waitingThread = await readWith(
    { status: 'waiting', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [staleCmd] },
    runs,
  )
  assert.equal(waitingThread.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(waitingThread), true)

  const activeThread = await readWith({
    status: 'running', activeRunId: 'run:ordinal:7', latestRunId: 'run:ordinal:7',
    pendingBackgroundTasks: [staleCmd],
  }, runs)
  assert.equal(activeThread.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(activeThread), true)

  const subagentThread = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [priorSubagent] },
    runs,
  )
  assert.equal(subagentThread.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(subagentThread), true)

  const monitorPlusStale = await readWith({
    status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7',
    pendingBackgroundTasks: [monitor, staleCmd],
  }, [{ runId: 'run:ordinal:7', status: 'completed', startedAt: AT }])
  assert.equal(monitorPlusStale.pendingBackgroundTasks, true)
  assert.equal(monitorPlusStale.monitorsOnly, true)

  for (const unknownTask of [{ kind: 'command', taskId: 'no-run' }, { kind: 'other', runId: 'run:ordinal:2' }, {}]) {
    const thread = await readWith(
      { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [unknownTask] },
      runs,
    )
    assert.equal(thread.pendingBackgroundTasks, true)
  }
})

test('cancelled queue entries and ambiguous run histories fail closed for prior-run commands', async () => {
  const cmdRun2 = { kind: 'command', taskId: 'exec-2', runId: 'run:ordinal:2' }
  const cmdRun1 = { kind: 'command', taskId: 'exec-1', runId: 'run:ordinal:1' }

  // Unstarted cancelled queue entry after run 2 keeps run 2's command busy, while dropping run 1's stale command.
  const cancelledRuns = [
    { runId: 'run:ordinal:3', status: 'cancelled', startedAt: null },
    { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
    { runId: 'run:ordinal:1', status: 'completed', startedAt: AT },
  ]
  const keepsRun2 = await readWith(
    { status: 'cancelled', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun2] },
    cancelledRuns,
  )
  assert.equal(keepsRun2.pendingBackgroundTasks, true)

  const dropsRun1 = await readWith(
    { status: 'cancelled', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun1] },
    cancelledRuns,
  )
  assert.equal(dropsRun1.pendingBackgroundTasks, false)

  // Cancelled without recentRuns cannot prove whether latestRunId started -> fail closed.
  const cancelledNoRuns = await readWith({
    status: 'cancelled', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun1],
  })
  assert.equal(cancelledNoRuns.pendingBackgroundTasks, true)

  // Ambiguous recentRuns (head mismatch or duplicate IDs) -> fail closed.
  const mismatchedHead = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [cmdRun1] },
    [{ runId: 'run:ordinal:6', status: 'failed', startedAt: AT }],
  )
  assert.equal(mismatchedHead.pendingBackgroundTasks, true)
})
