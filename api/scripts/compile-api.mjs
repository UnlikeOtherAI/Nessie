import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { hostname } from 'node:os'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as esbuildBuild } from 'esbuild'
import { computeApiExpectedOutputs, readApiBuildConfig } from './compile-api-plan.mjs'
import { copyApiStatic } from './copy-static.mjs'

const apiRoot = fileURLToPath(new URL('../', import.meta.url))
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
const planner = fileURLToPath(new URL('./compile-api-plan.mjs', import.meta.url))
const script = process.argv[1] && resolve(process.argv[1])
const sleepArray = new Int32Array(new SharedArrayBuffer(4))

class MissingOutputError extends Error {}

function sleepSync(ms) {
  if (ms <= 0) return
  Atomics.wait(sleepArray, 0, 0, ms)
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code !== 'ESRCH'
  }
}

export function normalizeCompileMode(arg) {
  if (arg === undefined || arg === 'build' || arg === '--build') return 'build'
  if (arg === 'typecheck' || arg === '--typecheck') return 'typecheck'
  return arg
}

function run(args, capture = false, cwd = apiRoot) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    ...(capture ? { maxBuffer: 32 * 1024 * 1024 } : {}),
  })
  if (result.error) throw result.error
  if (result.status === 0) return result.stdout
  if (capture) {
    // Keep TypeScript's diagnostics while excluding its file inventory from failed-build logs.
    const isEntry = line => isAbsolute(line) && !line.includes(' error TS') && existsSync(line)
    process.stdout.write(result.stdout.split(/\r?\n/).filter(line => !isEntry(line)).join('\n'))
  }
  throw new Error(`API compiler process failed with ${result.signal ?? result.status}`)
}

const normalizePathForCompare = file => {
  const resolved = resolve(file)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function verifyProgram(stdout, expected, apiDirectory = apiRoot) {
  const files = new Set(stdout.split(/\r?\n/).filter(isAbsolute).map(normalizePathForCompare))
  for (const { source, declaration } of expected) {
    const absSource = resolve(apiDirectory, source)
    const absDeclaration = declaration ? resolve(apiDirectory, declaration) : undefined
    const expectedUsed = normalizePathForCompare(absDeclaration ?? absSource)
    if (!files.has(expectedUsed) || (absDeclaration && files.has(normalizePathForCompare(absSource)))) {
      throw new Error('API project did not use the expected source or declaration for ' + source)
    }
  }
}

/** Remove stale emitted artifacts whose source no longer exists in the project. */
export function pruneOrphanOutputs(directory, expectedRelPaths) {
  if (!existsSync(directory)) return []
  const removed = []
  const visit = currentDir => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = resolve(currentDir, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
        if (readdirSync(fullPath).length === 0) {
          rmSync(fullPath, { recursive: true, force: true })
        }
        continue
      }
      const rel = relative(directory, fullPath).replaceAll('\\', '/')
      if (!expectedRelPaths.has(rel)) {
        rmSync(fullPath, { force: true })
        removed.push(rel)
      }
    }
  }
  visit(directory)
  return removed
}

/** Verify every expected compiled JavaScript file exists in the output directory. */
export function verifyApiOutputs(outputDir, expected) {
  for (const { compiled } of expected) {
    if (!existsSync(resolve(outputDir, compiled))) {
      throw new MissingOutputError('Missing API build output ' + compiled)
    }
  }
}

/**
 * Serialize concurrent API compiler runs on the same cache directory via an
 * exclusive lock file with dead-PID and stale-age recovery.
 */
export function withCompileLock(lockFile, fn, options = {}) {
  const {
    staleMs = 10 * 60 * 1000,
    timeoutMs = 10 * 60 * 1000,
    corruptGraceMs = 5_000,
    initialBackoffMs = 25,
    maxBackoffMs = 200,
  } = options

  const token = randomUUID()
  const host = hostname()
  const waitStart = Date.now()
  let delayMs = initialBackoffMs

  mkdirSync(dirname(lockFile), { recursive: true })

  for (;;) {
    const payload = JSON.stringify({ token, pid: process.pid, hostname: host, startedAt: Date.now() }) + '\n'
    try {
      writeFileSync(lockFile, payload, { flag: 'wx' })
      break
    } catch (error) {
      if (error?.code === 'ENOENT') {
        mkdirSync(dirname(lockFile), { recursive: true })
        continue
      }
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error
    }

    let isStale = false
    try {
      const stat = statSync(lockFile)
      const raw = readFileSync(lockFile, 'utf8')
      let parsed = null
      try { parsed = JSON.parse(raw) } catch { /* partially written or corrupt lock */ }
      if (parsed && typeof parsed === 'object') {
        const deadLocalOwner = parsed.hostname === host && Number.isInteger(parsed.pid) && !isPidAlive(parsed.pid)
        const expired = typeof parsed.startedAt === 'number' && Date.now() - parsed.startedAt > staleMs
        isStale = deadLocalOwner || expired
      } else {
        isStale = Date.now() - stat.mtimeMs > corruptGraceMs
      }
    } catch (inspectError) {
      if (inspectError?.code === 'ENOENT') continue
    }

    if (isStale) {
      const trash = `${lockFile}.stale-${randomUUID()}`
      try {
        renameSync(lockFile, trash)
        rmSync(trash, { force: true })
        continue
      } catch (cleanupError) {
        if (cleanupError?.code === 'ENOENT') continue
      }
    }

    if (Date.now() - waitStart >= timeoutMs) {
      throw new Error(`Timed out waiting for API compile lock at ${lockFile}`)
    }
    sleepSync(delayMs)
    delayMs = Math.min(maxBackoffMs, delayMs * 2)
  }

  const releaseLock = () => {
    try {
      const current = JSON.parse(readFileSync(lockFile, 'utf8'))
      if (current?.token === token) {
        const releasing = `${lockFile}.done-${token}`
        try {
          renameSync(lockFile, releasing)
          rmSync(releasing, { force: true })
        } catch {
          rmSync(lockFile, { force: true })
        }
      }
    } catch {
      /* Lock was already removed or replaced. */
    }
  }

  let released = false
  const releaseOnce = () => {
    if (released) return
    released = true
    releaseLock()
  }

  try {
    const result = fn()
    if (result && typeof result.then === 'function') {
      return result.finally(releaseOnce)
    }
    releaseOnce()
    return result
  } catch (error) {
    releaseOnce()
    throw error
  }
}

/** Publish a complete generation and leave the old output recoverable if both moves fail. */
export function publishApiDist(apiDirectory, output, move = renameSync) {
  const dist = resolve(apiDirectory, 'dist')
  const previous = resolve(apiDirectory, '.artifacts', 'api-dist-previous-' + randomUUID())
  try { move(dist, previous) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  try { move(output, dist) }
  catch (error) {
    // Another completed build may have installed its nonempty directory while dist was absent.
    // The filesystem refuses to overwrite that directory, even if it appears just after this check.
    if (existsSync(previous) && !existsSync(dist)) {
      try { move(previous, dist) }
      catch (restore) {
        if (!existsSync(dist)) throw new AggregateError([error, restore], 'Previous API build retained at ' + previous)
      }
    }
    throw error
  }
  rmSync(previous, { recursive: true, force: true })
}

export async function compileApi(modeOrOptions = 'build', maybeOptions = {}) {
  const isObjectArg = modeOrOptions !== null && typeof modeOrOptions === 'object'
  const mode = normalizeCompileMode(isObjectArg ? modeOrOptions.mode : modeOrOptions)
  const options = isObjectArg ? modeOrOptions : (maybeOptions ?? {})
  if (mode !== 'build' && mode !== 'typecheck') throw new Error('Expected build or typecheck')

  const apiDirectory = resolve(options.apiDirectory ?? apiRoot)
  const artifacts = resolve(apiDirectory, '.artifacts')
  const cacheRoot = resolve(artifacts, 'compile-cache')
  const lockFile = resolve(cacheRoot, `${mode}.lock`)

  if (mode === 'build') {
    await withCompileLock(lockFile, async () => {
      const buildConfigPath = resolve(apiDirectory, 'tsconfig.build.json')
      const buildConfig = readApiBuildConfig(apiDirectory)
      const expected = computeApiExpectedOutputs(apiDirectory, buildConfig)
      const entryPoints = expected.map(entry => resolve(apiDirectory, entry.source))
      const sourcemap = buildConfig.options.inlineSourceMap
        ? 'inline'
        : Boolean(buildConfig.options.sourceMap)

      mkdirSync(artifacts, { recursive: true })
      const stageRoot = mkdtempSync(resolve(artifacts, `stage-${process.pid}-`))
      const stageDistDir = resolve(stageRoot, 'dist')
      mkdirSync(stageDistDir, { recursive: true })
      try {
        if (entryPoints.length > 0) {
          await esbuildBuild({
            entryPoints,
            bundle: false,
            format: 'esm',
            platform: 'node',
            target: 'es2022',
            sourcemap,
            outbase: resolve(apiDirectory, 'src'),
            outdir: stageDistDir,
            tsconfig: buildConfigPath,
            logLevel: 'warning',
          })
        }
        verifyApiOutputs(stageDistDir, expected)
        copyApiStatic(stageDistDir)
        publishApiDist(apiDirectory, stageDistDir)
      } finally {
        rmSync(stageRoot, { recursive: true, force: true })
      }
    }, options.lockOptions)
    return
  }

  const cacheDir = resolve(cacheRoot, mode)
  mkdirSync(cacheDir, { recursive: true })

  await withCompileLock(lockFile, () => {
    const servicesOut = resolve(cacheDir, 'services-out')
    const servicesInfo = resolve(cacheDir, 'services.tsbuildinfo')
    const apiInfo = resolve(cacheDir, 'api.tsbuildinfo')

    const resetCache = () => {
      rmSync(servicesInfo, { force: true })
      rmSync(apiInfo, { force: true })
      rmSync(servicesOut, { recursive: true, force: true })
    }

    // If .tsbuildinfo outlived its corresponding emitted tree, discard the orphaned fingerprint first.
    if (existsSync(servicesInfo) && !existsSync(servicesOut)) {
      resetCache()
    }

    const hadWarmCache = existsSync(servicesInfo) || existsSync(apiInfo)

    const executeCompile = () => {
      // The planner exits before checking starts. Each project gets a separate compiler heap.
      run([planner, cacheDir, mode, apiDirectory], false, apiDirectory)
      // Both projects have outgrown the 5 GB heap they began with (December 2026). They run one after the other.
      run(['--max-old-space-size=6144', tsc, '-p', resolve(cacheDir, 'services.json')], false, apiDirectory)

      const expected = JSON.parse(readFileSync(resolve(cacheDir, 'outputs.json'), 'utf8'))
      const expectedDecls = new Set(
        expected
          .filter(entry => entry.declaration)
          .map(entry => relative(servicesOut, resolve(apiDirectory, entry.declaration)).replaceAll('\\', '/')),
      )
      pruneOrphanOutputs(servicesOut, expectedDecls)
      for (const relDecl of expectedDecls) {
        if (!existsSync(resolve(servicesOut, relDecl))) {
          throw new MissingOutputError('Missing API service declaration ' + relDecl)
        }
      }

      const report = run(
        ['--max-old-space-size=6144', tsc, '-p', resolve(cacheDir, 'api.json'), '--listFiles'],
        true,
        apiDirectory,
      )
      verifyProgram(report, expected, apiDirectory)
    }

    try {
      executeCompile()
    } catch (error) {
      if (!(error instanceof MissingOutputError) || !hadWarmCache) throw error
      // Self-heal if incremental metadata skipped an output deleted externally from the cache.
      resetCache()
      executeCompile()
    }
  }, options.lockOptions)
}

if (script === fileURLToPath(import.meta.url)) await compileApi(normalizeCompileMode(process.argv[2]))
