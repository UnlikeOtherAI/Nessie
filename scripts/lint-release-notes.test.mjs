import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lintReleaseNotes } from './lint-release-notes.mjs'
import { compileReleaseNotes, publicReleaseNotes, validateReleaseNote } from '../admin/scripts/release-notes.mjs'

const entry = { schema: 1, audience: 'system', title: 'Read release notes before updating', changes: ['Choose Not now to keep the current version.'] }
test('validates dated paths, content, size and optional PR provenance', () => {
  assert.equal(validateReleaseNote(entry, '2026/11/2026-11-07-update.json').date, '2026-11-07')
  for (const [value, path] of [[{ ...entry, changes: [] }, '2026/11/2026-11-07-update.json'],
    [{ ...entry, pullRequest: 0 }, '2026/11/2026-11-07-update.json'],
    [entry, '2026/10/2026-11-07-update.json'], [entry, '2026/02/2026-02-30-update.json']]) {
    assert.throws(() => validateReleaseNote(value, path))
  }
})
test('ten thousand notes use monthly indexes and reuse unchanged objects', () => {
  const make = (index) => ({ ...entry, id: '2026-11-07-note-' + String(index).padStart(5, '0'), date: '2026-11-07' })
  const notes = Array.from({ length: 10_000 }, (_, index) => make(index))
  const first = compileReleaseNotes(notes)
  assert.equal(first.catalog.months.length, 1)
  assert.equal(first.objects.size, 10_001)
  const second = compileReleaseNotes([...notes, make(10_000)])
  assert.notEqual(second.sha256, first.sha256)
  assert.equal([...first.objects].filter(([hash]) => second.objects.has(hash)).length, 10_000)
  assert.deepEqual(compileReleaseNotes([...notes].reverse()).catalog, first.catalog)
})
test('every branch needs a note, including docs-only work; merged notes cannot change', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'nessie-note-lint-'))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const path = join(cwd, 'admin/release-notes/2026/11/2026-11-07-update.json')
  try {
    git('init', '-b', 'main'); git('config', 'user.name', 'Release note test'); git('config', 'user.email', 'notes@example.invalid')
    await mkdir(join(cwd, 'admin/release-notes/2026/11'), { recursive: true })
    await writeFile(path, JSON.stringify(entry))
    git('add', '.'); git('commit', '-m', 'initial')
    git('switch', '-c', 'feature')
    await writeFile(join(cwd, 'README.md'), 'Documentation change')
    const options = { cwd, base: 'main', branch: 'feature' }
    await assert.rejects(lintReleaseNotes(options), /Every PR needs/)
    const added = join(cwd, 'admin/release-notes/2026/11/2026-11-07-second.json')
    await writeFile(added, JSON.stringify({ ...entry, audience: undefined }))
    await assert.rejects(lintReleaseNotes(options), /choose audience/)
    await writeFile(added, JSON.stringify(entry))
    await lintReleaseNotes(options)
    git('add', '.'); git('commit', '-m', 'feature with note')
    await lintReleaseNotes(options)
    await writeFile(path, JSON.stringify({ ...entry, title: 'Changed history' }))
    await assert.rejects(lintReleaseNotes(options), /immutable/)
  } finally { await rm(cwd, { recursive: true, force: true }) }
})
test('a merge queue candidate needs a note from each pull request; main alone needs none', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'nessie-note-queue-'))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const note = (name) => writeFile(join(cwd, 'admin/release-notes/2026/11/2026-11-07-' + name + '.json'), JSON.stringify(entry))
  const options = { cwd, base: 'main', branch: 'queue/main' }
  try {
    git('init', '-b', 'main'); git('config', 'user.name', 'Release note test'); git('config', 'user.email', 'notes@example.invalid')
    await mkdir(join(cwd, 'admin/release-notes/2026/11'), { recursive: true })
    await note('update'); git('add', '.'); git('commit', '-m', 'initial')
    git('switch', '-c', 'noted'); await note('first'); git('add', '.'); git('commit', '-m', 'with a note')
    git('switch', '-c', 'bare', 'main'); await writeFile(join(cwd, 'README.md'), 'No note'); git('add', '.'); git('commit', '-m', 'bare')
    git('switch', '-c', 'candidate', 'main')
    await lintReleaseNotes(options)
    git('merge', '--no-ff', '-m', 'Merge noted', 'noted')
    await lintReleaseNotes(options)
    git('merge', '--no-ff', '-m', 'Merge bare', 'bare')
    await assert.rejects(lintReleaseNotes(options), /Every PR needs/)
  } finally { await rm(cwd, { recursive: true, force: true }) }
})

test('unreviewed history stays internal and no other audience reaches a public build', () => {
  const path = '2026/11/2026-11-07-change.json'
  const { audience, ...legacy } = entry
  assert.equal(validateReleaseNote(legacy, path).audience, 'internal')
  for (const invalid of [null, 'private', 'System', ['ios', 'internal']]) {
    assert.throws(() => validateReleaseNote({ ...entry, audience: invalid }, path))
  }
  const notes = [audience, 'ios', 'android', 'internal'].map((audience) =>
    validateReleaseNote({ ...entry, audience, title: audience + ' title' }, path.replace('change', audience)))
  assert.deepEqual(publicReleaseNotes(notes, 'ios').map((n) => n.audience), ['system', 'ios'])
  assert.deepEqual(publicReleaseNotes(notes, 'android').map((n) => n.audience), ['system', 'android'])
  assert.throws(() => publicReleaseNotes(notes, 'internal'))
  const system = compileReleaseNotes([notes[0]])
  assert.deepEqual(compileReleaseNotes([...notes, validateReleaseNote(legacy, path)]), system)
  assert.deepEqual(compileReleaseNotes([legacy]).objects.size, 0)
})
