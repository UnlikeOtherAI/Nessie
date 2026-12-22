import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { readReleaseNotes, NOTE_PATH } from '../admin/scripts/release-notes.mjs'

export const lintReleaseNotes = async ({ cwd = process.cwd(), base, branch } = {}) => {
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const lines = (args) => git(args).split(/\r?\n/).filter(Boolean)
  await readReleaseNotes(resolve(cwd, 'admin/release-notes'))
  const name = branch ?? (process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || git(['branch', '--show-current']))
  if (name === 'main') return // Every contributing branch is gated before merge; main validates the complete catalog.
  const candidates = [base ?? process.env.RELEASE_NOTES_BASE, process.env.GITHUB_BASE_REF
    ? 'origin/' + process.env.GITHUB_BASE_REF : undefined, 'origin/main', 'main'].filter(Boolean)
  let ancestor
  for (const ref of candidates) {
    try { ancestor = git(['merge-base', 'HEAD', ref]); break } catch { /* Try the next available base ref. */ }
  }
  if (!ancestor) throw new Error('Cannot resolve the release-note base; fetch origin/main or set RELEASE_NOTES_BASE')
  const prefix = 'admin/release-notes/'
  const check = (range, extra = [], revision) => {
    const files = [...lines(['diff', '--no-renames', '--name-status', ...range, '--', prefix])
      .map((line) => line.split('\t')), ...extra]
    if (files.some(([status]) => status !== 'A')) {
      throw new Error('Published release notes are immutable. Add a new note instead of editing, renaming or deleting one.')
    }
    const added = files.filter(([, path]) => NOTE_PATH.test(path.slice(prefix.length)))
    for (const [, path] of added) {
      const source = revision ? git(['show', revision + ':' + path]) : readFileSync(resolve(cwd, path), 'utf8')
      if (!JSON.parse(source).audience) {
        throw new Error(path + ': choose audience system, ios, android or internal. See docs/standards/release-notes.md.')
      }
    }
    if (!added.length) {
      throw new Error('Every PR needs a new English release note in admin/release-notes/YYYY/MM/. See docs/standards/release-notes.md.')
    }
  }
  // A merge queue candidate is main plus one merge commit for each pull
  // request, and each of them needs its own note. Main alone has none to check.
  if (name.startsWith('queue/')) {
    for (const merge of lines(['rev-list', '--first-parent', ancestor + '..HEAD'])) check([merge + '^', merge], [], merge)
    return
  }
  check([ancestor], lines(['ls-files', '--others', '--exclude-standard', '--', prefix]).map((file) => ['A', file]))
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await lintReleaseNotes(); console.log('Release notes: valid; PR entry present where required') }
  catch (error) { console.error('release-notes: ' + error.message); process.exitCode = 1 }
}
