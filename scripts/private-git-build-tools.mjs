import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { privateGitPackageRecipes } from './private-git-package-recipes.mjs'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const require = createRequire(import.meta.url)

function command(executable, args, trim = true) {
  const result = spawnSync(executable, args, { windowsHide: true, encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, result.stderr)
  return trim ? result.stdout.trim() : result.stdout
}

// The sole producer-only dependency missing from Nessie's frozen installation.
// It contains declarations, not executable preparation or runtime code.
export async function preparePrivateGitBuildTools(root) {
  // The agent recipe's own pin and public HTTPS address, so this fetch needs no GitHub key either.
  const { commit, repository: origin } = privateGitPackageRecipes.find(({ name }) => name === '@deep/agent')
  const repository = join(root, '.artifacts/private-package-preparation/deep.git')
  const git = (...args) => command('git', ['--no-replace-objects', `--git-dir=${repository}`, ...args])
  const found = spawnSync('git', ['--no-replace-objects', `--git-dir=${repository}`,
    'cat-file', '-e', `${commit}^{commit}`],
    { windowsHide: true, stdio: 'ignore' })
  if (found.status !== 0) git('fetch', '--no-tags', origin, commit)
  const lockBytes = command('git', ['--no-replace-objects', `--git-dir=${repository}`,
    'show', `${commit}:pnpm-lock.yaml`], false)
  const lock = require('yaml').parse(lockBytes)
  const name = '@types/html-to-text'
  const version = '9.0.4'
  assert.equal(lock.importers['packages/agent'].devDependencies[name].version, version)
  const key = `${name}@${version}`
  assert.deepEqual(lock.snapshots[key], {}, 'Audit a changed producer-only dependency closure')
  const integrity = lock.packages[key].resolution.integrity
  assert.equal(integrity, 'sha512-pUY3cKH/Nm2yYrEmDlPR1mR7yszjGx4DrwPjQ702C4/D5CwHuZTgZdIdwPkRbcuhs7BAh2L5rg3CL5cbRiGTCQ==')
  const artifacts = join(root, '.artifacts/private-git-build-tools')
  mkdirSync(artifacts, { recursive: true })
  const rel = relative(realpathSync(root), realpathSync(artifacts))
  assert(!rel.startsWith('..') && !isAbsolute(rel), 'Build tools escape owned worktree')
  const archive = join(artifacts, 'html-to-text-9.0.4.tgz')
  const url = 'https://registry.npmjs.org/@types/html-to-text/-/html-to-text-9.0.4.tgz'
  if (!existsSync(archive)) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
    assert.equal(response.status, 200, 'Cannot fetch pinned declaration dependency')
    const bytes = Buffer.from(await response.arrayBuffer())
    assert(bytes.length < 4 * 1024 * 1024, 'Unexpected declaration archive size')
    assert.equal(`sha512-${createHash('sha512').update(bytes).digest('base64')}`, integrity)
    writeFileSync(archive, bytes)
  }
  const archiveBytes = readFileSync(archive)
  assert.equal(`sha512-${createHash('sha512').update(archiveBytes).digest('base64')}`, integrity,
    'Producer-only dependency integrity mismatch')
  const entries = command('tar', ['-tf', archive]).split(/\r?\n/)
  assert.deepEqual(entries.sort(), ['html-to-text/', 'html-to-text/LICENSE', 'html-to-text/README.md',
    'html-to-text/index.d.ts', 'html-to-text/lib/', 'html-to-text/lib/block-text-builder.d.ts',
    'html-to-text/package.json'].sort(), 'Unexpected declaration archive entries')
  assert(command('tar', ['-tvf', archive]).split(/\r?\n/).every((entry) => /^[-d]/.test(entry)),
    'Declaration archives cannot contain links')
  const typeRoots = join(artifacts, 'node_modules/@types')
  const destination = join(typeRoots, 'html-to-text')
  mkdirSync(destination, { recursive: true })
  const destinationRelative = relative(realpathSync(root), realpathSync(destination))
  assert(!destinationRelative.startsWith('..') && !isAbsolute(destinationRelative), 'Declaration target escapes worktree')
  assert(readdirSync(destination, { recursive: true, withFileTypes: true }).every((entry) => !entry.isSymbolicLink()),
    'Declaration target cannot contain links')
  command('tar', ['-xf', archive, '--strip-components=1', '-C', destination])
  const manifest = JSON.parse(readFileSync(join(destination, 'package.json'), 'utf8'))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert(Object.keys(manifest.scripts ?? {}).length === 0 && Object.keys(manifest.dependencies ?? {}).length === 0,
    'Audit executable or transitive build-tool changes')
  const paths = readdirSync(destination, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => relative(destination, join(entry.parentPath, entry.name))).sort()
  assert.deepEqual(paths.map((path) => path.replaceAll('\\', '/')).sort(),
    ['LICENSE', 'README.md', 'index.d.ts', 'lib/block-text-builder.d.ts', 'package.json'].sort())
  const hashes = Object.fromEntries(paths.map((path) =>
    [path, sha256(readFileSync(join(destination, path)))]))
  const receipt = { sourceCommit: commit, upstreamLockSha256: sha256(lockBytes), name, version,
    url, integrity, archiveSha256: sha256(archiveBytes), hashes }
  writeFileSync(join(artifacts, 'preparation.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  return { typeRoots, receipt }
}
