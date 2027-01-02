import assert from 'node:assert/strict'
import test from 'node:test'
import { detectOutsideTurnStop, detectSessionStop, readThreadPages } from '../src/control/dev-thread-stop.js'
import { describeThreadWake } from '../src/control/dev-thread-wake.js'

const AT = '2027-01-02T10:00:00.000Z'

const makePage = (threadPatch: Record<string, unknown>, recentRuns?: Array<{ runId: string; status: string; startedAt: string | null }>) => ({
  thread: {
    threadId: 'thread-1',
    projectId: 'proj-1',
    title: 'Ticket',
    status: 'completed',
    archived: false,
    settled: false,
    pendingRequestCount: 0,
    latestRunId: 'run-1',
    activeRunId: null,
    providerInstanceId: 'codex',
    model: 'gpt-6.2-sol',
    updatedAt: AT,
    ...threadPatch,
  },
  recentRuns: recentRuns?.map(r => ({ ...r, providerInstanceId: 'codex', model: 'gpt-6.2-sol' })),
  items: [],
  hasMore: false,
  nextPosition: 10,
  activeTurnVisible: false,
  latestTurnVisible: true,
  reviewerVisible: false,
  endedBeforeCancellation: null,
}) as unknown as Parameters<typeof detectSessionStop>[0]

test('detectSessionStop catches every terminal stop including idle fallback, read_only, and hard stop with pendingRequestCount > 0', () => {
  for (const status of ['completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'] as const) {
    const page = makePage({ status }, [{ runId: 'run-1', status, startedAt: AT }])
    assert.deepEqual(detectSessionStop(page, { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }), {
      reason: status, withPendingRequests: false,
    })
  }

  // Fallback when run rolled off recentRuns (50-run cap or T3 restart to idle).
  assert.deepEqual(
    detectSessionStop(makePage({ status: 'idle' }, []), { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }),
    { reason: 'idle', withPendingRequests: false },
  )
  assert.deepEqual(
    detectSessionStop(makePage({ status: 'idle', readOnly: true }, []), { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }),
    { reason: 'read_only', withPendingRequests: false },
  )

  // Hard stops and closure still fire even when pendingRequestCount > 0.
  for (const status of ['failed', 'cancelled', 'interrupted', 'rolled_back'] as const) {
    const page = makePage({ status, pendingRequestCount: 2 }, [{ runId: 'run-1', status, startedAt: AT }])
    assert.deepEqual(detectSessionStop(page, { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }), {
      reason: status, withPendingRequests: true,
    })
  }
  assert.deepEqual(
    detectSessionStop(makePage({ status: 'waiting', archived: true, pendingRequestCount: 1 }, []),
      { lastRunId: 'run-1' }, { unresolved: false, closed: true, hasMore: true }),
    { reason: 'closed', withPendingRequests: true },
  )

  // Background work in flight stays busy; completed with pendingRequestCount defers to pendingResultKey.
  assert.equal(
    detectSessionStop(makePage({ status: 'completed', pendingBackgroundTasks: true }, [{ runId: 'run-1', status: 'completed', startedAt: AT }]),
      { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }),
    undefined,
  )
  // Non-terminal run in recentRuns must not be overridden by a stale/mismatched thread.status.
  assert.equal(
    detectSessionStop(makePage({ status: 'failed' }, [{ runId: 'run-1', status: 'running', startedAt: AT }]),
      { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }),
    undefined,
  )
  assert.equal(
    detectSessionStop(makePage({ status: 'failed', pendingRequestCount: 1 }, [{ runId: 'run-1', status: 'running', startedAt: AT }]),
      { lastRunId: 'run-1' }, { unresolved: false, closed: false, hasMore: false }),
    undefined,
  )
})

test('detectOutsideTurnStop flags closure, readOnly, pending requests, and hard stops without waking on active or completed outside turns', () => {
  assert.equal(detectOutsideTurnStop(makePage({ archived: true }).thread), 'closed')
  assert.equal(detectOutsideTurnStop(makePage({ readOnly: true }).thread), 'read_only')
  assert.equal(detectOutsideTurnStop(makePage({ status: 'waiting', pendingRequestCount: 1 }).thread), 'outside_pending_request')
  assert.equal(detectOutsideTurnStop(makePage({ status: 'failed' }).thread), 'outside_failed')
  assert.equal(detectOutsideTurnStop(makePage({ status: 'running', activeRunId: 'run-2' }).thread), undefined)
  assert.equal(detectOutsideTurnStop(makePage({ status: 'completed' }).thread), undefined)
})

test('readThreadPages drains advancing pages up to bound and stops immediately on stalled cursor', async () => {
  const cursors: Array<number | undefined> = []
  const client = {
    async read(_threadId: string, opts?: { afterPosition?: number }) {
      cursors.push(opts?.afterPosition)
      const step = cursors.length
      return {
        thread: makePage({ status: step === 3 ? 'completed' : 'running' }).thread,
        items: [{ itemId: `i-${step}` }],
        hasMore: step < 3,
        nextPosition: step * 100,
      } as unknown as Awaited<ReturnType<Parameters<typeof readThreadPages>[0]['read']>>
    },
  }
  const drained = await readThreadPages(client, 'thread-1', 0, 6)
  assert.deepEqual(cursors, [0, 100, 200])
  assert.equal(drained.items.length, 3)
  assert.equal(drained.hasMore, false)

  // Non-advancing cursor breaks cleanly without looping.
  let calls = 0
  const stalled = await readThreadPages({
    async read() {
      calls++
      return { thread: makePage({}).thread, items: [], hasMore: true, nextPosition: 5 } as unknown as Awaited<ReturnType<Parameters<typeof readThreadPages>[0]['read']>>
    },
  }, 'thread-1', 5, 6)
  assert.equal(calls, 1)
  assert.equal(stalled.hasMore, true)
})

test('describeThreadWake emits distinct content-free notices for secret, humanQuestion, pendingQuestion, stopWithPending, and sessionLost', () => {
  const base = { id: 'sess-1', unresolved: false, child: false, approval: false, quiet: false, moved: false, active: true, pull: false, onlyPull: false }
  assert.match(describeThreadWake({ ...base, secret: true }).summary, /secret/i)
  assert.match(describeThreadWake({ ...base, humanQuestion: true }).summary, /routed to a person/i)
  assert.match(describeThreadWake({ ...base, pendingQuestion: true }).summary, /pending question/i)
  assert.match(describeThreadWake({ ...base, finished: 'failed', stopWithPending: true }).summary, /stopped with requests still pending/i)
  const failedWithApproval = describeThreadWake({ ...base, finished: 'failed', stopWithPending: true, approval: true })
  assert.match(failedWithApproval.summary, /stopped with requests still pending/i)
  assert.match(failedWithApproval.text, /reported failed/i)
  assert.match(failedWithApproval.text, /approval request is also pending/i)
  assert.match(describeThreadWake({ ...base, sessionLost: 'thread_not_found' }).summary, /thread_not_found/)
})
