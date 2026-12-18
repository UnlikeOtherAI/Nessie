import assert from 'node:assert/strict'
import test from 'node:test'
import { adoptHtmlVersion, emptyHtmlSession, ownHtmlVersion } from '../src/components/features/knowledge/html/html-session'

// An open HTML file follows the versions other writers save, the designer
// included, the moment they arrive, and never falls back to a version the
// viewer itself has saved past. What the person typed meanwhile is put on top
// of the newer text by the workbench (html-merge.ts), so nothing waits for them.

const version = (number: number) => ({ id: `v${number}`, versionNumber: number, text: `text ${number}` })
const opened = adoptHtmlVersion(emptyHtmlSession, version(1))

test('the first text to arrive is shown', () => {
  assert.deepEqual(opened.shown, version(1))
})

test('a version somebody else saved replaces the one on screen', () => {
  const next = adoptHtmlVersion(opened, version(2))
  assert.deepEqual(next.shown, version(2))
  assert.equal(adoptHtmlVersion(next, version(1)), next)
})

test('the same version arriving again changes nothing', () => {
  assert.equal(adoptHtmlVersion(opened, version(1)), opened)
})

test('after the viewer saves, a listing that still names the old version does not bring it back', () => {
  const saved = ownHtmlVersion(opened, version(2))
  assert.deepEqual(saved.shown, version(2))
  assert.equal(adoptHtmlVersion(saved, version(1)), saved)
  assert.equal(adoptHtmlVersion(saved, version(2)), saved)
})

test('a version saved after the viewer’s own still arrives', () => {
  const saved = ownHtmlVersion(opened, version(2))
  const next = adoptHtmlVersion(saved, version(3))
  assert.deepEqual(next.shown, version(3))
  assert.equal(adoptHtmlVersion(next, version(1)), next)
  assert.equal(adoptHtmlVersion(next, version(2)), next)
})

test('a late save never moves the viewer behind an already displayed revision', () => {
  const acknowledged = { ...version(1), draftRevision: 1, text: 'Own save' }
  const remote = { ...acknowledged, draftRevision: 2, text: 'Newer remote save' }
  const current = adoptHtmlVersion(opened, remote)
  assert.equal(ownHtmlVersion(current, acknowledged), current)
  assert.equal(ownHtmlVersion(current, { ...acknowledged, id: 'retained-fork' }), current)
  assert.equal(ownHtmlVersion(adoptHtmlVersion(current, version(2)), remote).shown?.id, 'v2')
  assert.ok(!current.passed.has('v1:2'))
})

test('an in-place edit follows the same version id and refuses stale listing data', () => {
  const before = { ...version(1), draftRevision: 0 }
  const after = { ...before, draftRevision: 1, text: 'Changed' }
  const session = adoptHtmlVersion(adoptHtmlVersion(emptyHtmlSession, before), after)
  assert.deepEqual(session.shown, after)
  assert.equal(adoptHtmlVersion(session, before), session)
})
