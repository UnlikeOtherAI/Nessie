// Build the original Turbo test graph once, then overlap API and worker only
// when their databases are explicitly isolated. Ordinary pnpm test stays serial.
//
// CI splits the suites across runners instead (`CI_TEST_GROUP`, one leg of the
// Test matrix): dynamic per-component API shards (`prepare-api-tests` ->
// `api-shards`), the worker's unit and database suites, the executor packages,
// and every other package. Per-component API pass keys (`api-comp-v1-<id>-<sha256>`)
// are computed deterministically from git tree/file hashes with zero Postgres
// queries or timestamps.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join, posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  API_COMPONENTS,
  API_COMPONENT_IDS,
  GLOBAL_API_TRIGGER_PATHS,
  classifyApiTestFile,
  resolveAffectedApiComponents,
} from './api-components.mjs'

export const API_SHARDS_PER_COMPONENT = 2

export const SHARED_API_CI_HARNESS_INPUTS = [
  '.github/workflows/ci.yml',
  'api/package.json',
  'api/scripts/run-api-component.mjs',
  'pnpm-lock.yaml',
  'scripts/api-components.mjs',
  'scripts/ci-tests.mjs',
  'turbo.json',
]

export function componentOutputSlug(componentId) {
  return componentId.replaceAll('-', '_')
}

export function testPlan(graph) {
  const tasks = graph.tasks.filter((task) => task.command && task.command !== '<NONEXISTENT>')
  const packages = [...new Set(tasks.filter((task) => task.task === 'test').map((task) => task.package))]
  return {
    builds: [...new Set(tasks.filter((task) => task.task === 'build').map((task) => task.package))],
    groups: [
      { name: 'worker', packages: packages.filter((name) => name === '@nessie/worker'), concurrency: 1 },
      { name: 'api', packages: packages.filter((name) => name === '@nessie/api'), concurrency: 1 },
      { name: 'other', packages: packages.filter((name) => !['@nessie/api', '@nessie/worker'].includes(name)), concurrency: 2 },
    ].filter((group) => group.packages.length),
  }
}

export function validateDatabases(env) {
  const identity = (value) => {
    if (!value) throw new Error('DATABASE_URL and WORKER_TEST_DATABASE_URL are required')
    let url
    try { url = new URL(value) } catch { throw new Error('Invalid test database URL') }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2) {
      throw new Error('Test databases must be named PostgreSQL databases')
    }
    // Require distinct database names even across host aliases/proxies.
    return decodeURIComponent(url.pathname)
  }
  if (identity(env.DATABASE_URL) === identity(env.WORKER_TEST_DATABASE_URL)) {
    throw new Error('Worker and API tests require different database names')
  }
}

function buildConcurrency(env) {
  const concurrency = Number(env.TURBO_CONCURRENCY ?? 2)
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 2) {
    throw new Error('TURBO_CONCURRENCY must be an integer from 1 to 2 for test prerequisite builds')
  }
  return concurrency
}

export async function runTests({ graph, env, run }) {
  validateDatabases(env)
  const plan = testPlan(graph)
  const filters = (packages) => packages.map((name) => `--filter=${name}`)
  if (plan.builds.length) {
    await run(['build', `--concurrency=${buildConcurrency(env)}`, ...filters(plan.builds)], env)
  }
  // --only is safe only here: the complete original graph's builds finished,
  // and the worker gets an exclusive database. Never compile during tests.
  const results = await Promise.allSettled(plan.groups.map((group) => run([
    'test', '--only', '--continue', `--concurrency=${group.concurrency}`, ...filters(group.packages),
  ], { ...env, DATABASE_URL: group.name === 'worker' ? env.WORKER_TEST_DATABASE_URL : env.DATABASE_URL })))
  if (results.some((result) => result.status === 'rejected')) throw new Error('One or more test groups failed')
}

/**
 * The CI test legs: which planned group each draws its packages from, and —
 * for a leg that runs one package's script directly rather than through Turbo
 * — which script, and whether it may be sharded.
 */
export const EXECUTOR_PACKAGES = ['@nessie/executor', '@nessie/executor-manage', '@nessie/mcp-manage']

export const TEST_LEGS = {
  api: { group: 'api', script: 'test', shardable: true },
  'worker-unit': { group: 'worker', script: 'test:unit', shardable: true },
  'worker-db': { group: 'worker', script: 'test:db', shardable: true },
  // Two legs share the planned "other" group, so the local run's grouping and
  // its shared-database ordering stay as they were. The executor packages run
  // one at a time: their suites start real processes (coding-session hosts,
  // agents, PTYs) and wait on them in wall-clock windows, and on a two-vCPU
  // runner another package's database suites beside them starved a session
  // host for half a minute. The leg still ends well inside the longest ones.
  executors: { group: 'other', only: EXECUTOR_PACKAGES, shardable: false, concurrency: 1 },
  other: { group: 'other', except: EXECUTOR_PACKAGES, shardable: false },
}

/** The packages one leg runs, from the full scoped plan; empty when the scope left it nothing. */
export function legPackages(plan, leg) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  const packages = plan.groups.find((group) => group.name === definition.group)?.packages ?? []
  return packages.filter((name) => (
    (!definition.only || definition.only.includes(name)) && !definition.except?.includes(name)
  ))
}

/**
 * A package script with Node's test shard inserted. Only a script that is a
 * plain `node --test` invocation can be split, so a script that grows another
 * shape fails the leg loudly instead of silently running everything n times.
 */
export function shardedScript(script, shard) {
  if (!shard) return script
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(shard)) throw new Error(`Invalid test shard "${shard}"`)
  const [index, total] = shard.split('/').map(Number)
  if (index > total) throw new Error(`Invalid test shard "${shard}"`)
  if (!script?.startsWith('node --test ')) {
    throw new Error(`Cannot shard "${script}": the script must be a plain "node --test" invocation`)
  }
  return script.replace(/^node --test /, `node --test --test-shard=${shard} `)
}

/**
 * Run one leg: build what its tests need, then test. `graph` is the dry run
 * narrowed to the leg's packages, so the builds are exactly its closure.
 * Returns false when the scope left the leg nothing to run.
 */
export async function runLeg({ leg, shard, packages, graph, scripts, env, run, runScript }) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  if (shard && !definition.shardable) throw new Error(`The ${leg} leg cannot be sharded`)
  if (!packages.length) return false
  const filters = (names) => names.map((name) => `--filter=${name}`)
  const builds = testPlan(graph).builds
  if (builds.length) await run(['build', `--concurrency=${buildConcurrency(env)}`, ...filters(builds)], env)
  if (!definition.script) {
    await run(['test', '--only', '--continue', `--concurrency=${definition.concurrency ?? 2}`, ...filters(packages)], env)
    return true
  }
  const [name] = packages
  const directory = graph.tasks.find((task) => task.package === name && task.task === 'test')?.directory
  if (!directory) throw new Error(`No test task for ${name} in the leg's graph`)
  await runScript(directory, shardedScript(scripts(name, directory)[definition.script], shard), env)
  return true
}

export function resolveTurboEnv(args, rawEnv) {
  const env = !rawEnv.CI && !rawEnv.TURBO_CACHE_DIR && !rawEnv.TURBO_API
    ? { ...rawEnv, TURBO_CACHE_DIR: join(homedir(), '.nessie', 'turbo-cache') }
    : rawEnv
  // A test pass is replayed only in CI, where the database is new every run.
  return args[0] === 'test' && !env.CI ? { ...env, TURBO_FORCE: 'true' } : env
}

function turbo(args, env, capture = false) {
  return new Promise((resolve, reject) => {
    const forced = resolveTurboEnv(args, env)
    // Calling the JS entry avoids shell quoting and Windows .cmd spawning.
    const child = spawn(process.execPath, ['node_modules/turbo/bin/turbo', 'run', ...args], {
      env: forced, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', windowsHide: true,
    })
    let output = ''
    if (capture) child.stdout.on('data', (chunk) => { output += chunk })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve(output) : reject(new Error(`Turbo ${args[0]} failed (${code})`)))
  })
}

// These are trusted package.json scripts. Use the host shell, like pnpm run,
// without spawning a Windows .cmd shim as an executable or requiring POSIX sh.
export function packageScript(directory, script, env) {
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
  const scriptEnv = {
    ...env,
    [pathKey]: [resolve(directory, 'node_modules/.bin'), resolve('node_modules/.bin'),
      dirname(process.execPath), env[pathKey] ?? ''].join(delimiter),
  }
  return new Promise((resolve, reject) => {
    const child = spawn(script, {
      cwd: directory, env: scriptEnv, shell: true, stdio: 'inherit', windowsHide: true,
    })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`"${script}" failed (${code})`)))
  })
}

/**
 * What a leg that runs a package script would test, as one key: Turbo's hash
 * of the package's test task — its files, the packages it depends on, the
 * declared environment and the migrations — with the script and the shard.
 * Turbo replays an unchanged task by itself; a script it does not run needs
 * this to be skipped the same way. Empty for a leg Turbo runs, or with
 * nothing in scope.
 */
export function legPassKey({ leg, shard, packages, graph, scripts }) {
  const definition = TEST_LEGS[leg]
  if (!definition) throw new Error(`Unknown CI test leg "${leg}"`)
  if (!definition.script || !packages.length) return ''
  const [name] = packages
  const task = graph.tasks.find((entry) => entry.package === name && entry.task === 'test')
  if (!task?.hash) return ''
  const script = shardedScript(scripts(name, task.directory)[definition.script], shard)
  return createHash('sha256').update(JSON.stringify([leg, task.hash, script])).digest('hex')
}

async function mainLeg(leg, env, keyOnly = false) {
  const shard = env.CI_TEST_SHARD?.trim() || undefined
  const scope = (env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
  const plan = testPlan(JSON.parse(await turbo(['test', ...scope, '--dry-run=json'], env, true)))
  const packages = legPackages(plan, leg)
  if (!packages.length) {
    if (keyOnly) return
    console.log(`No ${leg} tests are in this change's scope; nothing to run.`)
    return
  }
  const graph = JSON.parse(await turbo(['test', ...packages.map((name) => `--filter=${name}`), '--dry-run=json'], env, true))
  const manifests = new Map()
  for (const task of graph.tasks.filter((entry) => entry.task === 'test' && packages.includes(entry.package))) {
    manifests.set(task.package, JSON.parse(await readFile(join(task.directory, 'package.json'), 'utf8')).scripts ?? {})
  }
  if (keyOnly) {
    const key = legPassKey({ graph, leg, packages, scripts: (name) => manifests.get(name) ?? {}, shard })
    if (leg === 'api' && !key) throw new Error('Selected API suite has no test input hash')
    console.log(`key=${key}`)
    return
  }
  await runLeg({
    env,
    graph,
    leg,
    packages,
    run: turbo,
    runScript: packageScript,
    scripts: (name) => manifests.get(name) ?? {},
    shard,
  })
}

const GLOBAL_DIRS = GLOBAL_API_TRIGGER_PATHS.filter((pattern) => pattern.endsWith('/'))
const GLOBAL_EXACT = new Set(GLOBAL_API_TRIGGER_PATHS.filter((pattern) => !pattern.endsWith('/') && !pattern.includes('*')))
const GLOBAL_GLOBS = GLOBAL_API_TRIGGER_PATHS.filter((pattern) => pattern.includes('*'))
const NON_API_PATTERNS = [
  ...GLOBAL_API_TRIGGER_PATHS,
  ...API_COMPONENTS.flatMap((component) => [
    ...component.ownedPaths,
    ...component.sharedTriggerPaths,
    ...component.docsFixtures,
  ]),
].filter((pattern) => !pattern.startsWith('api/'))
const NON_API_DIRS = NON_API_PATTERNS.filter((pattern) => pattern.endsWith('/'))
const NON_API_EXACT = new Set(NON_API_PATTERNS.filter((pattern) => !pattern.endsWith('/') && !pattern.includes('*')))
const NON_API_GLOBS = NON_API_PATTERNS.filter((pattern) => pattern.includes('*'))
const COMPONENT_MATCHERS = API_COMPONENTS.map((component) => {
  const all = [...component.ownedPaths, ...component.sharedTriggerPaths, ...component.docsFixtures]
  return {
    id: component.id,
    exact: new Set(all.filter((pattern) => !pattern.endsWith('/') && !pattern.includes('*'))),
    dirs: all.filter((pattern) => pattern.endsWith('/')),
    globs: all
      .filter((pattern) => pattern.includes('*'))
      .map((pattern) => ({ prefix: pattern.slice(0, pattern.indexOf('*')), pattern })),
  }
})
const SINGLE_FILE_COMPONENT_CACHE = new Map()

function normalizePosixPath(filePath) {
  let normalized = String(filePath).trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
  if (normalized.startsWith('/')) normalized = normalized.slice(1)
  return normalized
}

export function affectedApiComponentsForSingleFile(rawFile) {
  const filePath = normalizePosixPath(rawFile)
  if (!filePath) return []
  const cached = SINGLE_FILE_COMPONENT_CACHE.get(filePath)
  if (cached) return cached

  let resolved
  if (
    GLOBAL_EXACT.has(filePath)
    || GLOBAL_DIRS.some((dir) => filePath.startsWith(dir))
    || GLOBAL_GLOBS.some((glob) => posix.matchesGlob(filePath, glob))
  ) {
    resolved = API_COMPONENT_IDS
  } else if (
    !filePath.startsWith('api/')
    && !NON_API_EXACT.has(filePath)
    && !NON_API_DIRS.some((dir) => filePath.startsWith(dir))
    && !NON_API_GLOBS.some((glob) => posix.matchesGlob(filePath, glob))
  ) {
    resolved = []
  } else if (filePath.startsWith('api/test/') && filePath.endsWith('.test.ts')) {
    try {
      resolved = [classifyApiTestFile(filePath)]
    } catch {
      resolved = API_COMPONENT_IDS
    }
  } else if (!filePath.startsWith('api/src/services/')) {
    const matched = []
    for (const matcher of COMPONENT_MATCHERS) {
      const hit = matcher.exact.has(filePath)
        || matcher.dirs.some((dir) => filePath.startsWith(dir))
        || matcher.globs.some(({ prefix, pattern }) => filePath.startsWith(prefix) && posix.matchesGlob(filePath, pattern))
      if (hit) matched.push(matcher.id)
    }
    resolved = matched.length === 0 && filePath.startsWith('api/') ? API_COMPONENT_IDS : matched
  } else {
    resolved = resolveAffectedApiComponents([filePath])
  }

  SINGLE_FILE_COMPONENT_CACHE.set(filePath, resolved)
  return resolved
}

export function gitBlobHash(content) {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content)
  return createHash('sha1').update(`blob ${buffer.byteLength}\0`).update(buffer).digest('hex')
}

function tryGitOutput(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return null
  }
}

const SKIP_WALK_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.turbo', '.artifacts', 'target'])

function walkWorkingTreeHashes(rootDir, prefix = '', out = new Map()) {
  if (!existsSync(rootDir)) return out
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (SKIP_WALK_DIRS.has(entry.name)) continue
    const fullPath = join(rootDir, entry.name)
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      walkWorkingTreeHashes(fullPath, relPath, out)
    } else if (entry.isFile()) {
      out.set(relPath, gitBlobHash(readFileSync(fullPath)))
    }
  }
  return out
}

function overlayGitStatus(repoDir, prefix, map) {
  const statusOut = tryGitOutput(['status', '--porcelain', '-z', '--untracked-files=all'], repoDir)
  if (!statusOut) return
  const tokens = statusOut.split('\0')
  let idx = 0
  while (idx < tokens.length) {
    const token = tokens[idx]
    idx += 1
    if (!token) continue
    const status = token.slice(0, 2)
    const rawPath = token.slice(3)
    const relPath = normalizePosixPath(prefix ? `${prefix}/${rawPath}` : rawPath)
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') {
      const oldRawPath = tokens[idx]
      idx += 1
      if (oldRawPath) {
        map.delete(normalizePosixPath(prefix ? `${prefix}/${oldRawPath}` : oldRawPath))
      }
    }
    const fullPath = join(repoDir, rawPath)
    if (existsSync(fullPath) && statSync(fullPath).isFile()) {
      map.set(relPath, gitBlobHash(readFileSync(fullPath)))
    } else if (status[0] === 'D' || status[1] === 'D' || !existsSync(fullPath)) {
      map.delete(relPath)
    }
  }
}

function readGitTreeHashes(repoDir, prefix = '', out = new Map()) {
  const treeOut = tryGitOutput(['ls-tree', '-r', '-z', 'HEAD'], repoDir)
  if (treeOut === null) return null
  for (const record of treeOut.split('\0')) {
    if (!record) continue
    const tabIndex = record.indexOf('\t')
    if (tabIndex === -1) continue
    const meta = record.slice(0, tabIndex).split(/\s+/)
    const mode = meta[0]
    const hash = meta[2]
    const rawPath = record.slice(tabIndex + 1)
    const relPath = normalizePosixPath(prefix ? `${prefix}/${rawPath}` : rawPath)
    if (mode === '160000') {
      const subDir = join(repoDir, rawPath)
      if (existsSync(join(subDir, '.git')) && readGitTreeHashes(subDir, relPath, out) !== null) {
        overlayGitStatus(subDir, relPath, out)
      } else {
        out.set(relPath, hash)
      }
    } else {
      out.set(relPath, hash)
    }
  }
  overlayGitStatus(repoDir, prefix, out)
  return out
}

export function collectRepositoryFileHashes({ cwd = process.cwd(), entries } = {}) {
  const map = new Map()
  if (entries !== undefined) {
    const iterable = entries instanceof Map || Array.isArray(entries) ? entries : Object.entries(entries)
    for (const [rawPath, hash] of iterable) {
      const relPath = normalizePosixPath(rawPath)
      if (relPath) map.set(relPath, String(hash))
    }
    return map
  }

  const resolvedCwd = resolve(cwd)
  const topLevel = tryGitOutput(['rev-parse', '--show-toplevel'], resolvedCwd)?.trim()
  const isGitRoot = topLevel && resolve(topLevel) === resolvedCwd
  if (isGitRoot && readGitTreeHashes(resolvedCwd, '', map) !== null) {
    for (const harnessFile of SHARED_API_CI_HARNESS_INPUTS) {
      if (!map.has(harnessFile)) {
        const fullPath = join(resolvedCwd, harnessFile)
        if (existsSync(fullPath) && statSync(fullPath).isFile()) {
          map.set(harnessFile, gitBlobHash(readFileSync(fullPath)))
        }
      }
    }
    return map
  }

  return walkWorkingTreeHashes(resolvedCwd, '', map)
}

export function computeApiComponentPassKeys({
  cwd = process.cwd(),
  entries,
  components = API_COMPONENT_IDS,
} = {}) {
  for (const id of components) {
    if (!API_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown API component "${id}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`)
    }
  }
  if (components.length === 0) return {}
  const fileHashes = collectRepositoryFileHashes({ cwd, entries })
  const sortedEntries = [...fileHashes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const buckets = new Map(components.map((id) => [id, []]))
  const harnessSet = new Set(SHARED_API_CI_HARNESS_INPUTS)

  for (const [filePath, hash] of sortedEntries) {
    if (harnessSet.has(filePath)) {
      for (const bucket of buckets.values()) bucket.push([filePath, hash])
      continue
    }
    const owners = affectedApiComponentsForSingleFile(filePath)
    for (const id of owners) {
      const bucket = buckets.get(id)
      if (bucket) bucket.push([filePath, hash])
    }
  }

  const keys = {}
  for (const id of components) {
    const digest = createHash('sha256')
      .update(JSON.stringify({ schema: 'api-comp-v1', component: id, inputs: buckets.get(id) }))
      .digest('hex')
    keys[id] = `api-comp-v1-${id}-${digest}`
  }
  return keys
}

export function apiComponentPassKey(componentId, options = {}) {
  return computeApiComponentPassKeys({ ...options, components: [componentId] })[componentId]
}

export function shouldBypassApiPassCache(env = process.env) {
  if (env.GITHUB_EVENT_NAME === 'schedule') return true
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    return String(env.CI_FORCE_FULL ?? 'true').trim().toLowerCase() !== 'false'
  }
  return ['1', 'true'].includes(String(env.CI_BYPASS_API_CACHE ?? '').trim().toLowerCase())
}

function validateShardFormat(shard) {
  const trimmed = String(shard ?? '').trim()
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(trimmed)) {
    throw new Error(`Invalid test shard "${shard}"`)
  }
  const [index, total] = trimmed.split('/').map(Number)
  if (index > total) {
    throw new Error(`Invalid test shard "${shard}"`)
  }
  return trimmed
}

export function buildApiShardMatrix({
  affectedComponents,
  passKeys,
  cacheHits = {},
  bypassCache = false,
  shardsPerComponent = API_SHARDS_PER_COMPONENT,
}) {
  if (!Array.isArray(affectedComponents)) {
    throw new TypeError('affectedComponents must be an array')
  }
  if (!Number.isInteger(shardsPerComponent) || shardsPerComponent < 1) {
    throw new Error('shardsPerComponent must be a positive integer')
  }
  const selectedSet = new Set()
  for (const id of affectedComponents) {
    if (!API_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown API component "${id}"`)
    }
    selectedSet.add(id)
  }
  const ordered = API_COMPONENT_IDS.filter((id) => selectedSet.has(id))
  const cachedComponents = []
  const uncachedComponents = []
  const include = []

  for (const id of ordered) {
    const key = passKeys?.[id]
    if (!key || !new RegExp(`^api-comp-v1-${id}-[0-9a-f]{64}$`).test(key)) {
      throw new Error(`Missing or invalid pass key for API component "${id}"`)
    }
    const hit = !bypassCache && (cacheHits[id] === true || cacheHits[id] === 'true')
    if (hit) {
      cachedComponents.push(id)
      continue
    }
    uncachedComponents.push(id)
    for (let index = 1; index <= shardsPerComponent; index += 1) {
      include.push({
        component: id,
        shard: `${index}/${shardsPerComponent}`,
        shard_slug: `${index}-of-${shardsPerComponent}`,
        pass_key: key,
      })
    }
  }

  return {
    hasShards: include.length > 0,
    cachedComponents,
    uncachedComponents,
    matrix: { include },
  }
}

export function buildApiComponentCommand({ componentId, shard, repoRoot = process.cwd() }) {
  if (!API_COMPONENT_IDS.includes(componentId)) {
    throw new Error(`Unknown API component "${componentId}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`)
  }
  const normalizedShard = shard ? validateShardFormat(shard) : undefined
  const resolvedRoot = resolve(repoRoot)
  const runnerScript = resolve(resolvedRoot, 'api/scripts/run-api-component.mjs')
  const args = [runnerScript, componentId, ...(normalizedShard ? [`--shard=${normalizedShard}`] : [])]
  return {
    executable: process.execPath,
    args,
    cwd: resolvedRoot,
  }
}

export function runApiComponentShard({
  componentId,
  shard,
  env = process.env,
  repoRoot = process.cwd(),
  spawnImpl = spawn,
}) {
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required for an API test shard')
  }
  const plan = buildApiComponentCommand({ componentId, shard, repoRoot })
  return new Promise((resolveRun, rejectRun) => {
    const child = spawnImpl(plan.executable, plan.args, {
      cwd: plan.cwd,
      env,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    })
    child.on('error', rejectRun)
    child.on('close', (code) => {
      if (code === 0) resolveRun()
      else rejectRun(new Error(`API component "${componentId}" shard "${shard ?? 'all'}" failed (${code})`))
    })
  })
}

export function writeApiShardReceipt({ outDir, componentId, shard, passKey, sha }) {
  if (!API_COMPONENT_IDS.includes(componentId)) {
    throw new Error(`Unknown API component "${componentId}"`)
  }
  const validShard = validateShardFormat(shard)
  if (!passKey || !new RegExp(`^api-comp-v1-${componentId}-[0-9a-f]{64}$`).test(passKey)) {
    throw new Error(`Invalid pass key for API component "${componentId}"`)
  }
  if (!sha || !String(sha).trim()) {
    throw new Error('sha is required for an API shard receipt')
  }
  const slug = validShard.replace('/', '-of-')
  const resolvedOutDir = resolve(outDir)
  mkdirSync(resolvedOutDir, { recursive: true })
  const receiptPath = join(resolvedOutDir, `${componentId}__shard-${slug}.json`)
  writeFileSync(receiptPath, JSON.stringify({
    component: componentId,
    shard: validShard,
    passKey,
    sha: String(sha).trim(),
  }))
  return receiptPath
}

export function verifyApiTestGate({
  scopeResult,
  preparedResult,
  apiShardsResult,
  testLegsResult,
  hasShards,
  affectedComponents,
  cachedComponents = [],
  componentPassKeys = {},
  bypassCache = false,
  shardReceiptsDir,
  sha,
  passMarkersDir,
  shardsPerComponent = API_SHARDS_PER_COMPONENT,
}) {
  if (scopeResult !== 'success') throw new Error(`CI scope job did not succeed (${scopeResult})`)
  if (testLegsResult !== 'success') throw new Error(`Test legs job did not succeed (${testLegsResult})`)
  if (preparedResult !== 'success') throw new Error(`Prepare API tests job did not succeed (${preparedResult})`)

  const expectsShards = hasShards === true || hasShards === 'true'
  if (expectsShards && apiShardsResult !== 'success') {
    throw new Error(`API shards job did not succeed (${apiShardsResult})`)
  }
  if (!expectsShards && apiShardsResult !== 'skipped') {
    throw new Error(`Expected api-shards to be skipped when hasShards is false, got "${apiShardsResult}"`)
  }
  if (!Array.isArray(affectedComponents)) {
    throw new TypeError('affectedComponents must be an array')
  }
  for (const id of affectedComponents) {
    if (!API_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown API component "${id}" in affectedComponents`)
    }
  }
  if (bypassCache && cachedComponents.length > 0) {
    throw new Error('Cached API component receipts are forbidden when cache bypass is active')
  }

  const cachedSet = new Set(cachedComponents)
  const freshlyVerified = []
  const expectedSha = sha ? String(sha).trim() : ''

  for (const id of affectedComponents) {
    const expectedKey = componentPassKeys[id]
    if (!expectedKey || !new RegExp(`^api-comp-v1-${id}-[0-9a-f]{64}$`).test(expectedKey)) {
      throw new Error(`Missing or invalid pass key for expected component "${id}"`)
    }
    if (!bypassCache && cachedSet.has(id)) {
      continue
    }
    if (!shardReceiptsDir) {
      throw new Error(`shardReceiptsDir is required to verify freshly run component "${id}"`)
    }
    for (let index = 1; index <= shardsPerComponent; index += 1) {
      const shard = `${index}/${shardsPerComponent}`
      const receiptPath = join(shardReceiptsDir, `${id}__shard-${index}-of-${shardsPerComponent}.json`)
      if (!existsSync(receiptPath)) {
        throw new Error(`Missing API shard verification receipt for ${id} (${shard})`)
      }
      let receipt
      try {
        receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
      } catch (error) {
        throw new Error(`Invalid API shard receipt JSON for ${id} (${shard}): ${error.message}`)
      }
      if (receipt.component !== id || receipt.shard !== shard || receipt.passKey !== expectedKey) {
        throw new Error(`Mismatched API shard receipt for ${id} (${shard})`)
      }
      if (expectedSha && receipt.sha !== expectedSha) {
        throw new Error(`SHA mismatch in API shard receipt for ${id} (${shard})`)
      }
    }
    freshlyVerified.push(id)
  }

  if (passMarkersDir) {
    for (const id of freshlyVerified) {
      const markerDir = join(passMarkersDir, id)
      mkdirSync(markerDir, { recursive: true })
      writeFileSync(join(markerDir, 'passed'), JSON.stringify({
        component: id,
        passKey: componentPassKeys[id],
        sha: expectedSha,
      }))
    }
  }

  return {
    verifiedComponents: [...affectedComponents],
    freshlyVerified,
    saveKeys: Object.fromEntries(freshlyVerified.map((id) => [id, componentPassKeys[id]])),
  }
}

function parseJsonArrayEnv(rawValue, fallback = []) {
  const trimmed = String(rawValue ?? '').trim()
  if (!trimmed) return fallback
  const parsed = JSON.parse(trimmed)
  if (!Array.isArray(parsed)) throw new Error('Expected JSON array in environment variable')
  return parsed
}

function writeCiOutputs(entries, env = process.env) {
  const lines = Object.entries(entries).map(([key, value]) => `${key}=${value}`).join('\n') + '\n'
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, lines)
  } else {
    process.stdout.write(lines)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const leg = process.env.CI_TEST_GROUP?.trim()
    if (process.argv.includes('--api-pass-keys')) {
      const affected = process.env.AFFECTED_API_COMPONENTS !== undefined
        ? parseJsonArrayEnv(process.env.AFFECTED_API_COMPONENTS, [])
        : [...API_COMPONENT_IDS]
      const bypass = shouldBypassApiPassCache(process.env)
      const keys = computeApiComponentPassKeys({ components: affected })
      const outputs = {
        bypass_cache: bypass ? 'true' : 'false',
        component_keys: JSON.stringify(keys),
        ...Object.fromEntries(API_COMPONENT_IDS.map((id) => [`key_${componentOutputSlug(id)}`, keys[id] ?? ''])),
      }
      writeCiOutputs(outputs, process.env)
    } else if (process.argv.includes('--api-shard-matrix')) {
      const affected = parseJsonArrayEnv(process.env.AFFECTED_API_COMPONENTS, [])
      const passKeys = JSON.parse(process.env.COMPONENT_PASS_KEYS?.trim() || '{}')
      const bypassCache = process.env.BYPASS_CACHE === 'true'
      const cacheHits = Object.fromEntries(API_COMPONENT_IDS.map((id) => {
        const envKey = `CACHE_HIT_${componentOutputSlug(id).toUpperCase()}`
        return [id, process.env[envKey] === 'true']
      }))
      const result = buildApiShardMatrix({
        affectedComponents: affected,
        passKeys,
        cacheHits,
        bypassCache,
      })
      writeCiOutputs({
        has_shards: result.hasShards ? 'true' : 'false',
        cached_components: JSON.stringify(result.cachedComponents),
        uncached_components: JSON.stringify(result.uncachedComponents),
        matrix: JSON.stringify(result.matrix),
      }, process.env)
    } else if (process.argv.includes('--prepared-api-shard')) {
      const componentId = process.env.CI_API_COMPONENT?.trim()
      const shard = process.env.CI_TEST_SHARD?.trim()
      if (!process.env.DATABASE_URL?.trim()) throw new Error('DATABASE_URL is required for an API test shard')
      if (!shard) throw new Error('CI_TEST_SHARD is required')
      if (!componentId) throw new Error('CI_API_COMPONENT is required')
      await runApiComponentShard({ componentId, shard, env: process.env })
    } else if (process.argv.includes('--write-shard-receipt')) {
      const outFlagIndex = process.argv.indexOf('--out')
      const outInline = process.argv.find((arg) => arg.startsWith('--out='))
      const outDir = outFlagIndex !== -1
        ? process.argv[outFlagIndex + 1]
        : outInline
          ? outInline.slice('--out='.length)
          : process.env.SHARD_RECEIPTS_DIR
      if (!outDir) throw new Error('--out or SHARD_RECEIPTS_DIR is required')
      writeApiShardReceipt({
        outDir,
        componentId: process.env.CI_API_COMPONENT?.trim(),
        shard: process.env.CI_TEST_SHARD?.trim(),
        passKey: process.env.CI_API_PASS_KEY?.trim(),
        sha: process.env.GITHUB_SHA?.trim(),
      })
    } else if (process.argv.includes('--verify-test-gate')) {
      const affected = parseJsonArrayEnv(process.env.AFFECTED_API_COMPONENTS, [])
      const cached = parseJsonArrayEnv(process.env.CACHED_API_COMPONENTS, [])
      const componentPassKeys = JSON.parse(process.env.COMPONENT_PASS_KEYS?.trim() || '{}')
      const verified = verifyApiTestGate({
        scopeResult: process.env.SCOPE_RESULT?.trim(),
        preparedResult: process.env.PREPARED_RESULT?.trim(),
        apiShardsResult: process.env.API_SHARDS_RESULT?.trim(),
        testLegsResult: process.env.TEST_LEGS_RESULT?.trim(),
        hasShards: process.env.HAS_SHARDS?.trim(),
        affectedComponents: affected,
        cachedComponents: cached,
        componentPassKeys,
        bypassCache: process.env.BYPASS_CACHE === 'true',
        shardReceiptsDir: process.env.SHARD_RECEIPTS_DIR?.trim(),
        sha: process.env.GITHUB_SHA?.trim(),
        passMarkersDir: process.env.PASS_MARKERS_DIR?.trim(),
      })
      process.stderr.write(
        `Verified test gate for ${verified.verifiedComponents.length} API component(s): `
        + `${verified.verifiedComponents.join(', ') || '(none)'}; `
        + `freshly ran: ${verified.freshlyVerified.join(', ') || '(none)'}\n`,
      )
      writeCiOutputs(
        Object.fromEntries(API_COMPONENT_IDS.map((id) => [`save_${componentOutputSlug(id)}`, verified.saveKeys[id] ?? ''])),
        process.env,
      )
    } else if (leg) {
      await mainLeg(leg, process.env, process.argv.includes('--pass-key'))
    } else {
      validateDatabases(process.env)
      const scope = (process.env.TURBO_SCOPE ?? '').split(/\s+/).filter(Boolean)
      const graph = JSON.parse(await turbo(['test', ...scope, ...process.argv.slice(2), '--dry-run=json'], process.env, true))
      await runTests({ graph, env: process.env, run: turbo })
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
