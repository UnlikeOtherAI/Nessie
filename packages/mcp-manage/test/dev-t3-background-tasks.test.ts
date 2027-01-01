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

test('a non-awaited prior-run command in validated recentRuns does not keep an idle terminal thread busy', async () => {
  const staleCmd = { kind: 'command', taskId: 'exec-dev-server', runId: 'run:ordinal:2', description: 'dev server' }
  const explicitNotAwaited = { ...staleCmd, awaited: false }
  for (const status of ['failed', 'completed', 'cancelled', 'interrupted', 'rolled_back', 'idle'] as const) {
    for (const cmd of [staleCmd, explicitNotAwaited]) {
      const thread = await readWith(
        { status, activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [cmd] },
        [
          { runId: 'run:ordinal:7', status: status === 'idle' ? 'completed' : status, startedAt: AT },
          { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
        ],
      )
      assert.equal(thread.pendingBackgroundTasks, false, status)
      assert.equal(t3WorkInFlight(thread), false, status)
      assert.equal(t3TurnBusy(thread), false, status)
    }
  }

  // Omitting recentRuns cannot prove the command's run strictly preceded a started latest run -> fail closed.
  const withoutRuns = await readWith({
    status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [staleCmd],
  })
  assert.equal(withoutRuns.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(withoutRuns), true)

  // Idle with no latestRunId stays fail-closed.
  const idleNoLatest = await readWith(
    { status: 'idle', activeRunId: null, latestRunId: null, pendingBackgroundTasks: [staleCmd] },
    [],
  )
  assert.equal(idleNoLatest.pendingBackgroundTasks, true)
})

test('awaited commands, current-turn commands, subagents, monitors, and unknown tasks remain busy', async () => {
  const currentCmd = { kind: 'command', taskId: 'exec-current', runId: 'run:ordinal:7' }
  const staleCmd = { kind: 'command', taskId: 'exec-old', runId: 'run:ordinal:2' }
  const awaitedStaleCmd = { kind: 'command', taskId: 'exec-awaited', runId: 'run:ordinal:2', awaited: true }
  const priorSubagent = { kind: 'subagent', childThreadId: 'child-1', runId: 'run:ordinal:2' }
  const backgroundTask = { kind: 'background_task', taskId: 'bg-1', runId: 'run:ordinal:2' }
  const monitor = { kind: 'monitor', taskId: 'mon-1' }
  const runs = [
    { runId: 'run:ordinal:7', status: 'failed', startedAt: AT },
    { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
  ]

  // T3 threadStatus returns 'failed' before checking awaited tasks, so awaited: true must stay busy.
  const awaitedThread = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [awaitedStaleCmd] },
    runs,
  )
  assert.equal(awaitedThread.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(awaitedThread), true)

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

  const bgThread = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [backgroundTask] },
    runs,
  )
  assert.equal(bgThread.pendingBackgroundTasks, true)
  assert.equal(t3TurnBusy(bgThread), true)

  const monitorPlusStale = await readWith({
    status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7',
    pendingBackgroundTasks: [monitor, staleCmd],
  }, [
    { runId: 'run:ordinal:7', status: 'completed', startedAt: AT },
    { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
  ])
  assert.equal(monitorPlusStale.pendingBackgroundTasks, true)
  assert.equal(monitorPlusStale.monitorsOnly, true)

  for (const unknownTask of [{ kind: 'command', taskId: 'no-run' }, { kind: 'other', runId: 'run:ordinal:2' }, {}]) {
    const thread = await readWith(
      { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [unknownTask] },
      runs,
    )
    assert.equal(thread.pendingBackgroundTasks, true)
  }

  // Null, undefined, and empty pendingBackgroundTasks preserve their normalized values.
  const emptyList = await readWith(
    { status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [] },
    runs,
  )
  assert.equal(emptyList.pendingBackgroundTasks, false)
  const nullList = await readWith(
    { status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: null },
    runs,
  )
  assert.equal(nullList.pendingBackgroundTasks, null)
  const omittedList = await readWith(
    { status: 'completed', activeRunId: null, latestRunId: 'run:ordinal:7' },
    runs,
  )
  assert.equal(omittedList.pendingBackgroundTasks, undefined)
})

test('unknown, active, skipped-cancelled, unstarted-failed, and ambiguous run histories fail closed', async () => {
  const cmdRun3 = { kind: 'command', taskId: 'exec-3', runId: 'run:ordinal:3' }
  const cmdRun2 = { kind: 'command', taskId: 'exec-2', runId: 'run:ordinal:2' }
  const cmdRun1 = { kind: 'command', taskId: 'exec-1', runId: 'run:ordinal:1' }
  const cmdUnknown = { kind: 'command', taskId: 'exec-unknown', runId: 'run:ordinal:99' }

  // Unstarted cancelled queue entry after run 2 keeps run 2 and skipped run 3 busy, while dropping run 1.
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

  const keepsSkippedRun3 = await readWith(
    { status: 'cancelled', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun3] },
    cancelledRuns,
  )
  assert.equal(keepsSkippedRun3.pendingBackgroundTasks, true)

  const dropsRun1 = await readWith(
    { status: 'cancelled', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun1] },
    cancelledRuns,
  )
  assert.equal(dropsRun1.pendingBackgroundTasks, false)

  // Unknown runId (not in recentRuns) stays busy.
  const unknownRun = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdUnknown] },
    [
      { runId: 'run:ordinal:3', status: 'failed', startedAt: AT },
      { runId: 'run:ordinal:2', status: 'completed', startedAt: AT },
    ],
  )
  assert.equal(unknownRun.pendingBackgroundTasks, true)

  // Prior run still non-terminal in recentRuns stays busy.
  for (const activeStatus of ['running', 'waiting', 'queued'] as const) {
    const activePrior = await readWith(
      { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun2] },
      [
        { runId: 'run:ordinal:3', status: 'failed', startedAt: AT },
        { runId: 'run:ordinal:2', status: activeStatus, startedAt: AT },
      ],
    )
    assert.equal(activePrior.pendingBackgroundTasks, true, activeStatus)
  }

  // Head that failed before starting (startedAt: null) stays fail-closed.
  const unstartedFailed = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun1] },
    [
      { runId: 'run:ordinal:3', status: 'failed', startedAt: null },
      { runId: 'run:ordinal:1', status: 'completed', startedAt: AT },
    ],
  )
  assert.equal(unstartedFailed.pendingBackgroundTasks, true)

  // Ambiguous recentRuns (head mismatch or duplicate IDs) -> fail closed.
  const mismatchedHead = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:7', pendingBackgroundTasks: [cmdRun1] },
    [{ runId: 'run:ordinal:6', status: 'failed', startedAt: AT }],
  )
  assert.equal(mismatchedHead.pendingBackgroundTasks, true)

  const duplicateIds = await readWith(
    { status: 'failed', activeRunId: null, latestRunId: 'run:ordinal:3', pendingBackgroundTasks: [cmdRun1] },
    [
      { runId: 'run:ordinal:3', status: 'failed', startedAt: AT },
      { runId: 'run:ordinal:1', status: 'completed', startedAt: AT },
      { runId: 'run:ordinal:1', status: 'completed', startedAt: AT },
    ],
  )
  assert.equal(duplicateIds.pendingBackgroundTasks, true)
})
