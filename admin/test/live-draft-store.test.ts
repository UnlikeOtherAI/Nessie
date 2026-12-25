import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { LiveDraftSnapshot, PageDraftEvent } from '@nessie/schemas'
import { createLiveDraftStore } from '../src/facades/knowledge/live-draft'

const pageId = randomUUID()

/** A store with its clock held still, and a server that answers with `held.snapshot`. */
const reader = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const held: { reads: number; snapshot: LiveDraftSnapshot | null | Error } = { reads: 0, snapshot: null }
  const store = createLiveDraftStore(async () => {
    held.reads += 1
    if (held.snapshot instanceof Error) throw held.snapshot
    return held.snapshot
  })
  const settle = async (ms = 0) => {
    t.mock.timers.tick(ms)
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
  }
  const text = (path = '') => store.current()?.files.get(path)
  return { held, settle, store, text }
}
const splice = (
  draftId: string, seq: number, at: number, remove: number, insert: string, path: string | null = null,
): PageDraftEvent =>
  ({ type: 'splice', pageId, draftId, seq, path, at, remove, insert })

test('a page written anew is followed from its first word without asking the server', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  store.receive({ type: 'start', pageId, draftId, mode: 'rewrite' })
  assert.equal(text(), '')
  store.receive(splice(draftId, 1, 0, 0, '<h1>Ba'))
  store.receive(splice(draftId, 2, 6, 0, 'kery</h1>'))
  await settle(80)
  assert.equal(text(), '<h1>Bakery</h1>')
  assert.equal(held.reads, 0)
})

test('an edit is shown once the text it changes has been read, with nothing lost in between', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  held.snapshot = { draftId, mode: 'edit', seq: 1, files: [{ path: 'content/a.yaml', text: 'name: B' }] }
  store.receive({ type: 'start', pageId, draftId, mode: 'edit' })
  store.receive(splice(draftId, 1, 6, 4, 'B', 'content/a.yaml'))
  store.receive(splice(draftId, 2, 7, 0, 'akery', 'content/a.yaml'))
  assert.equal(store.current(), null)
  await settle()
  assert.equal(text('content/a.yaml'), 'name: Bakery')
  assert.equal(held.reads, 1)
})

test('a missed frame is read back, and frames that ran ahead go on from there', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  store.receive({ type: 'start', pageId, draftId, mode: 'rewrite' })
  store.receive(splice(draftId, 1, 0, 0, 'one '))
  held.snapshot = { draftId, mode: 'rewrite', seq: 1, files: [{ path: null, text: 'one ' }] }
  store.receive(splice(draftId, 3, 8, 0, 'three'))
  await settle(80)
  assert.equal(text(), 'one ')
  // The snapshot trails the frames, so the gap is asked for again.
  held.snapshot = { draftId, mode: 'rewrite', seq: 2, files: [{ path: null, text: 'one two ' }] }
  await settle(600)
  await settle(80)
  assert.equal(text(), 'one two three')
})

test('a reader who joins in the middle starts from the snapshot', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  held.snapshot = { draftId, mode: 'rewrite', seq: 5, files: [{ path: null, text: '<p>so far' }] }
  store.opened()
  await settle()
  store.receive(splice(draftId, 5, 0, 0, 'already in it'))
  store.receive(splice(draftId, 6, 9, 0, '</p>'))
  await settle(80)
  assert.equal(text(), '<p>so far</p>')
})

test('a saved draft stays on screen until the page shows what it was saved as', async (t) => {
  const { settle, store, text } = reader(t)
  const draftId = randomUUID()
  store.shown('v1:0')
  store.receive({ type: 'start', pageId, draftId, mode: 'rewrite' })
  store.receive(splice(draftId, 1, 0, 0, 'new'))
  store.receive({ type: 'end', pageId, draftId, saved: 'v2:0' })
  assert.equal(store.current()?.saved, true)
  assert.equal(text(), 'new')
  store.shown('v1:0')
  assert.equal(text(), 'new')
  store.shown('v2:0')
  assert.equal(store.current(), null)
  // The page may also arrive before the end does.
  const second = randomUUID()
  store.receive({ type: 'start', pageId, draftId: second, mode: 'rewrite' })
  store.shown('v3:0')
  store.receive({ type: 'end', pageId, draftId: second, saved: 'v3:0' })
  assert.equal(store.current(), null)
  await settle()
})

test('a draft that ends without a save goes at once and does not come back', async (t) => {
  const { settle, store } = reader(t)
  const draftId = randomUUID()
  store.receive({ type: 'start', pageId, draftId, mode: 'rewrite' })
  store.receive(splice(draftId, 1, 0, 0, 'new'))
  store.receive({ type: 'end', pageId, draftId, saved: null })
  assert.equal(store.current(), null)
  store.receive(splice(draftId, 2, 3, 0, 'er'))
  await settle(200)
  assert.equal(store.current(), null)
})

test('a server that cannot answer is asked again while there is something to show', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  held.snapshot = new Error('offline')
  store.receive({ type: 'start', pageId, draftId, mode: 'edit' })
  await settle()
  assert.equal(store.current(), null)
  held.snapshot = { draftId, mode: 'edit', seq: 0, files: [{ path: null, text: 'back' }] }
  await settle(600)
  assert.equal(text(), 'back')
})

test('a draft whose writer died leaves the page once the server stops showing it', async (t) => {
  const { held, settle, store, text } = reader(t)
  const draftId = randomUUID()
  store.receive({ type: 'start', pageId, draftId, mode: 'rewrite' })
  store.receive(splice(draftId, 1, 0, 0, 'half a page'))
  await settle(80)
  // Its row was written after its last frame, so the server gives up a little later than the reader asks.
  held.snapshot = { draftId, mode: 'rewrite', seq: 1, files: [{ path: null, text: 'half a page' }] }
  await settle(90_000)
  assert.equal(text(), 'half a page')
  held.snapshot = null
  await settle(10_000)
  assert.equal(store.current(), null)
})
