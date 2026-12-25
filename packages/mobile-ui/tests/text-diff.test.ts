import assert from 'node:assert/strict'
import test from 'node:test'
import { spokenTextDiff, textDiffLines } from '../src/inputs/text-diff'
import type { NessieTextChangeKind } from '../src/inputs/text-diff'

const signs = { same: '', removed: '−', added: '+', formatting: '~' }
const lines = (...changes: [NessieTextChangeKind, string][]) =>
  textDiffLines(changes.map(([kind, text]) => ({ kind, run: { text } })))
const shown = (...changes: [NessieTextChangeKind, string][]) => lines(...changes).map(parts =>
  parts.map(part => (part.isSigned ? signs[part.kind] : '') + part.run.text).join('|'))

test('a sign stands once before a passage, and again on each of its lines', () => {
  assert.deepEqual(shown(['same', 'Due '], ['removed', 'Monday'], ['added', 'Tuesday'], ['same', ' noon']),
    ['Due |−Monday|+Tuesday| noon'])
  assert.deepEqual(shown(['added', 'one'], ['same', ' '], ['added', 'two']), ['+one| |two'])
  assert.deepEqual(shown(['same', 'a\n'], ['added', 'b\nc\n'], ['same', 'd']), ['a', '+b', '+c', 'd'])
})

test('a changed line break is shown where no word shows it', () => {
  assert.deepEqual(shown(['same', 'a'], ['added', '\n'], ['same', 'b']), ['a|+↵', 'b'])
  assert.deepEqual(shown(['removed', 'a\n\n'], ['same', 'b']), ['−a', '−↵', 'b'])
})

test('a screen reader hears what happened to each passage', () => {
  const names = { removed: 'Removed', added: 'Added' }
  const heard = lines(['same', 'Due '], ['removed', 'Monday'], ['added', 'Tuesday'], ['same', ' '], ['added', 'noon'])
  assert.deepEqual(heard.map(line => spokenTextDiff(line, names)), ['Due, Removed: Monday, Added: Tuesday noon'])
  assert.deepEqual(lines(['added', '\n']).map(line => spokenTextDiff(line, names)), ['Added'])
})
