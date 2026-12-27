import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { freemem } from 'node:os'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))

function within(root, path) {
  const rel = relative(root, path)
  assert(rel && !rel.startsWith('..') && !isAbsolute(rel), 'Path escapes owned root')
  return path
}

function command(executable, args, options = {}) {
  const result = spawnSync(executable, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...options })
  if (result.error) throw result.error
  assert.equal(result.status, 0, `${executable} failed: ${result.stderr?.toString() ?? ''}`)
  return result.stdout
}

function files(root, prefix = '') {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name
    assert(!entry.isSymbolicLink(), 'Package source/output must not contain links')
    return entry.isDirectory() ? files(root, path) : [path]
  }).sort()
}

function linkDirectory(target, path) {
  mkdirSync(dirname(path), { recursive: true })
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
}

export function preparePrivateGitPackage({ root, cacheRoot, outputRoot, recipe, buildTools }) {
  root = realpathSync(root)
  cacheRoot = within(root, resolve(cacheRoot))
  outputRoot = within(root, resolve(outputRoot))
  assert(relative(root, outputRoot).split(/[\\/]/)[0] === '.artifacts', 'Use ignored .artifacts outputs')
  mkdirSync(outputRoot, { recursive: true })
  mkdirSync(cacheRoot, { recursive: true })
  within(root, realpathSync(outputRoot))
  within(root, realpathSync(cacheRoot))
  const repository = within(cacheRoot, join(cacheRoot, recipe.cache))
  const git = (...args) => command('git', ['--no-replace-objects', `--git-dir=${repository}`, ...args])
  if (!existsSync(repository)) git('init', '--bare')
  // Fetch only the immutable object; no checkout, install or lifecycle command runs.
  const found = spawnSync('git', ['--no-replace-objects', `--git-dir=${repository}`,
    'cat-file', '-e', `${recipe.commit}^{commit}`],
    { windowsHide: true, stdio: 'ignore' })
  if (found.status !== 0) git('fetch', '--no-tags', recipe.repository, recipe.commit)
  assert.equal(git('rev-parse', `${recipe.commit}^{commit}`).toString().trim(), recipe.commit)
  const object = (path) => git('show', `${recipe.commit}:${path}`)
  assert.equal(git('rev-parse', `${recipe.commit}:${recipe.builder}`).toString().trim(), recipe.builderBlob,
    'Unaudited package build script')
  for (const [path, blob] of Object.entries(recipe.configuration)) {
    assert.equal(git('rev-parse', `${recipe.commit}:${path}`).toString().trim(), blob, 'Unaudited compiler config')
  }

  const require = createRequire(join(root, 'package.json'))
  const lockPath = join(root, 'pnpm-lock.yaml')
  const lockBytes = readFileSync(lockPath)
  const lock = require('yaml').parse(lockBytes.toString())
  const pin = Object.entries(lock.packages).filter(([key]) => key.startsWith(`${recipe.name}@`))
  assert.equal(pin.length, 1, 'Expected one exact locked package')
  const project = recipe.repository.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\.git$/)?.[1]
  assert(project, 'Expected a public GitHub repository')
  const tarball = `https://codeload.github.com/${project}/tar.gz/${recipe.commit}`
  const resolution = recipe.path ? { path: recipe.path, tarball } : { tarball }
  assert.deepEqual(pin[0][1].resolution, resolution, 'Dependency pin changed')
  const prefix = recipe.path ? `${recipe.path}/` : ''

  const installed = within(root, realpathSync(join(root, 'node_modules', ...recipe.name.split('/'))))
  const manifestPath = join(installed, 'package.json')
  const manifestBytes = readFileSync(manifestPath)
  const manifest = JSON.parse(object(`${prefix}package.json`).toString())
  assert.deepEqual(JSON.parse(manifestBytes.toString()), manifest, 'Installed package manifest differs from pinned source')
  const listing = git('ls-tree', '-r', recipe.commit, '--', `${prefix}src`).toString().trim().split('\n')
  const inputs = listing.map((line) => {
    const [metadata, path] = line.split('\t')
    assert(metadata.startsWith('100644 blob '), 'Unsupported source file mode')
    within(recipe.path || '.', path)
    return path
  })
  assert(inputs.length > 0, 'Missing pinned compiler sources')
  const sourcePaths = inputs.map((path) => path.slice(prefix.length)).sort()
  assert.deepEqual(files(join(installed, 'src')).map((path) => `src/${path}`), sourcePaths,
    'Installed source inventory differs from pinned source')
  const installedSourceHashes = {}
  const checkoutCRLF = []
  for (const path of inputs) {
    const original = object(path)
    const current = readFileSync(join(installed, path.slice(prefix.length)))
    installedSourceHashes[path] = digest(current)
    if (current.equals(original)) continue
    const text = original.toString('utf8')
    assert(Buffer.from(text).equals(original) && !text.includes('\r')
      && current.equals(Buffer.from(text.replace(/\n/g, '\r\n'))),
    `Installed source differs from pinned source: ${path}`)
    checkoutCRLF.push(path)
  }

  const buildRoot = mkdtempSync(join(outputRoot, `${recipe.name.split('/')[1]}-`))
  const selected = [...new Set([...inputs, `${prefix}package.json`, `${prefix}tsconfig.json`,
    recipe.builder, ...Object.keys(recipe.configuration)])]
  const sourceHashes = {}
  for (const path of selected) {
    within(buildRoot, join(buildRoot, path))
    const bytes = object(path)
    sourceHashes[path] = digest(bytes)
    mkdirSync(dirname(join(buildRoot, path)), { recursive: true })
    writeFileSync(join(buildRoot, path), bytes)
  }
  const packageRoot = join(buildRoot, recipe.path)
  const nestedDependencies = join(installed, 'node_modules')
  // A standalone package's folder is the build root, where only one node_modules fits. When the
  // package nests dependencies of its own (learning's Zod 4 beside the root's Zod 3), that one is
  // theirs: the compiler and everything else are found further up, in the installation this build
  // root sits inside. Otherwise it is the installation's.
  const nestedAtBuildRoot = !recipe.path && !buildTools && existsSync(nestedDependencies)
    && readdirSync(nestedDependencies).some((entry) => entry !== '.bin')
  if (!nestedAtBuildRoot) {
    linkDirectory(within(root, realpathSync(join(root, 'node_modules'))), join(buildRoot, 'node_modules'))
  }
  if (buildTools) {
    const modules = join(packageRoot, 'node_modules')
    mkdirSync(modules, { recursive: true })
    for (const entry of readdirSync(nestedDependencies)) {
      if (entry === '.bin') continue
      if (entry.startsWith('@')) {
        for (const name of readdirSync(join(nestedDependencies, entry))) {
          linkDirectory(within(root, realpathSync(join(nestedDependencies, entry, name))), join(modules, entry, name))
        }
      } else {
        linkDirectory(within(root, realpathSync(join(nestedDependencies, entry))), join(modules, entry))
      }
    }
    const declarations = within(root, realpathSync(join(buildTools.typeRoots, 'html-to-text')))
    linkDirectory(declarations, join(modules, '@types/html-to-text'))
  } else if (nestedAtBuildRoot || (recipe.path && existsSync(nestedDependencies))) {
    linkDirectory(within(root, realpathSync(nestedDependencies)), join(packageRoot, 'node_modules'))
  }
  const typescript = json(require.resolve('typescript/package.json'))
  assert.equal(typescript.version, '5.9.3', 'Use the reviewed Nessie compiler')
  const compilerArguments = ['-p', 'tsconfig.json']
  assert(freemem() >= 10 * 1024 ** 3, 'Package compilation requires 10 GiB free RAM')
  command(process.execPath, [join(buildRoot, recipe.builder), ...compilerArguments], {
    cwd: packageRoot, stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=5120' },
  })
  assert(readFileSync(manifestPath).equals(manifestBytes), 'Compiler changed installed identity')
  assert(readFileSync(lockPath).equals(lockBytes), 'Compiler changed dependency lock')
  const output = join(packageRoot, 'dist')
  const outputHashes = Object.fromEntries(files(output).map((path) => [path, digest(readFileSync(join(output, path)))]))
  assert(outputHashes['index.js'] && outputHashes['index.d.ts'], 'Compiler did not produce runtime and declarations')
  for (const entry of Object.values(manifest.exports)) {
    for (const path of Object.values(entry)) {
      assert(typeof path === 'string' && path.startsWith('./dist/'), 'Unsupported package export')
      assert(outputHashes[path.slice('./dist/'.length)], `Missing compiled export: ${path}`)
    }
  }
  const destination = join(installed, 'dist')
  // Preserve an earlier output instead of silently mixing it with this producer.
  if (existsSync(destination)) {
    assert(lstatSync(destination).isDirectory() && !lstatSync(destination).isSymbolicLink())
    renameSync(destination, join(buildRoot, 'previous-dist'))
  }
  cpSync(output, destination, { recursive: true, errorOnExist: true, force: false })
  assert.deepEqual(Object.fromEntries(files(destination).map((path) =>
    [path, digest(readFileSync(join(destination, path)))])), outputHashes)
  const receipt = {
    package: recipe.name, repository: recipe.repository, commit: recipe.commit,
    tree: git('rev-parse', `${recipe.commit}^{tree}`).toString().trim(),
    lockSha256: digest(lockBytes), manifestSha256: digest(manifestBytes),
    node: process.version, typescript: typescript.version, packageManager: json(join(root, 'package.json')).packageManager,
    compilerArguments, buildTools: buildTools?.receipt, sourceHashes, installedSourceHashes, checkoutCRLF, outputHashes,
  }
  writeFileSync(join(buildRoot, 'preparation.json'), `${JSON.stringify(receipt, null, 2)}\n`)
  return { name: recipe.name, receipt: join(buildRoot, 'preparation.json'), outputCount: Object.keys(outputHashes).length }
}
