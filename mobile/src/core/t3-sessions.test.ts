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

test('a sent message shows until the computer reports it, above a coming handoff', async () => {
  const ask = screenOf(new DrawingService())
  const sent = [
    { id: 'message-1', text: 'Fix the login page', at: '' },
    { id: 'nessie-2', text: 'And the footer', at: '', note: 'x' },
  ]
  const drawn = await ask<T3SessionDrawing>({
    ...rows, detail, models, sent, request: { ...request, selection: { instanceId: 'codex', model: 'gpt-6.3-astra' } },
  })
  assert.deepEqual(drawn?.rows.slice(-2).map(({ id }) => id), ['nessie-2', 'handoff-pending'])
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
