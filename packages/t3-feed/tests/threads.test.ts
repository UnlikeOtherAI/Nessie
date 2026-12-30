import assert from 'node:assert/strict'
import test from 'node:test'
import { Session, threadDestination, wordsFor, type SessionInput } from '../src/index'
import { pathsIn } from '../src/paths'
import { threadHref, workThread } from '../src/threads'
import { exampleSession, linkedWork } from './example'

const origin = { executorId: 'desk', environmentId: 'home', threadId: 'parent' }
const machine = (executorId: string, environmentId: string, ...ids: string[]) => ({
  executorId, enabled: true, snapshot: { environmentId, rows: ids.map(id => ({ id })) },
})
const machines = [
  machine('desk', 'home', 'shared', 'local', 'a/b', 'a%2Fb'),
  machine('other', 'office', 'shared', 'remote', 'a/b', 'a.b'),
  { ...machine('disabled', 'off', 'disabled'), enabled: false },
  { ...machine('service', 'service', 'service'), serviceOnly: true },
]

test('T3 links use the named environment or the message’s own, then a unique v1 match', () => {
  const dest = (href: string) => threadDestination(href, machines, origin)
  assert.deepEqual(dest('t3-thread://v1/shared'), { ...origin, threadId: 'shared' })
  assert.equal(threadDestination('t3-thread://v1/shared', machines), null)
  assert.equal(dest('t3-thread://v1/remote')?.executorId, 'other')
  assert.equal(dest('t3-thread://v2/office/shared')?.executorId, 'other')
  assert.equal(dest('t3-thread://v2/office/local'), null)
  const duplicate = machine('another', 'office', 'remote')
  assert.equal(threadDestination('t3-thread://v2/office/remote', [...machines, duplicate], origin), null)
  assert.equal(threadDestination('t3-thread://v1/remote', [...machines, duplicate], origin), null)
  assert.equal(dest('t3-thread://v1/no-such-thread'), null)
  assert.equal(dest('t3-thread://v2/unlisted/shared'), null)
  assert.equal(dest('t3-thread://v2/off/disabled'), null)
  assert.equal(dest('t3-thread://v2/service/service'), null)
  assert.equal(dest('t3-thread://v1/a%2Fb')?.threadId, 'a%2Fb')
  assert.equal(dest('t3-thread://v2/office/a%2Fb')?.threadId, 'a/b')
  assert.equal(threadDestination('t3-thread://v2/home/a%2Fb', undefined, origin), null)
  assert.deepEqual(threadDestination('t3-thread://v2/home/new', undefined, origin), { ...origin, threadId: 'new' })
  assert.equal(dest('https://app.t3.codes/threads/home/a%2Fb')?.threadId, 'a/b')
  assert.equal(dest(threadHref('a.b', 'office')!)?.threadId, 'a.b')
  assert.equal(dest('https://unknown.example/threads/home/parent'), null)
  assert.equal(dest('https://app.t3.codes/threads/home/%2E%2E'), null)
  assert.equal(dest('https://app.t3.codes/threads/home/%00'), null)
  assert.equal(dest('https://app.t3.codes/threads/home/%ZZ'), null)
  // A new child is on this computer even if its snapshot lags and another machine reuses the id.
  assert.deepEqual(dest(threadHref('remote', 'home')!), { ...origin, threadId: 'remote' })
})

test('bare thread addresses stop before punctuation and never capture a redirect destination', () => {
  const legacy = 't3-thread://v1/foo_bar'
  const link = threadHref('remote', 'office')!
  const { paths } = pathsIn(`See ${legacy}, and ${link}.`)
  assert.deepEqual(Object.keys(paths ?? {}), [legacy, link])
  assert.ok(paths?.[link]?.thread && paths[link].bare)
  assert.equal(pathsIn(`https://example.org/?to=${link}`).paths, undefined)
  const titled = pathsIn(`[already titled](${legacy})`).paths
  assert.equal(titled?.[legacy]?.thread, true)
  assert.equal(titled?.[legacy]?.bare, undefined)
  const escaped = threadHref('a/b', 'home')!
  assert.deepEqual(Object.keys(pathsIn(`[nested](${escaped})`).paths ?? {}), [escaped])
})

test('structured notifications and tool references point to their children independently of tool output', () => {
  const item = { type: 'dynamic_tool', toolName: 't3_thread_read', id: 'read', status: 'completed' }
  const thread = threadHref('remote', 'office')
  const input = { args: { threadId: 'remote', environmentId: 'office' } }
  assert.equal(workThread({ ...item, input }, 'home')?.thread, thread)
  assert.equal(workThread({ ...item, input, toolName: 'unrelated' }, 'home'), undefined)
  const source = { kind: 'delegated_task', childThreadId: 'remote' }
  assert.deepEqual(workThread({ ...item, type: 'notification', source }, 'home'), {
    notification: true, thread: threadHref('remote', 'home'),
  })
  assert.equal(workThread({ ...item, type: 'notification', source: { kind: 'command' } }, 'home'), undefined)
})

test('live thinking keeps full text behind a short preview and stays open as text arrives', async () => {
  const session = new Session(await wordsFor('en-GB'))
  const input = exampleSession()
  const thought = linkedWork(input.items, 'office')[0]!
  const text = 'Comparing the printed total with the checkout screen.\n'.repeat(42)
  const item = { ...thought.item, status: 'running', completedAt: null, streaming: true, text }
  const items = [...input.items, { ...thought, item }]
  const preview = session.view({ ...input, items }).rows.find(row => row.kind === 'tools')
  assert.equal(preview?.label, 'Thinking')
  assert.equal(preview?.icon, 'brain')
  assert.ok(preview?.live && preview.thought)
  assert.ok(preview.thought.startsWith('Comparing the printed total'))
  assert.ok(!preview.thought.includes('\n') && preview.thought.length <= 203)
  assert.equal(session.detail(item).prose, text)

  const updated = [...input.items, { ...thought, item: { ...item, text: text + 'Discount confirmed.' } }]
  const opened = session.view({ ...input, items: updated, open: [preview.group] })
  const group = opened.rows.find(row => row.kind === 'tools')
  assert.equal(group?.group, preview.group)
  assert.equal(group?.thought, undefined)
  assert.ok(opened.rows.some(row => row.kind === 'list' && row.box === 'thoughts'))
})

test('T3 groups thoughts with the thread read and keeps the notification outside', async () => {
  const session = new Session(await wordsFor('en-GB'))
  const input = exampleSession()
  const items = [...input.items, ...linkedWork(input.items, 'office')]
  const data = { ...input, items, environmentId: 'home' }
  const folded = session.view(data)
  assert.ok(folded.rows.some(row => row.kind === 'fold' && row.run === 'run-2' && !row.open))
  const collapsed = session.view({ ...data, open: ['run-2'] })
  const groups = collapsed.rows.filter(row => row.kind === 'tools')
  assert.deepEqual(groups.map(group => [group.label, group.icon]), [['Read 1 thread', 'hammer']])
  const expanded = session.view({ ...data, open: ['run-2', ...groups.map(group => group.group)] })
  const lists = expanded.rows.filter(row => row.kind === 'list')
  assert.deepEqual(lists.find(list => list.box === 'tools')?.rows.map(row => row.kind === 'work' && row.icon),
    ['brain', 'brain', 't3'])
  const calls = lists.flatMap(list => list.rows.filter(row => row.kind === 'work'))
  const read = calls.find(row => row.thread === threadHref('proof-review', 'office'))
  assert.equal(read?.label, 'Review the print proof')
  assert.equal(read?.icon, 't3')
  assert.equal(read?.opens, true)
  assert.equal(read?.item, 'thread-1:linked-13')
  const notice = calls.find(row => row.notification)
  assert.equal(notice?.thread, threadHref('basket', 'home'))
  assert.equal(notice?.opens, false)
})

test('a fold loads the correct projection when a preceding thread reused its work item id', async () => {
  const session = new Session(await wordsFor('en-GB'))
  const input = exampleSession()
  const command = input.items[2]!
  const anchor = {
    ...command, position: 11, id: 'second-projection', sourceThreadId: 'other-thread',
    item: { ...command.item, threadId: 'other-thread', runId: 'run-2', ordinal: 11,
      deferredWork: { cursor: 'old-work', itemCount: 100, lastOrdinal: 100 } },
  }
  const data = { ...input, items: [...input.items, anchor] }
  const fold = session.view(data).rows.find(row => row.kind === 'fold' && row.loads)
  assert.ok(fold?.kind === 'fold')
  assert.deepEqual(fold.loads, ['second-projection'])
  const opened = session.view({ ...data, open: [fold.run] })
  const calls = opened.rows.flatMap(row => row.kind === 'list' ? row.rows : [])
  assert.ok(calls.some(row => row.kind === 'work' && row.item === 'second-projection'))
})

test('agents stay reachable when folded, with live work first and only the latest card per child', async () => {
  const session = new Session(await wordsFor('en-GB'))
  const { items, runs } = exampleSession()
  const old = items[4]!
  const agent = (id: string, overrides: object): SessionInput['items'][number] => ({
    ...old, sourceItemId: id, item: { ...old.item, id, ...overrides },
  })
  const rows = [
    ...items,
    agent('finished', { title: 'Updated', updatedAt: '2026-12-28T09:16:00Z' }),
    agent('busy', { runId: 'run-2', status: 'running', completedAt: null, childThreadId: 'live' }),
    agent('other', { remoteChild: { threadId: 'thread-2', environmentId: 'office' } }),
    agent('dropped', { childThreadId: 'hidden', runId: 'undo' }),
  ]
  const input = {
    items: rows, runs: [...runs, { id: 'undo', ordinal: 3, status: 'rolled_back' }], environmentId: 'home',
  }
  const view = session.view(input)
  assert.deepEqual(view.agentRows.map(row => row.thread), [
    threadHref('live', 'home'), threadHref('thread-2', 'home'), threadHref('thread-2', 'office'),
  ])
  assert.equal(view.agentRows[1]?.label, 'Updated')
  assert.equal(view.agents, '1/1')
  assert.deepEqual(session.view({ ...input, open: ['run-1'] }).agentRows, view.agentRows)
})
