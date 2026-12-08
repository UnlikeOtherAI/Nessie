import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { writeApiCompilePlan } from '../scripts/compile-api-plan.mjs'
import { compileApi, normalizeCompileMode, publishApiDist, withCompileLock } from '../scripts/compile-api.mjs'

const apiRoot = resolve(import.meta.dirname, '..')

function fixture(t: TestContext) {
  const artifacts = resolve(apiRoot, '.artifacts')
  mkdirSync(artifacts, { recursive: true })
  const path = mkdtempSync(resolve(artifacts, 'api-compiler-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function writeMinimalApiFixture(root: string, files: Record<string, string>) {
  mkdirSync(resolve(root, 'src/newsletter-embed'), { recursive: true })
  writeFileSync(
    resolve(root, 'tsconfig.build.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        skipLibCheck: true,
        verbatimModuleSyntax: true,
        noEmit: false,
        outDir: 'dist',
        rootDir: 'src',
        types: [],
      },
      include: ['src/**/*.ts', 'src/**/*.d.ts'],
    }, null, 2) + '\n',
  )
  writeFileSync(resolve(root, 'src/newsletter-embed/embed.js'), 'window.__nessieEmbed = true;\n')
  for (const [rel, content] of Object.entries(files)) {
    const full = resolve(root, rel)
    mkdirSync(resolve(full, '..'), { recursive: true })
    writeFileSync(full, content)
  }
}

test('the API compile plans retain the original public output paths and isolate typecheck artifacts', t => {
  const scratch = fixture(t)
  const readConfig = (path: string) => {
    const result = ts.getParsedCommandLineOfConfigFile(path, undefined, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: error => assert.fail(String(error.messageText)),
    })
    assert.ok(result && result.errors.length === 0)
    return result
  }
  const base = readConfig(resolve(apiRoot, 'tsconfig.build.json'))
  const inventory = new Map<string, string[]>()
  for (const mode of ['build', 'typecheck'] as const) {
    const generation = resolve(scratch, mode)
    mkdirSync(generation)
    writeApiCompilePlan(apiRoot, generation, mode)
    const servicesRaw = readFileSync(resolve(generation, 'services.json'), 'utf8')
    const mainRaw = readFileSync(resolve(generation, 'api.json'), 'utf8')
    const outputsRaw = readFileSync(resolve(generation, 'outputs.json'), 'utf8')
    for (const raw of [servicesRaw, mainRaw, outputsRaw]) {
      assert.equal(raw.includes(apiRoot.replaceAll('\\', '/')), false, 'plan files must avoid absolute paths')
      assert.equal(raw.includes(generation.replaceAll('\\', '/')), false, 'plan files must avoid cache dir paths')
    }
    const services = readConfig(resolve(generation, 'services.json'))
    const main = readConfig(resolve(generation, 'api.json'))
    assert.equal(services.options.composite, true)
    assert.equal(services.options.emitDeclarationOnly ?? false, mode === 'typecheck')
    assert.ok(services.options.types?.includes('@fastify/cookie'))
    assert.ok(services.options.types?.includes('@fastify/multipart'))
    assert.equal(main.options.incremental, true)
    assert.equal(main.options.noEmit, mode === 'typecheck')
    assert.equal(main.options.disableSourceOfProjectReferenceRedirect, true)
    assert.equal(resolve(services.options.outDir ?? ''), resolve(generation, 'output'))
    assert.equal(main.options.outDir, services.options.outDir)
    assert.equal(resolve(services.options.declarationDir ?? ''), resolve(generation, 'services-out'))
    assert.equal(resolve(services.options.tsBuildInfoFile ?? ''), resolve(generation, 'services.tsbuildinfo'))
    assert.equal(resolve(main.options.tsBuildInfoFile ?? ''), resolve(generation, 'api.tsbuildinfo'))
    assert.equal(resolve(main.projectReferences?.[0]?.path ?? ''), resolve(generation, 'services.json'))
    assert.deepEqual(new Set(main.fileNames), new Set(base.fileNames))
    const output = JSON.parse(outputsRaw) as Array<{
      source: string; compiled: string; declaration?: string
    }>
    for (const entry of output) {
      assert.equal(isAbsolute(entry.source), false, `source must be relative: ${entry.source}`)
      assert.equal(isAbsolute(entry.compiled), false, `compiled must be relative: ${entry.compiled}`)
      if (entry.declaration) {
        assert.equal(isAbsolute(entry.declaration), false, `declaration must be relative: ${entry.declaration}`)
      }
    }
    inventory.set(mode, output.map(file => file.compiled).sort())
    const referenced = output.filter(file => file.declaration).map(file => resolve(apiRoot, file.source))
    const implementation = services.fileNames.filter(file => !file.endsWith('.d.ts')).map(file => resolve(file))
    assert.deepEqual(new Set(referenced), new Set(implementation))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/services/finance-money/exact.ts')))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/contracts/shared.ts')))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/services/executor-assignment-people.ts')))
    assert.ok(!referenced.includes(resolve(apiRoot, 'src/index.ts')))
  }
  assert.deepEqual(inventory.get('build'), inventory.get('typecheck'))
  assert.ok(inventory.get('build')?.includes('index.js'))
})

test('a complete API generation replaces stale files and preserves the previous output if publication fails', t => {
  const root = fixture(t)
  const artifacts = resolve(root, '.artifacts')
  const old = resolve(root, 'dist')
  const newDist = resolve(artifacts, 'stage/dist')
  mkdirSync(old, { recursive: true })
  mkdirSync(newDist, { recursive: true })
  writeFileSync(resolve(old, 'deleted.js'), 'previous')
  writeFileSync(resolve(newDist, 'renamed.js'), 'current')

  publishApiDist(root, newDist)
  assert.equal(readFileSync(resolve(old, 'renamed.js'), 'utf8'), 'current')
  assert.equal(existsSync(resolve(old, 'deleted.js')), false)
  assert.throws(() => publishApiDist(root, newDist), { code: 'ENOENT' })
  assert.equal(readFileSync(resolve(old, 'renamed.js'), 'utf8'), 'current')

  // A process can stop after moving the former output aside but before installing its generation.
  const interrupted = resolve(artifacts, 'api-dist-previous-interrupted')
  renameSync(old, interrupted)
  mkdirSync(newDist)
  writeFileSync(resolve(newDist, 'after-retry.js'), 'verified')
  publishApiDist(root, newDist)
  assert.equal(readFileSync(resolve(old, 'after-retry.js'), 'utf8'), 'verified')
  assert.equal(readFileSync(resolve(interrupted, 'renamed.js'), 'utf8'), 'current')
})

test('the losing API publisher leaves the concurrently installed output and its own backup intact', t => {
  const root = fixture(t)
  const artifacts = resolve(root, '.artifacts')
  const dist = resolve(root, 'dist')
  const incoming = resolve(artifacts, 'stage/dist')
  mkdirSync(dist, { recursive: true })
  mkdirSync(incoming, { recursive: true })
  writeFileSync(resolve(dist, 'former.js'), 'former')
  writeFileSync(resolve(incoming, 'loser.js'), 'loser')

  const move = (from: string, to: string) => {
    if (from === incoming) {
      mkdirSync(dist)
      writeFileSync(resolve(dist, 'winner.js'), 'winner')
    }
    renameSync(from, to)
  }

  assert.throws(() => publishApiDist(root, incoming, move), (error: NodeJS.ErrnoException) => {
    assert.ok(['ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES'].includes(error.code ?? ''), String(error))
    return true
  })
  assert.equal(readFileSync(resolve(dist, 'winner.js'), 'utf8'), 'winner')
  assert.equal(existsSync(resolve(dist, 'loser.js')), false)
  const backup = readdirSync(artifacts).find(name => name.startsWith('api-dist-previous-'))
  assert.ok(backup)
  assert.equal(readFileSync(resolve(artifacts, backup, 'former.js'), 'utf8'), 'former')
})

test('compileApi reuses incremental cache across runs without leaking absolute paths into tsbuildinfo', t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_VERSION = 1\n',
    'src/services/math.ts': "import { SHARED_VERSION } from '../contracts/shared.js'\nexport const value = () => SHARED_VERSION\n",
    'src/routes/ping.ts': "export const ping = () => 'pong'\n",
    'src/index.ts': "import { value } from './services/math.js'\nimport { ping } from './routes/ping.js'\nexport const out = () => `${value()}:${ping()}`\n",
  })

  compileApi('build', { apiDirectory: root })

  const cacheDir = resolve(root, '.artifacts/compile-cache/build')
  const cachedPing = resolve(cacheDir, 'output/routes/ping.js')
  assert.equal(existsSync(resolve(cacheDir, 'services.tsbuildinfo')), true)
  assert.equal(existsSync(resolve(cacheDir, 'api.tsbuildinfo')), true)
  assert.equal(existsSync(resolve(cacheDir, 'services-out/services/math.d.ts')), true)
  assert.equal(existsSync(cachedPing), true, 'cached output directory stays intact after publishApiDist')
  assert.equal(existsSync(resolve(root, 'dist/routes/ping.js')), true)
  assert.equal(existsSync(resolve(root, 'dist/newsletter-embed/embed.js')), true)

  for (const infoName of ['services.tsbuildinfo', 'api.tsbuildinfo']) {
    const info = readFileSync(resolve(cacheDir, infoName), 'utf8')
    assert.equal(info.includes(root.replaceAll('\\', '/')), false, `${infoName} must remain worktree-portable`)
  }

  // Backdate an untouched cached JS output; a warm edit to math.ts must preserve
  // its mtime while republishing all files.
  const backdated = new Date(Date.now() - 120_000)
  utimesSync(cachedPing, backdated, backdated)
  const recordedMtime = Math.trunc(statSync(cachedPing).mtimeMs)

  writeFileSync(
    resolve(root, 'src/services/math.ts'),
    "import { SHARED_VERSION } from '../contracts/shared.js'\nexport const value = () => SHARED_VERSION + 41\n",
  )

  compileApi('build', { apiDirectory: root })

  assert.match(readFileSync(resolve(root, 'dist/services/math.js'), 'utf8'), /41/)
  assert.equal(existsSync(resolve(root, 'dist/routes/ping.js')), true)
  assert.equal(Math.trunc(statSync(cachedPing).mtimeMs), recordedMtime)
})

test('compileApi prunes orphan JS and declaration files on deletion in build mode', t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_ID = "s"\n',
    'src/services/keep.ts': "import { SHARED_ID } from '../contracts/shared.js'\nexport const keep = () => SHARED_ID\n",
    'src/services/obsolete.ts': 'export const obsolete = () => 1\n',
    'src/routes/stale-route.ts': 'export const staleRoute = () => true\n',
    'src/index.ts': "import { keep } from './services/keep.js'\nimport { staleRoute } from './routes/stale-route.js'\nexport const main = () => `${keep()}:${staleRoute()}`\n",
  })

  compileApi('build', { apiDirectory: root })
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build/services-out/services/obsolete.d.ts')), true)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build/output/routes/stale-route.js')), true)

  rmSync(resolve(root, 'src/services/obsolete.ts'))
  rmSync(resolve(root, 'src/routes/stale-route.ts'))
  writeFileSync(
    resolve(root, 'src/index.ts'),
    "import { keep } from './services/keep.js'\nexport const main = () => keep()\n",
  )

  compileApi('build', { apiDirectory: root })
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build/services-out/services/obsolete.d.ts')), false)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build/output/services/obsolete.js')), false)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build/output/routes/stale-route.js')), false)
  assert.equal(existsSync(resolve(root, 'dist/services/obsolete.js')), false)
  assert.equal(existsSync(resolve(root, 'dist/routes/stale-route.js')), false)
  assert.equal(existsSync(resolve(root, 'dist/services/keep.js')), true)
})

test('compileApi typecheck isolates artifacts from dist and prunes deleted service declarations', t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_ID = "s"\n',
    'src/services/keep.ts': "import { SHARED_ID } from '../contracts/shared.js'\nexport const keep = () => SHARED_ID\n",
    'src/services/obsolete.ts': 'export const obsolete = () => 1\n',
    'src/index.ts': "import { keep } from './services/keep.js'\nexport const main = () => keep()\n",
  })

  compileApi('typecheck', { apiDirectory: root })
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/typecheck/services-out/services/obsolete.d.ts')), true)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/typecheck/output')), false)
  assert.equal(existsSync(resolve(root, 'dist')), false)

  rmSync(resolve(root, 'src/services/obsolete.ts'))
  compileApi('typecheck', { apiDirectory: root })
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/typecheck/services-out/services/obsolete.d.ts')), false)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/typecheck/services-out/services/keep.d.ts')), true)
})

test('compileApi self-heals when a cached output file is deleted externally', t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_ID = "s"\n',
    'src/services/keep.ts': "import { SHARED_ID } from '../contracts/shared.js'\nexport const keep = () => SHARED_ID\n",
    'src/index.ts': "import { keep } from './services/keep.js'\nexport const main = () => keep()\n",
  })

  compileApi('build', { apiDirectory: root })
  rmSync(resolve(root, '.artifacts/compile-cache/build/output/services/keep.js'))
  compileApi('build', { apiDirectory: root })
  assert.equal(existsSync(resolve(root, 'dist/services/keep.js')), true)
})

test('withCompileLock recovers dead-PID and expired locks, serializes processes, and cleans up after failures', async t => {
  const root = fixture(t)
  const lockFile = resolve(root, 'compile-cache/build.lock')
  mkdirSync(resolve(root, 'compile-cache'), { recursive: true })

  writeFileSync(lockFile, JSON.stringify({
    token: 'dead',
    pid: 999_999_999,
    hostname: hostname(),
    startedAt: Date.now(),
  }))
  const acquiredDead = withCompileLock(lockFile, () => {
    assert.equal(existsSync(lockFile), true)
    return 'recovered-dead'
  })
  assert.equal(acquiredDead, 'recovered-dead')
  assert.equal(existsSync(lockFile), false)

  writeFileSync(lockFile, JSON.stringify({
    token: 'expired',
    pid: process.pid,
    hostname: 'other-host',
    startedAt: Date.now() - 60_000,
  }))
  const acquiredExpired = withCompileLock(lockFile, () => 'recovered-expired', { staleMs: 1_000 })
  assert.equal(acquiredExpired, 'recovered-expired')
  assert.equal(existsSync(lockFile), false)

  assert.throws(() => withCompileLock(lockFile, () => {
    throw new Error('boom')
  }), /boom/)
  assert.equal(existsSync(lockFile), false)

  // Live child holder forces parent withCompileLock to wait and succeed after release.
  const moduleUrl = pathToFileURL(resolve(apiRoot, 'scripts/compile-api.mjs')).href
  const readyFile = resolve(root, 'compile-cache/holder-ready')
  const child = spawn(process.execPath, [
    '--input-type=module',
    '-e',
    `import { writeFileSync } from 'node:fs';`
      + `import { withCompileLock } from ${JSON.stringify(moduleUrl)};`
      + `withCompileLock(${JSON.stringify(lockFile)}, () => {`
      + `  writeFileSync(${JSON.stringify(readyFile)}, 'held');`
      + `  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);`
      + `});`,
  ], { stdio: 'ignore', windowsHide: true })
  while (!existsSync(readyFile)) await new Promise(done => setTimeout(done, 15))
  const waited = withCompileLock(lockFile, () => 'after-child-release', { timeoutMs: 10_000 })
  assert.equal(waited, 'after-child-release')
  const code = await new Promise<number | null>(done => child.on('close', done))
  assert.equal(code, 0)
  assert.equal(existsSync(lockFile), false)

  assert.equal(normalizeCompileMode(undefined), 'build')
  assert.equal(normalizeCompileMode('--build'), 'build')
  assert.equal(normalizeCompileMode('--typecheck'), 'typecheck')
})
