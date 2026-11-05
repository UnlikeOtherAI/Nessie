import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const git = (args, cwd = root) => execFileSync('git', args, {
  cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
}).trim()
const maybe = operation => { try { return operation() } catch { return null } }

export const executorSourceCommit = (revision, run = git) => {
  const entry = run(['ls-tree', revision, '--', 'executor'])
  return /^160000 commit ([a-f0-9]{40})\texecutor$/u.exec(entry)?.[1] ?? null
}

const ensureCommit = (sha, run, repositoryRoot = root) => {
  const cwd = resolve(repositoryRoot, 'executor')
  if (maybe(() => run(['cat-file', '-e', `${sha}^{commit}`], cwd)) === null) {
    run(['fetch', '--no-tags', 'origin', sha], cwd)
  }
  return cwd
}

/** Expand a source pin into its actual changed paths before selecting checks. */
export const expandExecutorChanges = (files, before, after = 'HEAD', run = git, repositoryRoot = root) => {
  if (!files.includes('executor')) return files
  const oldCommit = executorSourceCommit(before, run)
  const newCommit = executorSourceCommit(after, run)
  if (!newCommit) throw new Error('The executor source pin is missing. Initialize the public executor submodule.')
  const cwd = ensureCommit(newCommit, run, repositoryRoot)
  const changed = oldCommit
    ? (ensureCommit(oldCommit, run, repositoryRoot), run(['diff', '--name-only', oldCommit, newCommit], cwd))
    : run(['ls-tree', '-r', '--name-only', newCommit], cwd)
  return [...new Set([...files.filter(file => file !== 'executor'),
    ...changed.split('\n').filter(Boolean).map(file => `executor/${file}`)])]
}

/** Git cannot traverse a gitlink with `show main:executor/file`. */
export const readRepositoryFile = (revision, file, run = git, repositoryRoot = root) => {
  const commit = file.startsWith('executor/') ? executorSourceCommit(revision, run) : null
  const cwd = commit ? ensureCommit(commit, run, repositoryRoot) : repositoryRoot
  return maybe(() => run(['show', `${commit ?? revision}:${commit ? file.slice('executor/'.length) : file}`], cwd))
}

export const verifyExecutorSource = (run = git) => {
  const entry = run(['ls-files', '--stage', '--', 'executor'])
  const pinned = /^160000 ([a-f0-9]{40}) 0\texecutor$/u.exec(entry)?.[1]
  if (!pinned) throw new Error('Stage the public executor source pin before verifying it.')
  const cwd = resolve(root, 'executor')
  if (run(['rev-parse', 'HEAD'], cwd) !== pinned) throw new Error('The executor checkout differs from its staged source pin.')
  if (run(['status', '--porcelain', '--untracked-files=no'], cwd)) {
    throw new Error('The public executor checkout has uncommitted source changes.')
  }
  return pinned
}
