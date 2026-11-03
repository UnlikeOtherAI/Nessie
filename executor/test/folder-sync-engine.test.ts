import assert from 'node:assert/strict'
import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { createSyncHarness } from './support/folder-sync-harness.js'

test('initial sync brings every page down, byte-correct, and settles up to date', async (t) => {
  const h = await createSyncHarness()
  t.after(h.cleanup)
  const plans = h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'folder', title: 'Plans' })
  h.server.actor.create({ spaceId: h.space.id, parentPageId: plans.id, kind: 'document', title: 'Roadmap', content: '# Roadmap\n' })
  h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'file', title: 'logo.png', content: new Uint8Array([1, 2, 3]) })
  assert.equal((await h.enable()).outcome, 'applied')
  await h.settle()
  assert.equal(await h.read('Projects/Plans/Roadmap.md'), '# Roadmap\n')
  assert.deepEqual([...await import('node:fs/promises').then((fs) => fs.readFile(h.path('Projects/logo.png')))], [1, 2, 3])
  const state = await h.state()
  assert.equal(state.state, 'up_to_date')
  assert.equal(state.counts.entries, 3)
  assert.equal(state.teamLabel, 'UnlikeOtherAI')
})

test('ongoing edits converge both ways', async (t) => {
  const h = await createSyncHarness()
  t.after(h.cleanup)
  const doc = h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'document', title: 'Notes', content: 'one\n' })
  await h.enable()
  await h.settle()
  h.server.actor.edit(doc.id, 'one\ntwo\n')
  await h.settle()
  assert.equal(await h.read('Projects/Notes.md'), 'one\ntwo\n')
  await h.write('Projects/Notes.md', 'one\ntwo\nthree\n')
  await h.settle()
  assert.equal(h.server.text(h.server.pages.get(doc.id)), 'one\ntwo\nthree\n')
  await h.write('Projects/New idea.txt', 'fresh')
  await h.settle()
  const created = h.server.find('Projects/New idea.txt')
  assert.equal(h.server.text(created), 'fresh')
  assert.equal((await h.state()).state, 'up_to_date')
})

test('a local rename is a move in Nessie; a delete archives the page and keeps a trash copy', async (t) => {
  const h = await createSyncHarness()
  t.after(h.cleanup)
  const doc = h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'document', title: 'Draft', content: 'text\n' })
  const other = h.server.actor.create({ spaceId: h.space.id, parentPageId: null, kind: 'file', title: 'old.txt', content: 'bye' })
  await h.enable()
  await h.settle()
  await rename(h.path('Projects/Draft.md'), h.path('Projects/Final.md'))
  await h.remove('Projects/old.txt')
  await h.settle()
  assert.equal(h.server.pages.get(doc.id)!.title, 'Final')
  assert.equal(h.server.pages.get(other.id)!.status, 'archived')
  const days = await readdir(join(h.stateDir, 'folder-sync', 'trash'))
  assert.equal(days.length, 0, 'a local delete needs no trash copy: the person deleted the file themselves')
  h.server.actor.archive(doc.id)
  await h.settle()
  assert.equal(await h.readOrNull('Projects/Final.md'), null)
  const trashed = await readdir(join(h.stateDir, 'folder-sync', 'trash'))
  assert.equal(trashed.length, 1)
})
