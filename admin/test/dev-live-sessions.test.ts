import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, type InfiniteData } from '@tanstack/react-query'

import { groupDevTasks, toDevTask } from '../src/lib/dev-work'
import {
  DEV_TASKS_FALLBACK_MS, DEV_TASKS_RECHECK_MS, type DevTaskPage, type DevTaskRow,
} from '../src/facades/executors/dev-tasks'
import { applyExecutorRealtimeMessage, applySessionChange, patchSessionRow } from '../src/facades/executors/realtime'
import { executorKeys } from '../src/facades/executors/keys'

const COMPUTER = '11111111-0000-4000-8000-000000000001'
const row = (sessionId: string, patch: Partial<DevTaskRow> = {}): DevTaskRow => ({
  agent: 'codex', executorId: COMPUTER, executorLabel: 'Studio Mac', root: 'nessie', sessionId, shared: false,
  status: 'working', title: sessionId, updatedAt: '2026-11-05T12:00:00.000Z', ...patch,
})
const approval = (since: string, answerable = true) => ({ answerable, count: 1, kind: 'approval' as const, since })

test('a session waiting on its owner needs them, whatever its wire status says', () => {
  // Codex asking for an approval is still mid-turn, and a session found open
  // on the computer stays `unknown` until it is answered there.
  assert.equal(toDevTask(row('a', { pending: approval('2026-11-05T11:00:00.000Z') })).stage, 'attention')
  assert.equal(toDevTask(row('b', { status: 'unknown', pending: approval('2026-11-05T11:00:00.000Z', false) })).stage,
    'attention')
  // A finished session is history even if a stale summary rode along.
  assert.equal(toDevTask(row('c', { status: 'closed', pending: approval('2026-11-05T11:00:00.000Z') })).stage,
    'finished')
  assert.equal(toDevTask(row('d')).stage, 'running')
})

test('Working puts pending input first, while sessions between turns are Settled', () => {
  const groups = groupDevTasks([
    toDevTask(row('turn-ended', { status: 'waiting_for_input', updatedAt: '2026-11-05T12:30:00.000Z' })),
    toDevTask(row('asked-later', { pending: approval('2026-11-05T12:10:00.000Z') })),
    toDevTask(row('asked-first', { pending: approval('2026-11-05T12:05:00.000Z') })),
    toDevTask(row('shared', { pending: approval('2026-11-05T12:00:00.000Z'), shared: true })),
    toDevTask(row('elsewhere', { pending: approval('2026-11-05T11:00:00.000Z', false) })),
    toDevTask(row('running')),
    toDevTask(row('saved', { status: 'unknown', updatedAt: '2026-11-05T12:10:00.000Z' })),
    toDevTask(row('closed', { status: 'closed', pending: approval('2026-11-05T11:00:00.000Z') })),
  ])
  // What only this reader can answer here leads; a shared session's wait, or
  // one held by another client, follows before the sessions still running.
  assert.deepEqual(groups.working.map((task) => task.id), ['asked-first', 'asked-later', 'elsewhere', 'shared', 'running'])
  assert.deepEqual(groups.settled.map((task) => task.id), ['turn-ended', 'saved', 'closed'])
})

test('the column slows to a fallback only while changes arrive live', () => {
  assert.ok(DEV_TASKS_FALLBACK_MS > DEV_TASKS_RECHECK_MS)
})

test('a reported change patches the listed row, and an older one changes nothing', () => {
  const listed = row('a', { pending: approval('2026-11-05T11:00:00.000Z') })
  const settled = patchSessionRow(listed, {
    executorId: COMPUTER, pending: null, sessionId: 'a', status: 'waiting_for_input',
    updatedAt: '2026-11-05T12:01:00.000Z',
  })
  assert.equal(settled.status, 'waiting_for_input')
  assert.equal('pending' in settled, false, 'the answered request leaves the row')
  const stale = patchSessionRow(settled, {
    executorId: COMPUTER, pending: approval('2026-11-05T11:00:00.000Z'), sessionId: 'a', status: 'working',
    updatedAt: '2026-11-05T11:59:00.000Z',
  })
  assert.equal(stale, settled)
})

test('a change to a listed session moves its row at once; an unlisted one is read again', async () => {
  const client = new QueryClient()
  const page: DevTaskPage = { data: [row('a'), row('b')] } as DevTaskPage
  client.setQueryData<InfiniteData<DevTaskPage>>(executorKeys.devTasks(), { pageParams: [undefined], pages: [page] })
  applySessionChange(client, {
    executorId: COMPUTER, pending: approval('2026-11-05T12:02:00.000Z'), sessionId: 'b', status: 'working',
    updatedAt: '2026-11-05T12:02:00.000Z',
  })
  const after = client.getQueryData<InfiniteData<DevTaskPage>>(executorKeys.devTasks())
  assert.deepEqual(after?.pages[0]?.data.map((entry) => entry.pending?.kind ?? null), [null, 'approval'])
  assert.equal(client.getQueryState(executorKeys.devTasks())?.isInvalidated, false)
  applySessionChange(client, {
    executorId: COMPUTER, pending: null, sessionId: 'new', status: 'starting', updatedAt: '2026-11-05T12:03:00.000Z',
  })
  assert.equal(client.getQueryState(executorKeys.devTasks())?.isInvalidated, true)
  client.clear()
})

test('a session tells its owner once when it starts waiting, finishes or fails', async () => {
  const { isSessionPage, sessionNotice } = await import('../src/facades/executors/session-notices')
  const change = (status: DevTaskRow['status'], pending: DevTaskRow['pending'] = undefined) => ({
    executorId: COMPUTER, pending: pending ?? null, sessionId: 'a', status, updatedAt: '2026-11-05T12:00:00.000Z',
  })
  const waiting = approval('2026-11-05T12:00:00.000Z')
  assert.equal(sessionNotice(undefined, change('working', waiting)), 'approval')
  assert.equal(sessionNotice({ pendingSince: waiting.since, status: 'working' }, change('waiting_for_input', waiting)), null,
    'the same wait re-reported is not news')
  assert.equal(sessionNotice(undefined, change('unknown', approval(waiting.since, false))), null,
    'a wait held by another client is not a call to act here')
  assert.equal(sessionNotice({ pendingSince: null, status: 'working' }, change('waiting_for_input')), 'turnEnded')
  assert.equal(sessionNotice({ pendingSince: null, status: 'working' }, change('closed')), 'finished')
  assert.equal(sessionNotice(undefined, change('waiting_for_input')), null, 'a first hearing says nothing about a turn')
  assert.equal(sessionNotice({ pendingSince: null, status: 'working' }, change('failed')), 'failed')
  assert.equal(sessionNotice({ pendingSince: null, status: 'failed' }, change('failed')), null)
  assert.equal(sessionNotice({ pendingSince: null, status: 'waiting_for_input' }, change('closed')), null,
    'closing a session that was waiting is the owner’s own doing')
  assert.equal(isSessionPage(`/dev/${COMPUTER}/a`, COMPUTER, 'a'), true)
  assert.equal(isSessionPage(`/admin/computers/${COMPUTER}/sessions/a`, COMPUTER, 'a'), true)
  assert.equal(isSessionPage(`/dev/${COMPUTER}/b`, COMPUTER, 'a'), false)
  assert.equal(isSessionPage(`/dev/computers/${COMPUTER}`, COMPUTER, 'a'), false)
})

test('a reconnected socket re-reads Dev’s column and an open session, because session changes are never replayed', () => {
  const client = new QueryClient()
  const page: DevTaskPage = { data: [row('a')] } as DevTaskPage
  client.setQueryData<InfiniteData<DevTaskPage>>(executorKeys.devTasks(), { pageParams: [undefined], pages: [page] })
  client.setQueryData(executorKeys.sessionView(COMPUTER, 'a'), { session: row('a') })
  applyExecutorRealtimeMessage(client, { scopes: [], snapshot: { agents: [] }, type: 'subscribed' })
  assert.equal(client.getQueryState(executorKeys.devTasks())?.isInvalidated, true)
  assert.equal(client.getQueryState(executorKeys.sessionView(COMPUTER, 'a'))?.isInvalidated, true)
  client.clear()
})
