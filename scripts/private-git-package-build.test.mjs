import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { preparePrivateGitPackage } from './private-git-package-build.mjs'

const workspace = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
const yaml = require('yaml')
const artifacts = join(workspace, '.artifacts/private-package-canaries')
mkdirSync(artifacts, { recursive: true })

function git(directory, args, input) {
  const result = spawnSync('git', [`--git-dir=${directory}`, ...args], {
    input, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_NAME: 'Synthetic canary', GIT_AUTHOR_EMAIL: 'canary@example.invalid',
      GIT_COMMITTER_NAME: 'Synthetic canary', GIT_COMMITTER_EMAIL: 'canary@example.invalid' },
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

function fixture({ standalone = false, index = 'export const result: number = 17\n' } = {}) {
  const root = mkdtempSync(join(artifacts, 'case-'))
  const cacheRoot = join(root, '.artifacts/cache')
  mkdirSync(cacheRoot, { recursive: true })
  const repository = join(cacheRoot, 'synthetic.git')
  git(repository, ['init', '--bare'])
  const hook = 'node -e "require(\'fs\').writeFileSync(\'UNRELATED-HOOK\', \'ran\')"'
  const manifest = {
    name: '@fixture/target', version: '1.0.0', type: 'module',
    exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
    scripts: { prepare: hook, prebuild: hook, postbuild: hook, prepack: hook, postinstall: hook },
  }
  const builder = [
    "import { spawnSync } from 'node:child_process'",
    "import { createRequire } from 'node:module'",
    "const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')",
    'const child = spawnSync(process.execPath, [tsc, ...process.argv.slice(2)], { stdio: \'inherit\' })',
    'process.exit(child.status ?? 1)',
  ].join('\n')
  const source = {
    'package.json': JSON.stringify({ private: true, scripts: { prepare: hook, postinstall: hook } }),
    'packages/native/package.json': JSON.stringify({ scripts: { install: hook } }),
    'scripts/build.mjs': builder,
    'packages/target/package.json': JSON.stringify(manifest),
    'packages/target/tsconfig.json': JSON.stringify({ compilerOptions: {
      target: 'ES2023', module: 'NodeNext', moduleResolution: 'NodeNext', types: [],
      strict: true, declaration: true, rootDir: 'src', outDir: 'dist',
    }, include: ['src/**/*.ts'] }),
    'packages/target/src/index.ts': index,
  }
  const packagePrefix = standalone ? '' : 'packages/target/'
  if (standalone) {
    for (const [path, content] of Object.entries(source)) {
      if (!path.startsWith('packages/target/')) continue
      source[path.slice('packages/target/'.length)] = content
      delete source[path]
    }
  }
  const objects = {}
  for (const [path, content] of Object.entries(source)) objects[path] = git(repository, ['hash-object', '-w', '--stdin'], content)
  function tree(prefix = '') {
    const paths = Object.keys(objects).filter((path) => path.startsWith(prefix))
    const names = [...new Set(paths.map((path) => path.slice(prefix.length).split('/')[0]))].sort()
    return git(repository, ['mktree'], names.map((name) => objects[`${prefix}${name}`]
      ? `100644 blob ${objects[`${prefix}${name}`]}\t${name}\n`
      : `040000 tree ${tree(`${prefix}${name}/`)}\t${name}\n`).join(''))
  }
  const sourceTree = tree()
  const commit = git(repository, ['commit-tree', sourceTree, '-m', 'Synthetic source only'])
  const recipe = { name: manifest.name, path: standalone ? '' : 'packages/target', repository: 'https://github.com/example/target.git',
    cache: 'synthetic.git', commit, builder: 'scripts/build.mjs', builderBlob: objects['scripts/build.mjs'], configuration: {} }
  const installed = join(root, 'node_modules/@fixture/target')
  mkdirSync(join(installed, 'src'), { recursive: true })
  writeFileSync(join(installed, 'package.json'), source[`${packagePrefix}package.json`])
  writeFileSync(join(installed, 'src/index.ts'), source[`${packagePrefix}src/index.ts`])
  writeFileSync(join(root, 'package.json'), source['package.json'])
  mkdirSync(join(root, 'native'), { recursive: true })
  writeFileSync(join(root, 'native/package.json'), source['packages/native/package.json'])
  mkdirSync(join(root, 'node_modules/unrelated'), { recursive: true })
  writeFileSync(join(root, 'node_modules/unrelated/package.json'), JSON.stringify({ scripts: { postinstall: hook } }))
  for (const name of ['typescript', 'yaml']) {
    symlinkSync(dirname(require.resolve(`${name}/package.json`)), join(root, 'node_modules', name),
      process.platform === 'win32' ? 'junction' : 'dir')
  }
  writeFileSync(join(root, 'pnpm-lock.yaml'), yaml.stringify({ packages: {
    [`${manifest.name}@synthetic`]: { resolution: { ...(standalone ? {} : { path: recipe.path }), tarball: `https://codeload.github.com/example/target/tar.gz/${commit}` } },
  } }))
  const replaceSource = () => {
    const path = 'packages/target/src/index.ts'
    objects[path] = git(repository, ['hash-object', '-w', '--stdin'], 'export const result: number = 91\n')
    const replacement = git(repository, ['commit-tree', tree(), '-m', 'Synthetic replacement'])
    git(repository, ['replace', commit, replacement])
    assert.match(git(repository, ['show', `${commit}:${path}`]), /91/,
      'The adversarial fixture must actually change default Git reads')
  }
  return { root, installed, recipe, cacheRoot, outputRoot: join(root, '.artifacts/output'),
    replaceSource, repository, sourceTree }
}

test('compiler-only preparation produces real declarations/runtime without running unrelated lifecycle hooks', async () => {
  const setup = fixture()
  const first = preparePrivateGitPackage(setup)
  const receipt = JSON.parse(readFileSync(first.receipt, 'utf8'))
  assert.equal(receipt.commit, setup.recipe.commit)
  assert.equal(receipt.typescript, '5.9.3')
  assert.equal(receipt.outputHashes['index.js'], createHash('sha256')
    .update(readFileSync(join(setup.installed, 'dist/index.js'))).digest('hex'))
  assert.equal((await import(pathToFileURL(join(setup.installed, 'dist/index.js')).href)).result, 17)
  const second = preparePrivateGitPackage(setup)
  assert.deepEqual(JSON.parse(readFileSync(second.receipt, 'utf8')).outputHashes, receipt.outputHashes)
  assert(existsSync(join(dirname(second.receipt), 'previous-dist/index.js')))
  for (const path of [setup.root, join(setup.root, 'native'), setup.installed,
    join(setup.root, 'node_modules/unrelated'), dirname(first.receipt), dirname(second.receipt),
    join(dirname(first.receipt), 'packages/target'), join(dirname(second.receipt), 'packages/target')]) {
    assert(!existsSync(join(path, 'UNRELATED-HOOK')), path)
  }
  assert(!readdirSync(dirname(first.receipt)).includes('package.json'), 'Upstream root manifest must not be extracted')
})

test('standalone client prepares from a root archive without a subdirectory', async () => {
  const setup = fixture({ standalone: true })
  mkdirSync(join(setup.installed, 'node_modules'))
  preparePrivateGitPackage(setup)
  const mod = await import(pathToFileURL(join(setup.installed, 'dist/index.js')).href)
  assert.equal(mod.result, 17)
  assert(!existsSync(join(setup.installed, 'UNRELATED-HOOK')))
})

test('a standalone package compiles against the dependency version it nests, not the root one', async () => {
  // @remember-ninja/learning pins Zod 4 while the root installation holds Zod 3.
  const setup = fixture({ standalone: true,
    index: "import { origin } from 'picked'\nexport const result: 'nested' = origin\n" })
  const picked = (folder, origin) => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'picked', version: '1.0.0', type: 'module',
      exports: { '.': { types: './index.d.ts', default: './index.js' } } }))
    writeFileSync(join(folder, 'index.d.ts'), `export declare const origin: '${origin}'\n`)
    writeFileSync(join(folder, 'index.js'), `export const origin = '${origin}'\n`)
  }
  picked(join(setup.root, 'node_modules/picked'), 'root')
  picked(join(setup.installed, 'node_modules/picked'), 'nested')
  preparePrivateGitPackage(setup)
  const mod = await import(pathToFileURL(join(setup.installed, 'dist/index.js')).href)
  assert.equal(mod.result, 'nested')
})

test('changed lock pin is rejected before compilation', () => {
  const setup = fixture()
  const path = join(setup.root, 'pnpm-lock.yaml')
  writeFileSync(path, readFileSync(path, 'utf8').replace(setup.recipe.commit, '0'.repeat(40)))
  assert.throws(() => preparePrivateGitPackage(setup), /Dependency pin changed/)
  assert(!existsSync(join(setup.installed, 'dist')))
})

test('Windows checkout CRLF is recorded while the producer compiles original Git bytes', () => {
  const setup = fixture()
  const source = join(setup.installed, 'src/index.ts')
  writeFileSync(source, readFileSync(source, 'utf8').replace(/\n/g, '\r\n'))
  const result = preparePrivateGitPackage(setup)
  const receipt = JSON.parse(readFileSync(result.receipt, 'utf8'))
  assert.deepEqual(receipt.checkoutCRLF, ['packages/target/src/index.ts'])
  assert.notEqual(receipt.installedSourceHashes['packages/target/src/index.ts'],
    receipt.sourceHashes['packages/target/src/index.ts'])
  assert(!readFileSync(join(dirname(result.receipt), 'packages/target/src/index.ts'), 'utf8').includes('\r'))
})

test('a populated cache replacement cannot change compiled or attested original source', async () => {
  const setup = fixture()
  setup.replaceSource()
  const result = preparePrivateGitPackage(setup)
  const receipt = JSON.parse(readFileSync(result.receipt, 'utf8'))
  const path = 'packages/target/src/index.ts'
  const original = readFileSync(join(setup.installed, 'src/index.ts'))
  assert.equal(receipt.commit, setup.recipe.commit)
  assert.equal(receipt.tree, setup.sourceTree)
  assert.equal(receipt.sourceHashes[path], createHash('sha256').update(original).digest('hex'))
  assert.equal(readFileSync(join(dirname(result.receipt), path), 'utf8'), original.toString())
  assert.equal((await import(pathToFileURL(join(setup.installed, 'dist/index.js')).href)).result, 17)
})

test('an empty owned cache fetches the exact committed source without a checkout', () => {
  const setup = fixture()
  setup.recipe.cache = 'fresh.git'
  const fresh = join(setup.cacheRoot, setup.recipe.cache)
  git(fresh, ['init', '--bare'])
  // Route only this isolated fetch to the fixture. Keep the public archive
  // identity in both the recipe and the lockfile.
  git(fresh, ['config', `url.${pathToFileURL(setup.repository).href}.insteadOf`, setup.recipe.repository])
  const result = preparePrivateGitPackage(setup)
  const receipt = JSON.parse(readFileSync(result.receipt, 'utf8'))
  assert.equal(receipt.commit, setup.recipe.commit)
  assert(!existsSync(join(setup.cacheRoot, 'fresh.git/packages')), 'No source checkout is created')
  assert.match(readFileSync(join(setup.installed, 'dist/index.js'), 'utf8'), /17/)
})

test('changed or additional installed source is rejected before compilation', () => {
  for (const extra of [false, true]) {
    const setup = fixture()
    writeFileSync(join(setup.installed, extra ? 'src/extra.ts' : 'src/index.ts'), 'export const changed = true')
    assert.throws(() => preparePrivateGitPackage(setup), /Installed source/)
    assert(!existsSync(join(setup.installed, 'dist')))
  }
})

test('unaudited builder and changed manifest are rejected', () => {
  const builder = fixture()
  builder.recipe.builderBlob = '0'.repeat(40)
  assert.throws(() => preparePrivateGitPackage(builder), /Unaudited/)
  const manifest = fixture()
  writeFileSync(join(manifest.installed, 'package.json'), '{}')
  assert.throws(() => preparePrivateGitPackage(manifest), /Installed package manifest/)
})

test('external output and linked source are rejected', () => {
  const setup = fixture()
  assert.throws(() => preparePrivateGitPackage({ ...setup, outputRoot: dirname(setup.root) }), /escapes owned root/)
  symlinkSync(join(setup.root, 'package.json'), join(setup.installed, 'src/link.ts'))
  assert.throws(() => preparePrivateGitPackage(setup), /must not contain links/)
})

test('source check: no preparation script writes an SSH repository address', () => {
  // A machine with no GitHub key must be able to prepare every pinned package.
  const here = dirname(fileURLToPath(import.meta.url))
  for (const name of ['private-git-build-tools.mjs', 'private-git-package-build.mjs', 'private-git-package-recipes.mjs']) {
    assert.doesNotMatch(readFileSync(join(here, name), 'utf8'), /git@|ssh:\/\//, name)
  }
})
