import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { taskKeys } from '../src/facades/tasks/keys.js'
import { invalidateTaskRealtime, TASK_REALTIME_FLUSH_MS } from '../src/facades/tasks/realtime.js'
import type { WsServerMessage } from '../src/facades/agents/realtime-snapshot.js'

const uid = (id: number) => `70000000-0000-4000-8000-${String(id).padStart(12, '0')}`
const board = (projectId: string): WsServerMessage => ({ type: 'event', event: 'board.updated',
  ts: new Date(0).toISOString(), data: { projectId } })

test('separate-task 1/5/20 board bursts coalesce project families once without refreshing another project', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const context = { apiOrigin: 'https://app.example', organizationId: uid(1), teamId: uid(2), userId: uid(3) }
  const project = uid(4)
  const other = uid(5)
  for (const size of [1, 5, 20]) {
    activateTeamContent(context)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    const attempts = new Map<string, number>()
    let aborts = 0
    const keys = [projectKeys.boards(project), taskKeys.forBoard(project, uid(6)),
      projectKeys.sources(project), projectKeys.labels(project), projectKeys.types(project),
      projectKeys.boards(other), taskKeys.forBoard(other, uid(7))]
    const stops = keys.map((key, index) => {
      client.setQueryData(key, [])
      return new QueryObserver(client, { queryKey: key, queryFn: async ({ signal }) => {
        attempts.set(String(index), (attempts.get(String(index)) ?? 0) + 1)
        signal.addEventListener('abort', () => { aborts += 1 }, { once: true })
        return []
      } }).subscribe(() => undefined)
    })
    try {
      for (let index = 0; index < size; index += 1) {
        // A separate timer task per received hint, with microtasks drained
        // between arrivals. Microtask-only coalescing would fail this case.
        setTimeout(() => invalidateTaskRealtime(client, board(project)), 0)
        t.mock.timers.tick(0)
        await Promise.resolve()
      }
      assert.equal(attempts.size, 0)
      t.mock.timers.tick(TASK_REALTIME_FLUSH_MS)
      await Promise.resolve()
      assert.deepEqual([...attempts], [['0', 1], ['1', 1], ['2', 1], ['3', 1], ['4', 1]], `burst ${size}`)
      assert.equal(aborts, 0)
    } finally { for (const stop of stops) stop(); client.clear(); retireTeamContent() }
  }
  t.mock.timers.reset()
})

test('id-only updates retain unknown move and epic collections but exclude unrelated exact task facets', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  activateTeamContent({ apiOrigin: 'https://app.example', organizationId: uid(1), teamId: uid(2), userId: uid(3) })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const taskId = uid(8)
  const other = uid(9)
  const keys = [taskKeys.forProject(uid(4)), taskKeys.forProject(uid(5)), taskKeys.epicTickets(other),
    taskKeys.ticketSearch('structural fixture filter'), taskKeys.presented(other), taskKeys.checklist(taskId),
    taskKeys.work(taskId), taskKeys.checklist(other), taskKeys.work(other)]
  const attempts: number[] = []
  const stops = keys.map((key, index) => {
    client.setQueryData(key, [])
    return new QueryObserver(client, { queryKey: key, queryFn: async () => { attempts.push(index); return [] } })
      .subscribe(() => undefined)
  })
  try {
    const hint: WsServerMessage = { type: 'event', event: 'task.updated', ts: new Date(0).toISOString(),
      data: { taskId, status: 'in_progress' } }
    invalidateTaskRealtime(client, hint)
    t.mock.timers.tick(10)
    invalidateTaskRealtime(client, hint)
    t.mock.timers.tick(TASK_REALTIME_FLUSH_MS - 10)
    await Promise.resolve()
    assert.deepEqual([...attempts].sort(), [0, 1, 2, 3, 4, 5, 6], 'later arrivals do not reset the fixed window')
    attempts.length = 0
    invalidateTaskRealtime(client, board(uid(4)))
    retireTeamContent()
    t.mock.timers.tick(TASK_REALTIME_FLUSH_MS)
    assert.deepEqual(attempts, [], 'retired team cannot flush into any replacement scope')
  } finally { for (const stop of stops) stop(); client.clear(); retireTeamContent(); t.mock.timers.reset() }
})
