import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelPicker } from '@nessie/t3-feed'
import { exampleCatalog, exampleSession } from '../../../packages/t3-feed/tests/example'
import { DrawingService } from './services/drawing/service'
import type { T3SessionAsk, T3SessionChoice, T3SessionDrawing } from './services/t3-sessions'

const work = { instanceId: 'claude-work', model: 'claude-opus-5-6' }
const request = { selection: work, stored: work, runtimeMode: 'full-access' }
const example = exampleSession()
const detail = { items: example.items, runs: [...example.runs], messages: [] }
const models = { catalog: exampleCatalog(), providers: [] }
type Part<Ask> = Ask extends unknown ? Omit<Ask, 'locale' | 'request'> & { request?: object } : never

const screenOf = (service: DrawingService, screen = 'thread-1') => async <Answer>(ask: Part<T3SessionAsk>) => (
  await service.run({
    action: 'session', screen, ask: { locale: 'en-GB', request, ...ask } as T3SessionAsk,
  }) as Answer | null)
const rows: Part<T3SessionAsk> & { kind: 'rows' } = { kind: 'rows', open: [], sent: [] }

test('a screen draws a session it handed over once, and asks for it again after the app let go of it', async () => {
  const service = new DrawingService()
  const ask = screenOf(service)
  assert.equal(await ask(rows), null)
  const first = await ask<T3SessionDrawing>({ ...rows, detail, models })
  assert.equal(first?.button.name, 'Opus 5.6')
  assert.equal(first?.labels.ask, 'Ask anything')
  const opened = await ask<T3SessionDrawing>({ ...rows, open: ['run-1'] })
  assert.ok((opened?.rows.length ?? 0) > (first?.rows.length ?? 0))
  service.clear()
  assert.equal(await ask(rows), null)
})

test('two asks at once open one session', async () => {
  const ask = screenOf(new DrawingService())
  const [drawn] = await Promise.all([ask<T3SessionDrawing>({ ...rows, detail, models }), ask({ kind: 'picker' })])
  assert.ok(drawn)
  assert.ok(await ask({ kind: 'picker' }))
})

test('a sent message shows once and changing the draft model never invents a handoff', async () => {
  const ask = screenOf(new DrawingService())
  const sent = [
    { id: 'message-1', text: 'Fix the login page', at: '' },
    { id: 'nessie-2', text: 'And the footer', at: '', note: 'x' },
  ]
  const drawn = await ask<T3SessionDrawing>({
    ...rows, detail, models, sent, request: { ...request, selection: { instanceId: 'codex', model: 'gpt-6.3-astra' } },
  })
  assert.deepEqual(drawn?.rows.slice(-2).map(({ kind }) => kind), ['thinking', 'user'])
  assert.equal(drawn?.rows.at(-1)?.id, 'nessie-2')
  assert.equal(drawn?.rows.filter(row => row.id === 'nessie-2').length, 1)
  assert.equal(drawn?.agentRows[0]?.kind, 'subagent')
})

test('a session that only has messages is drawn from them', async () => {
  const messages = [
    { id: 'a', kind: 'user', text: 'Hello', at: null }, { id: 'b', kind: 'assistant', text: 'One', at: null },
    { id: 'c', kind: 'assistant', text: 'Two', at: null }, { id: 'd', kind: 'status', text: 'Lost the line', at: null },
  ]
  const drawn = await screenOf(new DrawingService())<T3SessionDrawing>({
    ...rows, detail: { items: [], runs: [], messages }, models: { providers: [] },
  })
  assert.deepEqual(drawn?.rows.map(({ kind }) => kind), ['user', 'assistant', 'assistant', 'work'])
  assert.deepEqual(drawn?.rows.flatMap((row) => row.kind === 'assistant' ? [row.done] : []), [false, true])
})

test('bare thread links stay openable on older computers and while a sent message awaits its receipt', async () => {
  const link = 'https://app.t3.codes/threads/studio/child'
  const ask = screenOf(new DrawingService())
  const sent = [{ id: 'out', text: `Read ${link}.`, at: '' }]
  const messages = [{ id: 'in', kind: 'assistant', text: `Ready at ${link}.`, at: null }]
  const drawn = await ask<T3SessionDrawing>({
    ...rows, sent, detail: { items: [], runs: [], messages }, models: { providers: [] },
  })
  assert.ok(drawn && drawn.rows.length === 2)
  for (const row of drawn.rows) {
    assert.ok(row.kind === 'user' || row.kind === 'assistant')
    assert.equal(row.paths?.[link]?.thread, true)
  }
})

test('a model of the same account is saved at once, one of another account waits for a message', async () => {
  const ask = screenOf(new DrawingService())
  await ask({ ...rows, detail, models })
  assert.ok((await ask<ModelPicker>({ kind: 'picker' }))?.rows.length)
  const same = await ask<T3SessionChoice>({ kind: 'pick', key: 'claude-work:claude-sonnet-5-6' })
  assert.deepEqual([same?.selection?.model, same?.save], ['claude-sonnet-5-6', true])
  const other = await ask<T3SessionChoice>({ kind: 'pick', key: 'codex:gpt-6.3-astra' })
  assert.deepEqual([other?.selection?.instanceId, other?.save], ['codex', false])
  const effort = await ask<T3SessionChoice>({ kind: 'option', id: 'effort', value: 'xhigh' })
  assert.deepEqual([effort?.selection?.options, effort?.save], [[{ id: 'effort', value: 'xhigh' }], true])
  const mode = await ask<T3SessionChoice>({ kind: 'option', id: 'runtimeMode', value: 'auto' })
  assert.deepEqual([mode?.runtimeMode, mode?.save], ['auto', false])
})

test('a computer without a catalogue is never asked to save a model on its own', async () => {
  const ask = screenOf(new DrawingService())
  await ask({ ...rows, detail, models: { providers: [
    { provider: 'claude-work', models: ['claude-opus-5-6', 'claude-sonnet-5-6'] },
  ] } })
  assert.equal((await ask<T3SessionChoice>({ kind: 'pick', key: 'claude-work:claude-sonnet-5-6' }))?.save, false)
})

test('a catalogue can arrive before the log and never lends its favourites to another computer', async () => {
  const service = new DrawingService()
  const first = screenOf(service, 'studio')
  const other = screenOf(service, 'laptop')
  const favorites = [{ provider: 'codex', model: 'gpt-6.3-astra' }]
  const laptop = { ...models, catalog: { ...models.catalog, settings: { ...models.catalog.settings, favorites } } }
  const starred = (picker: ModelPicker | null) => picker?.rows.flatMap(row => row.kind === 'model' ? [row.key] : [])
  assert.deepEqual(starred(await first({ kind: 'picker', models })), ['claude-work:claude-opus-5-6'])
  assert.deepEqual(starred(await other({ kind: 'picker', models: laptop })), ['codex:gpt-6.3-astra'])
  assert.deepEqual(await first({ kind: 'star', key: 'codex:gpt-6.3-astra' }), [{ ...favorites[0], favorite: true }])
  assert.deepEqual(await other({ kind: 'star', key: 'codex:gpt-6.3-astra' }), [{ ...favorites[0], favorite: false }])
  await first({ ...rows, detail, models: laptop })
  assert.deepEqual(starred(await first({ kind: 'picker' })), ['codex:gpt-6.3-astra'])
  await service.run({ action: 'leave', screen: 'studio' })
  assert.equal(await first({ kind: 'picker' }), null)
  assert.deepEqual(starred(await first({ kind: 'picker', models })), ['claude-work:claude-opus-5-6'])
  assert.deepEqual(starred(await other({ kind: 'picker' })), ['codex:gpt-6.3-astra'])
})

test('the computer picker reuses Sessions order and routes without edit actions', async () => {
  const ask = screenOf(new DrawingService())
  const row = { updatedAt: '2026-12-20T11:22:33Z', canOrganize: true, title: 'Fix the cart', projectTitle: 'Store' }
  const machine = { executorId: 'desk', label: 'Studio Mac', enabled: true, available: true, snapshot: {
    environmentId: 'home', rows: [
      { ...row, id: 'previous', archived: true }, { ...row, id: 'live', running: true },
      { ...row, id: 'here', pinned: true }, { ...row, id: 'a/b' },
    ],
  } }
  const current = '/dev/t3/desk/here'
  type Choices = { rows: { selected: boolean; commands: { id: string }[]; context?: unknown }[] }
  const choices = await ask<Choices>({ kind: 'sessions', machine, current })
  assert.deepEqual(choices?.rows.map(row => row.commands[0]?.id), [
    'open:' + current, 'open:/dev/t3/desk/a%2Fb', 'open:/dev/t3/desk/live', 'open:/dev/t3/desk/previous',
  ])
  assert.deepEqual(choices?.rows.map(row => row.selected), [true, false, false, false])
  assert.ok(choices?.rows.every(row => !row.context))
  const hidden = await ask<Choices>({ kind: 'sessions', current, machine: { ...machine, serviceOnly: true } })
  assert.deepEqual(hidden?.rows, [])
})

test('refreshing a computer keeps its offline list and replaces it only with its own newer sessions', async () => {
  const ask = screenOf(new DrawingService())
  const current = '/dev/t3/main/proof'
  const studio = { executorId: 'studio', label: 'Studio Mac', enabled: true }
  const listed = { id: 'proof', title: 'Read the proof', updatedAt: '2026-12-23T08:19:41Z' }
  type Choices = { rows: { title: string; selected: boolean; commands: { id: string }[] }[] }
  const list = async (available: boolean, title: string | null) => {
    const snapshot = title === null ? null : { environmentId: 'remote', rows: [{ ...listed, title }] }
    const machine = { ...studio, available, snapshot }
    return (await ask<Choices>({ kind: 'sessions', current, machine }))?.rows
  }
  const offline = await list(false, listed.title)
  assert.equal(offline?.[0]?.selected, false)
  assert.equal(offline?.[0]?.commands[0]?.id, 'open:/dev/t3/studio/proof')
  assert.equal(offline?.[0]?.title, listed.title)
  const online = await list(true, 'Verify the receipt')
  assert.equal(online?.[0]?.title, 'Verify the receipt')
  assert.deepEqual(await list(true, null), [])
})

test('a ticket needs its own computer and a newly opened local child can precede the next snapshot', async () => {
  const ask = screenOf(new DrawingService())
  const href = 'https://app.t3.codes/threads/home/basket'
  const origin = { executorId: 'desk', threadId: 'parent', environmentId: 'home' }
  const snapshot = { environmentId: 'home', rows: [{ id: 'basket' }] }
  const machines = [{ executorId: 'desk', enabled: true, snapshot }]
  const expected = { ...origin, threadId: 'basket' }
  assert.deepEqual(await ask({ kind: 'destination', href, origin }), expected)
  assert.equal(await ask({ kind: 'destination', href }), null)
  assert.equal(await ask({ kind: 'destination', href, machines, executorId: 'laptop' }), null)
  assert.deepEqual(await ask({ kind: 'destination', href, machines, executorId: 'desk' }), expected)
  assert.equal(await ask({ kind: 'destination', href: 't3-thread://v1/basket', origin }), null)
  assert.deepEqual(await ask({ kind: 'destination', href: 't3-thread://v1/basket', origin, machines }), expected)
  const custom = { kind: 'destination' as const, href: 't3-thread://v2/home/a%2Fb', origin }
  assert.equal(await ask(custom), null)
  const scoped = [{ ...machines[0], snapshot: { ...snapshot, rows: [{ id: 'a/b' }] } }]
  assert.deepEqual(await ask({ ...custom, machines: scoped }), { ...origin, threadId: 'a/b' })
})

test('inline links take current titles and project marks only from the selected team’s matching rows', async () => {
  const ask = screenOf(new DrawingService())
  const local = 't3-thread://v1/basket'
  const remote = 'https://app.t3.codes/threads/studio/basket'
  const text = `Check [our cart](${local}), then [their copy](${remote}) and ${local}.`
  const messages = [{ id: 'm', kind: 'assistant', at: null, text }]
  const view = await ask<T3SessionDrawing>({ ...rows, models, detail: { items: [], runs: [], messages } })
  assert.deepEqual(view?.threadLinks, [remote, local])
  assert.equal(view?.rows[0]?.kind === 'assistant' && view.rows[0].text, text)
  const origin = { executorId: 'desk', threadId: 'parent', environmentId: 'home' }
  const row = { id: 'basket', title: 'Cart [v2]', projectTitle: 'Store', updatedAt: '2026-12-29T09:00:00Z' }
  const desk = { executorId: 'desk', enabled: true, snapshot: {
    environmentId: 'home', rows: [{ ...row, projectMonogram: 'ST' }],
  } }
  const mac = { executorId: 'mac', enabled: true, snapshot: {
    environmentId: 'studio', rows: [{ ...row, title: 'Proof', projectIcon: { kind: 'emoji', emoji: '📖' } }],
  } }
  const query = { kind: 'threadLabels' as const, hrefs: [remote, local], origin }
  const labels = await ask({ ...query, machines: [mac, desk] })
  assert.deepEqual(JSON.parse(JSON.stringify(labels)), {
    [remote]: { title: 'Proof', project: 'Store', glyph: '📖' },
    [local]: { title: 'Cart [v2]', project: 'Store', glyph: 'ST', color: 'auto' },
  })
  const renamed = { ...desk, snapshot: { ...desk.snapshot, rows: [{ ...row, title: '  Review basket  ' }] } }
  const latest = await ask<Record<string, { title: string }>>({ ...query, machines: [renamed] })
  assert.equal(latest?.[local]?.title, 'Review basket')
  assert.equal(latest?.[remote], undefined)
  assert.deepEqual(await ask({ ...query, machines: [] }), {})
  assert.deepEqual(await ask({ ...query, machines: [{ ...mac, enabled: false }, { ...desk, serviceOnly: true }] }), {})
  const other = { ...mac, executorId: 'elsewhere', snapshot: { ...mac.snapshot, environmentId: 'third' } }
  assert.deepEqual(await ask({ ...query, hrefs: [local], machines: [mac, other] }), {})
  const oldAddress = 'https://app.t3.codes/threads/home/basket'
  assert.deepEqual(await ask({ ...query, hrefs: [oldAddress], machines: [{ ...mac, executorId: 'desk' }] }), {})
})

test('the clock says a minute of seconds at once', async () => {
  const ask = screenOf(new DrawingService())
  const since = new Date(Date.now() - 72_000).toISOString()
  const clock = await ask<{ from: number; says: string[] }>({ kind: 'working', since })
  assert.equal(clock?.says.length, 60)
  assert.equal(clock?.from, 72)
  assert.equal(clock?.says[0], 'Working for 1m 12s')
  assert.equal(clock?.says[1], 'Working for 1m 13s')
})

test('the files and the changes of a session are sent once and unfold from there', async () => {
  const ask = screenOf(new DrawingService())
  assert.equal(await ask({ kind: 'files', open: [], find: '' }), null)
  const entries = [{ path: 'src/cart.ts', kind: 'file' }]
  assert.deepEqual((await ask<{ id: string }[]>({ kind: 'files', entries, open: [], find: '' }))?.map(({ id }) => id), ['src'])
  assert.equal((await ask<unknown[]>({ kind: 'files', open: ['src'], find: '' }))?.length, 2)
  const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-one\n+two\n'
  assert.equal((await ask<unknown[]>({ kind: 'changes', diff, open: {} }))?.length, 1)
  const [file] = await ask<{ lines?: unknown[] }[]>({ kind: 'changes', open: { 'a.ts': 200 } }) ?? []
  assert.equal(file?.lines?.length, 3)
})
