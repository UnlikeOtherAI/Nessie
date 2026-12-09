import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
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
import { isAbsolute, relative, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { computeApiExpectedOutputs, writeApiCompilePlan } from '../scripts/compile-api-plan.mjs'
import { compileApi, normalizeCompileMode, publishApiDist, withCompileLock } from '../scripts/compile-api.mjs'

const apiRoot = resolve(import.meta.dirname, '..')

function fixture(t: TestContext) {
  const artifacts = resolve(apiRoot, '.artifacts')
  mkdirSync(artifacts, { recursive: true })
  const path = mkdtempSync(resolve(artifacts, 'api-compiler-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function listRelativeFiles(rootDir: string): string[] {
  if (!existsSync(rootDir)) return []
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else {
        files.push(relative(rootDir, full).replaceAll('\\', '/'))
      }
    }
  }
  walk(rootDir)
  return files.sort()
}

function assertNoAbsolutePaths(raw: string, root: string, label: string) {
  const lowerRaw = raw.toLowerCase()
  const nativeRoot = root.toLowerCase()
  const posixRoot = root.replaceAll('\\', '/').toLowerCase()
  assert.equal(lowerRaw.includes(nativeRoot), false, `${label} must not contain native worktree path`)
  assert.equal(lowerRaw.includes(posixRoot), false, `${label} must not contain POSIX worktree path`)
  if (/^[a-z]:/i.test(root)) {
    const drivePrefix = `${root.slice(0, 2).toLowerCase()}`
    assert.equal(lowerRaw.includes(drivePrefix), false, `${label} must not contain Windows drive prefix`)
  }
}

function writeMinimalApiFixture(
  root: string,
  files: Record<string, string>,
  extraCompilerOptions: Record<string, unknown> = {},
) {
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
        ...extraCompilerOptions,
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

test('computeApiExpectedOutputs and typecheck plan retain public paths without leaking absolute paths', t => {
  const scratch = fixture(t)
  const readConfig = (path: string) => {
    const result = ts.getParsedCommandLineOfConfigFile(path, undefined, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: error => assert.fail(String(error.messageText)),
    })
    assert.ok(result && result.errors.length === 0)
    return result
  }
  const base = readConfig(resolve(apiRoot, 'tsconfig.build.json'))
  const expectedOutputs = computeApiExpectedOutputs(apiRoot)
  assert.ok(expectedOutputs.length > 0)
  for (const entry of expectedOutputs) {
    assert.equal(isAbsolute(entry.source), false, `source must be relative: ${entry.source}`)
    assert.equal(isAbsolute(entry.compiled), false, `compiled must be relative: ${entry.compiled}`)
    assert.equal(entry.source.endsWith('.d.ts'), false)
    assert.equal(entry.source.endsWith('.test.ts'), false)
  }
  const expectedCompiled = expectedOutputs.map(entry => entry.compiled).sort()
  assert.ok(expectedCompiled.includes('index.js'))
  assert.ok(expectedCompiled.includes('server.js'))

  const generation = resolve(scratch, 'typecheck')
  mkdirSync(generation)
  writeApiCompilePlan(apiRoot, generation, 'typecheck')
  const servicesRaw = readFileSync(resolve(generation, 'services.json'), 'utf8')
  const mainRaw = readFileSync(resolve(generation, 'api.json'), 'utf8')
  const outputsRaw = readFileSync(resolve(generation, 'outputs.json'), 'utf8')
  assertNoAbsolutePaths(servicesRaw, apiRoot, 'services.json')
  assertNoAbsolutePaths(mainRaw, apiRoot, 'api.json')
  assertNoAbsolutePaths(outputsRaw, apiRoot, 'outputs.json')
  assertNoAbsolutePaths(servicesRaw, generation, 'services.json cache')
  assertNoAbsolutePaths(mainRaw, generation, 'api.json cache')
  assertNoAbsolutePaths(outputsRaw, generation, 'outputs.json cache')

  const services = readConfig(resolve(generation, 'services.json'))
  const main = readConfig(resolve(generation, 'api.json'))
  assert.equal(services.options.composite, true)
  assert.equal(services.options.emitDeclarationOnly, true)
  assert.ok(services.options.types?.includes('@fastify/cookie'))
  assert.ok(services.options.types?.includes('@fastify/multipart'))
  assert.equal(main.options.incremental, true)
  assert.equal(main.options.noEmit, true)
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
  assert.deepEqual(output.map(entry => ({ source: entry.source, compiled: entry.compiled })), expectedOutputs)
  for (const entry of output) {
    if (entry.declaration) {
      assert.equal(isAbsolute(entry.declaration), false, `declaration must be relative: ${entry.declaration}`)
    }
  }
  const referenced = output.filter(file => file.declaration).map(file => resolve(apiRoot, file.source))
  const implementation = services.fileNames.filter(file => !file.endsWith('.d.ts')).map(file => resolve(file))
  assert.deepEqual(new Set(referenced), new Set(implementation))
  assert.ok(referenced.includes(resolve(apiRoot, 'src/services/finance-money/exact.ts')))
  assert.ok(referenced.includes(resolve(apiRoot, 'src/contracts/shared.ts')))
  assert.ok(referenced.includes(resolve(apiRoot, 'src/services/executor-assignment-people.ts')))
  assert.ok(!referenced.includes(resolve(apiRoot, 'src/index.ts')))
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

test('compileApi build emits exact unbundled ESM tree with static assets and passes node --check', async t => {
  const root = fixture(t)
  const fixtureFiles = {
    'src/types/ambient.d.ts': 'declare global { const __FIXTURE__: boolean }\nexport {}\n',
    'src/contracts/shared.ts': 'export interface SharedMeta { version: number }\nexport const SHARED_VERSION = 7\n',
    'src/services/math.ts': [
      "import { SHARED_VERSION, type SharedMeta } from '../contracts/shared.js'",
      "export const value = (): SharedMeta['version'] => SHARED_VERSION",
      '',
    ].join('\n'),
    'src/routes/ping.ts': "export const ping = () => 'pong'\n",
    'src/routes/ping.test.ts': "import { ping } from './ping.js'\nexport const check = () => ping()\n",
    'src/index.ts': [
      "import { value } from './services/math.js'",
      "import { ping } from './routes/ping.js'",
      'export const out = () => `${value()}:${ping()}`',
      '',
    ].join('\n'),
  }
  writeMinimalApiFixture(root, fixtureFiles)

  await compileApi({ mode: 'build', apiDirectory: root })

  const distFiles = listRelativeFiles(resolve(root, 'dist'))
  assert.deepEqual(distFiles, [
    'contracts/shared.js',
    'index.js',
    'newsletter-embed/embed.js',
    'routes/ping.js',
    'services/math.js',
  ])
  for (const rel of distFiles) {
    const check = spawnSync(process.execPath, ['--check', resolve(root, 'dist', rel)], {
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.equal(check.status, 0, check.stderr || check.stdout)
  }

  const loaded = await import(pathToFileURL(resolve(root, 'dist/index.js')).href) as { out: () => string }
  assert.equal(loaded.out(), '7:pong')
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build.lock')), false)
  assert.equal(readdirSync(resolve(root, '.artifacts')).some(name => name.startsWith('stage-')), false)

  // Respect sourceMap when enabled in tsconfig.build.json.
  writeMinimalApiFixture(root, fixtureFiles, { sourceMap: true })
  await compileApi({ mode: 'build', apiDirectory: root })
  assert.deepEqual(listRelativeFiles(resolve(root, 'dist')), [
    'contracts/shared.js',
    'contracts/shared.js.map',
    'index.js',
    'index.js.map',
    'newsletter-embed/embed.js',
    'routes/ping.js',
    'routes/ping.js.map',
    'services/math.js',
    'services/math.js.map',
  ])
})

test('compileApi build removes deleted sources cleanly and preserves dist on failure', async t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_ID = "s"\n',
    'src/services/keep.ts': "import { SHARED_ID } from '../contracts/shared.js'\nexport const keep = () => SHARED_ID\n",
    'src/services/obsolete.ts': 'export const obsolete = () => 1\n',
    'src/routes/stale-route.ts': 'export const staleRoute = () => true\n',
    'src/index.ts': [
      "import { keep } from './services/keep.js'",
      "import { staleRoute } from './routes/stale-route.js'",
      'export const main = () => `${keep()}:${staleRoute()}`',
      '',
    ].join('\n'),
  })

  await compileApi({ mode: 'build', apiDirectory: root })
  assert.equal(existsSync(resolve(root, 'dist/services/obsolete.js')), true)
  assert.equal(existsSync(resolve(root, 'dist/routes/stale-route.js')), true)

  rmSync(resolve(root, 'src/services/obsolete.ts'))
  rmSync(resolve(root, 'src/routes/stale-route.ts'))
  writeFileSync(
    resolve(root, 'src/index.ts'),
    "import { keep } from './services/keep.js'\nexport const main = () => keep()\n",
  )

  await compileApi({ mode: 'build', apiDirectory: root })
  assert.deepEqual(listRelativeFiles(resolve(root, 'dist')), [
    'contracts/shared.js',
    'index.js',
    'newsletter-embed/embed.js',
    'services/keep.js',
  ])
  assert.equal(existsSync(resolve(root, 'dist/routes')), false)

  const previousIndex = readFileSync(resolve(root, 'dist/index.js'), 'utf8')
  writeFileSync(resolve(root, 'src/index.ts'), 'export const broken = (\n')
  await assert.rejects(() => compileApi({ mode: 'build', apiDirectory: root }))
  assert.equal(readFileSync(resolve(root, 'dist/index.js'), 'utf8'), previousIndex)
  assert.equal(existsSync(resolve(root, '.artifacts/compile-cache/build.lock')), false)
  assert.equal(readdirSync(resolve(root, '.artifacts')).some(name => name.startsWith('stage-')), false)
})

test('compileApi typecheck reuses incremental tsbuildinfo, keeps paths portable, and prunes orphans', async t => {
  const root = fixture(t)
  writeMinimalApiFixture(root, {
    'src/contracts/shared.ts': 'export const SHARED_ID = "s"\n',
    'src/services/keep.ts': "import { SHARED_ID } from '../contracts/shared.js'\nexport const keep = () => SHARED_ID\n",
    'src/services/untouched.ts': 'export const untouched = (): string => "ok"\n',
    'src/services/obsolete.ts': 'export const obsolete = () => 1\n',
    'src/routes/ping.ts': "export const ping = () => 'pong'\n",
    'src/index.ts': [
      "import { keep } from './services/keep.js'",
      "import { untouched } from './services/untouched.js'",
      "import { ping } from './routes/ping.js'",
      'export const main = () => `${keep()}:${untouched()}:${ping()}`',
      '',
    ].join('\n'),
  })

  await compileApi({ mode: 'typecheck', apiDirectory: root })

  const cacheDir = resolve(root, '.artifacts/compile-cache/typecheck')
  const untouchedDecl = resolve(cacheDir, 'services-out/services/untouched.d.ts')
  const keepDecl = resolve(cacheDir, 'services-out/services/keep.d.ts')
  assert.equal(existsSync(resolve(cacheDir, 'services.tsbuildinfo')), true)
  assert.equal(existsSync(resolve(cacheDir, 'api.tsbuildinfo')), true)
  assert.equal(existsSync(resolve(cacheDir, 'services-out/services/obsolete.d.ts')), true)
  assert.equal(existsSync(untouchedDecl), true)
  assert.equal(existsSync(resolve(cacheDir, 'output')), false)
  assert.equal(existsSync(resolve(root, 'dist')), false)

  for (const fileName of ['services.tsbuildinfo', 'api.tsbuildinfo', 'services.json', 'api.json', 'outputs.json']) {
    assertNoAbsolutePaths(readFileSync(resolve(cacheDir, fileName), 'utf8'), root, fileName)
  }

  // Backdate an untouched declaration and edit keep.ts; warm incremental run preserves untouched mtime.
  const backdated = new Date(Date.now() - 120_000)
  utimesSync(untouchedDecl, backdated, backdated)
  const recordedMtime = Math.trunc(statSync(untouchedDecl).mtimeMs)

  rmSync(resolve(root, 'src/services/obsolete.ts'))
  writeFileSync(resolve(root, 'src/services/keep.ts'), 'export const keep = (): number => 42\n')

  await compileApi({ mode: 'typecheck', apiDirectory: root })

  assert.equal(existsSync(resolve(cacheDir, 'services-out/services/obsolete.d.ts')), false)
  assert.equal(existsSync(keepDecl), true)
  assert.match(readFileSync(keepDecl, 'utf8'), /number/)
  assert.equal(Math.trunc(statSync(untouchedDecl).mtimeMs), recordedMtime)
  assertNoAbsolutePaths(readFileSync(resolve(cacheDir, 'services.tsbuildinfo'), 'utf8'), root, 'warm services')
  assertNoAbsolutePaths(readFileSync(resolve(cacheDir, 'api.tsbuildinfo'), 'utf8'), root, 'warm api')

  // Self-heal if a cached service declaration is deleted externally.
  rmSync(keepDecl)
  await compileApi({ mode: 'typecheck', apiDirectory: root })
  assert.equal(existsSync(keepDecl), true)
})

test('withCompileLock and compileApi recover dead-PID locks, serialize processes, and clean up failures', async t => {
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

  await assert.rejects(() => withCompileLock(lockFile, async () => {
    await new Promise(done => setTimeout(done, 20))
    throw new Error('async-boom')
  }), /async-boom/)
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

  // End-to-end compileApi('build', ...) recovers from a dead-PID build.lock.
  const buildRoot = fixture(t)
  writeMinimalApiFixture(buildRoot, {
    'src/index.ts': 'export const ok = true\n',
  })
  const buildLock = resolve(buildRoot, '.artifacts/compile-cache/build.lock')
  mkdirSync(resolve(buildLock, '..'), { recursive: true })
  writeFileSync(buildLock, JSON.stringify({
    token: 'dead-build',
    pid: 999_999_999,
    hostname: hostname(),
    startedAt: Date.now(),
  }))
  await compileApi('build', { apiDirectory: buildRoot })
  assert.equal(existsSync(resolve(buildRoot, 'dist/index.js')), true)
  assert.equal(existsSync(buildLock), false)

  assert.equal(normalizeCompileMode(undefined), 'build')
  assert.equal(normalizeCompileMode('--build'), 'build')
  assert.equal(normalizeCompileMode('--typecheck'), 'typecheck')
})
