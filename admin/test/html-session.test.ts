import assert from 'node:assert/strict'
import test from 'node:test'
import { adoptHtmlVersion, emptyHtmlSession, ownHtmlVersion } from '../src/components/features/knowledge/html/html-session'

// An open HTML file follows the versions other writers save, the designer
// included, without ever putting a newer text under the person's unsaved work
// and without falling back to a version the viewer itself has saved past.

const version = (number: number) => ({ id: `v${number}`, versionNumber: number, text: `text ${number}` })
const opened = adoptHtmlVersion(emptyHtmlSession, version(1), false)

test('the first text to arrive is shown, whatever else is going on', () => {
  assert.deepEqual(opened.shown, version(1))
  assert.deepEqual(adoptHtmlVersion(emptyHtmlSession, version(1), true).shown, version(1))
})

test('a version somebody else saved replaces the one on screen', () => {
  const next = adoptHtmlVersion(opened, version(2), false)
  assert.deepEqual(next.shown, version(2))
  assert.equal(next.passed.has('v1'), true)
})

test('unsaved work keeps the version it started from until it is saved or discarded', () => {
  const held = adoptHtmlVersion(opened, version(2), true)
  assert.equal(held, opened)
  assert.deepEqual(adoptHtmlVersion(held, version(2), false).shown, version(2))
})

test('the same version arriving again changes nothing', () => {
  assert.equal(adoptHtmlVersion(opened, version(1), false), opened)
})

test('after the viewer saves, a listing that still names the old version does not bring it back', () => {
  const saved = ownHtmlVersion(opened, version(2))
  assert.deepEqual(saved.shown, version(2))
  assert.equal(adoptHtmlVersion(saved, version(1), false), saved)
  assert.equal(adoptHtmlVersion(saved, version(2), false), saved)
})

test('a version saved after the viewer’s own still arrives', () => {
  const saved = ownHtmlVersion(opened, version(2))
  const next = adoptHtmlVersion(saved, version(3), false)
  assert.deepEqual(next.shown, version(3))
  assert.deepEqual([...next.passed].sort(), ['v1', 'v2'])
})
