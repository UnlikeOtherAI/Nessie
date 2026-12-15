// Build the original Turbo test graph once, then overlap API and worker only
// when their databases are explicitly isolated. Ordinary pnpm test stays serial.
//
// CI splits the suites across runners instead (`CI_TEST_GROUP`, one leg of the
// Test matrix): dynamic per-component API shards (`prepare-api-tests` ->
// `api-shards`), DB-free worker unit component tests (`worker-unit`),
// admin unit component tests (`admin-unit`), the executor packages, and every
// other package (worker DB suites run locally). Per-component pass keys
// (`api-comp-v1-<id>-<sha256>`, `worker-comp-v1-<id>-<sha256>`,
// `admin-comp-v1-<id>-<sha256>`) are computed deterministically from git
// tree/file hashes with zero Postgres queries or timestamps.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  API_COMPONENTS,
  API_COMPONENT_IDS,
  GLOBAL_API_TRIGGER_PATHS,
  classifyApiTestFile,
  resolveAffectedApiComponents,
} from './api-components.mjs'
import {
  ADMIN_COMPONENTS,
  ADMIN_COMPONENT_IDS,
  GLOBAL_ADMIN_TRIGGER_PATHS,
  classifyAdminUnitTestFile,
} from './admin-components.mjs'
import {
  DB_WORKER_TRIGGER_PATHS,
  GLOBAL_WORKER_TRIGGER_PATHS,
  WORKER_COMPONENTS,
  WORKER_COMPONENT_IDS,
  WORKER_DB_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
  classifyWorkerTestFile,
} from './worker-components.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_ADMIN_RUN_TESTS_PATH = resolve(REPO_ROOT, 'admin/scripts/run-tests.mjs')
const adminRunTestsModule = existsSync(DEFAULT_ADMIN_RUN_TESTS_PATH)
  ? await import(pathToFileURL(DEFAULT_ADMIN_RUN_TESTS_PATH).href)
  : null

export const API_SHARDS_PER_COMPONENT = 2
export const MAX_API_CI_SHARDS = 12
export const SERIAL_API_COMPONENT_SHARDS = Object.freeze({
  't3-sessions': 2,
  comms: 2,
})

// Relative DB execution weight per API component (real DB test file counts,
// with serial `t3-sessions` weighted 3x) so packed DB shards balance cleanly.
const API_COMPONENT_WEIGHTS = {
  't3-sessions': 225,
  comms: 129,
  'work-boards': 91,
  foundation: 86,
  'mcp-integrations': 86,
  finance: 84,
  agents: 80,
  knowledge: 69,
  conversations: 60,
  'billing-ops': 49,
}

export const SHARED_API_CI_HARNESS_INPUTS = [
  '.github/workflows/ci.yml',
  'api/package.json',
  'api/scripts/run-api-component.mjs',
  'pnpm-lock.yaml',
  'scripts/api-components.mjs',
  'scripts/ci-tests.mjs',
  'turbo.json',
]

export const SHARED_WORKER_CI_HARNESS_INPUTS = [
  '.github/workflows/ci.yml',
  'pnpm-lock.yaml',
  'scripts/ci-tests.mjs',
  'scripts/worker-components.mjs',
  'turbo.json',
  'worker/package.json',
  'worker/scripts/run-worker-component.mjs',
]

export const SHARED_ADMIN_CI_HARNESS_INPUTS = [
  '.github/workflows/ci.yml',
  'admin/package.json',
  'admin/scripts/run-tests.mjs',
  'pnpm-lock.yaml',
  'scripts/admin-components.mjs',
  'scripts/ci-tests.mjs',
  'turbo.json',
]

const ALL_CI_HARNESS_INPUTS = [
  ...new Set([
    ...SHARED_API_CI_HARNESS_INPUTS,
    ...SHARED_WORKER_CI_HARNESS_INPUTS,
    ...SHARED_ADMIN_CI_HARNESS_INPUTS,
  ]),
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

async function prepareTestInputs(packages, env, run) {
  if (packages.includes('@nessie/t3-session-source') || packages.includes('@nessie/executor')) {
    await run(['prepare:engine', '--filter=@nessie/t3-session-source'], env)
  }
}

export async function runTests({ graph, env, run }) {
  validateDatabases(env)
  const plan = testPlan(graph)
  const filters = (packages) => packages.map((name) => `--filter=${name}`)
  if (plan.builds.length) {
    await run(['build', `--concurrency=${buildConcurrency(env)}`, ...filters(plan.builds)], env)
  }
  await prepareTestInputs(plan.groups.flatMap(group => group.packages), env, run)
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
export const EXECUTOR_PACKAGES = ['@nessie/executor', '@nessie/executor-manage', '@nessie/mcp-manage', '@nessie/t3-session-source']

export const TEST_LEGS = {
  api: { group: 'api', script: 'test', shardable: true },
  'worker-unit': { group: 'worker', script: 'test:unit', shardable: true },
  'admin-unit': { group: 'other', only: ['@nessie/admin'], shardable: false },
  'team-admin-unit': { group: 'other', only: ['@nessie/team-admin'], script: 'test:unit', shardable: false },
  'team-admin-db': { group: 'other', only: ['@nessie/team-admin'], script: 'test:db', shardable: true },
  // Executor packages (including t3-session-source) run one at a time in their
  // own leg: their suites start real coding-session hosts, agents and PTYs.
  executors: { group: 'other', only: EXECUTOR_PACKAGES, shardable: false, concurrency: 1 },
  other: { group: 'other', except: [...EXECUTOR_PACKAGES, '@nessie/admin', '@nessie/team-admin'], shardable: false },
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
  if (script?.startsWith('node scripts/run-tests.mjs ')) {
    return `${script} --shard=${shard}`
  }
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
    await prepareTestInputs(packages, env, run)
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
  if (leg === 'worker-unit' || leg === 'admin-unit') {
    if (keyOnly) {
      const key = computeComponentLegPassKey({ leg, shard, env })
      if (key) console.log(`key=${key}`)
      return
    }
    const ran = await runComponentLeg({ leg, shard, env })
    if (!ran) console.log(`No ${leg} tests are in this change's scope; nothing to run.`)
    return
  }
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
    for (const harnessFile of ALL_CI_HARNESS_INPUTS) {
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

function compilePathMatchers(patterns) {
  return {
    exact: new Set(patterns.filter((pattern) => !pattern.endsWith('/') && !pattern.includes('*'))),
    dirs: patterns.filter((pattern) => pattern.endsWith('/') && !pattern.includes('*')),
    globs: patterns
      .filter((pattern) => pattern.includes('*'))
      .map((pattern) => ({
        prefix: pattern.slice(0, pattern.indexOf('*')),
        pattern: pattern.endsWith('/') ? `${pattern}**` : pattern,
      })),
  }
}

function matchesCompiled(filePath, matcher) {
  return matcher.exact.has(filePath)
    || matcher.dirs.some((dir) => filePath === dir.slice(0, -1) || filePath.startsWith(dir))
    || matcher.globs.some(({ prefix, pattern }) => filePath.startsWith(prefix) && posix.matchesGlob(filePath, pattern))
}

const WORKER_GLOBAL_MATCHER = compilePathMatchers(GLOBAL_WORKER_TRIGGER_PATHS)
const WORKER_DB_MATCHER = compilePathMatchers(DB_WORKER_TRIGGER_PATHS)
const NON_WORKER_TRIGGER_MATCHER = compilePathMatchers([
  ...GLOBAL_WORKER_TRIGGER_PATHS,
  ...DB_WORKER_TRIGGER_PATHS,
  ...WORKER_COMPONENTS.flatMap((component) => [
    ...component.ownedPaths,
    ...component.sharedTriggerPaths,
    ...component.docsFixtures,
  ]),
].filter((pattern) => !pattern.startsWith('worker/')))
const WORKER_COMPONENT_MATCHERS = WORKER_COMPONENTS.map((component) => ({
  id: component.id,
  matcher: compilePathMatchers([
    ...component.ownedPaths,
    ...component.sharedTriggerPaths,
    ...component.docsFixtures,
  ]),
}))
const WORKER_SINGLE_FILE_COMPONENT_CACHE = new Map()

export function affectedWorkerComponentsForSingleFile(rawFile) {
  const filePath = normalizePosixPath(rawFile)
  if (!filePath) return []
  const cached = WORKER_SINGLE_FILE_COMPONENT_CACHE.get(filePath)
  if (cached) return cached

  let resolved
  if ((filePath.startsWith('worker/src/') || filePath.startsWith('worker/test/')) && filePath.endsWith('.test.ts')) {
    try {
      resolved = [classifyWorkerTestFile(filePath)]
    } catch {
      resolved = WORKER_COMPONENT_IDS
    }
  } else if (matchesCompiled(filePath, WORKER_GLOBAL_MATCHER)) {
    resolved = WORKER_COMPONENT_IDS
  } else if (!filePath.startsWith('worker/') && !matchesCompiled(filePath, NON_WORKER_TRIGGER_MATCHER)) {
    resolved = []
  } else {
    const affected = new Set()
    let matchedAnyComponent = false
    if (matchesCompiled(filePath, WORKER_DB_MATCHER)) {
      for (const id of WORKER_DB_COMPONENT_IDS) affected.add(id)
      matchedAnyComponent = true
    }
    for (const entry of WORKER_COMPONENT_MATCHERS) {
      if (matchesCompiled(filePath, entry.matcher)) {
        affected.add(entry.id)
        matchedAnyComponent = true
      }
    }
    resolved = !matchedAnyComponent && filePath.startsWith('worker/')
      ? WORKER_COMPONENT_IDS
      : WORKER_COMPONENT_IDS.filter((id) => affected.has(id))
  }

  WORKER_SINGLE_FILE_COMPONENT_CACHE.set(filePath, resolved)
  return resolved
}

export function computeWorkerComponentPassKeys({
  cwd = process.cwd(),
  entries,
  components = WORKER_COMPONENT_IDS,
} = {}) {
  for (const id of components) {
    if (!WORKER_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown worker component "${id}". Expected one of: ${WORKER_COMPONENT_IDS.join(', ')}`)
    }
  }
  if (components.length === 0) return {}
  const fileHashes = collectRepositoryFileHashes({ cwd, entries })
  const sortedEntries = [...fileHashes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const buckets = new Map(components.map((id) => [id, []]))
  const harnessSet = new Set(SHARED_WORKER_CI_HARNESS_INPUTS)

  for (const [filePath, hash] of sortedEntries) {
    if (harnessSet.has(filePath)) {
      for (const bucket of buckets.values()) bucket.push([filePath, hash])
      continue
    }
    const owners = affectedWorkerComponentsForSingleFile(filePath)
    for (const id of owners) {
      const bucket = buckets.get(id)
      if (bucket) bucket.push([filePath, hash])
    }
  }

  const keys = {}
  for (const id of components) {
    const digest = createHash('sha256')
      .update(JSON.stringify({ schema: 'worker-comp-v1', component: id, inputs: buckets.get(id) }))
      .digest('hex')
    keys[id] = `worker-comp-v1-${id}-${digest}`
  }
  return keys
}

export function workerComponentPassKey(componentId, options = {}) {
  return computeWorkerComponentPassKeys({ ...options, components: [componentId] })[componentId]
}

const ADMIN_GLOBAL_MATCHER = compilePathMatchers(GLOBAL_ADMIN_TRIGGER_PATHS)
const ADMIN_COMPONENT_MATCHERS = ADMIN_COMPONENTS.map((component) => ({
  id: component.id,
  matcher: compilePathMatchers([...component.ownedPaths, ...component.sharedTriggerPaths]),
}))

function isAdminPureDocPath(filePath) {
  if (filePath === 'AGENTS.md' || filePath.startsWith('docs/') || filePath.startsWith('memory/')) return true
  return filePath.endsWith('.md') && !/(?:^|\/)(?:test|tests|fixtures|__fixtures__)\//.test(filePath)
}

function isAdminE2ePath(filePath) {
  return filePath === 'admin/e2e' || filePath.startsWith('admin/e2e/')
}

function resolveAdminGraph(resolvedCwd, memoize = true) {
  const resolvedAdminDir = resolve(resolvedCwd, 'admin')
  if (!existsSync(resolve(resolvedAdminDir, 'test')) || !adminRunTestsModule?.buildAdminUnitTestGraph) {
    return { resolvedAdminDir, graph: null }
  }
  return {
    resolvedAdminDir,
    graph: adminRunTestsModule.buildAdminUnitTestGraph({
      adminDir: resolvedAdminDir,
      repoRoot: resolvedCwd,
      memoize,
    }),
  }
}

function resolveAdminFileOwners(filePath, { resolvedCwd, resolvedAdminDir, graph }) {
  if (!filePath || isAdminE2ePath(filePath) || isAdminPureDocPath(filePath)) return []
  if (matchesCompiled(filePath, ADMIN_GLOBAL_MATCHER)) return ADMIN_COMPONENT_IDS

  if (filePath.startsWith('admin/test/') && /\.test\.tsx?$/.test(filePath)) {
    const adminRel = filePath.slice('admin/'.length)
    const absPath = resolve(resolvedAdminDir, adminRel)
    if (graph) {
      if (graph.uiTestSet.has(adminRel)) return []
      if (!graph.unitTestSet.has(adminRel) && existsSync(absPath) && graph.classifier.isFileUi(absPath)) return []
    }
    const owners = new Set()
    try {
      owners.add(classifyAdminUnitTestFile(filePath))
    } catch {
      return ADMIN_COMPONENT_IDS
    }
    if (graph) {
      for (const dep of graph.findReverseDependentUnitTests([absPath])) {
        try {
          owners.add(classifyAdminUnitTestFile(dep))
        } catch {
          return ADMIN_COMPONENT_IDS
        }
      }
    }
    return ADMIN_COMPONENT_IDS.filter((id) => owners.has(id))
  }

  const owners = new Set()
  let matchedAnyComponent = false
  for (const entry of ADMIN_COMPONENT_MATCHERS) {
    if (matchesCompiled(filePath, entry.matcher)) {
      owners.add(entry.id)
      matchedAnyComponent = true
    }
  }

  const absPath = filePath.startsWith('admin/')
    ? resolve(resolvedAdminDir, filePath.slice('admin/'.length))
    : resolve(resolvedCwd, filePath)

  let hasReverseDeps = false
  if (graph) {
    const dependents = graph.findReverseDependentUnitTests([absPath])
    if (dependents.length > 0) {
      hasReverseDeps = true
      for (const dep of dependents) {
        try {
          owners.add(classifyAdminUnitTestFile(dep))
        } catch {
          return ADMIN_COMPONENT_IDS
        }
      }
    }
  }

  if (filePath.startsWith('admin/') && !matchedAnyComponent && !hasReverseDeps) {
    const isUiHelper = filePath.startsWith('admin/test/')
      && graph
      && existsSync(absPath)
      && graph.classifier.isFileUi(absPath)
    if (isUiHelper) return []
    return ADMIN_COMPONENT_IDS
  }

  return ADMIN_COMPONENT_IDS.filter((id) => owners.has(id))
}

export function affectedAdminComponentsForSingleFile(rawFile, { cwd, memoize = true } = {}) {
  const filePath = normalizePosixPath(rawFile)
  if (!filePath) return []
  const resolvedCwd = resolve(cwd ?? (existsSync(resolve(process.cwd(), 'admin/test')) ? process.cwd() : REPO_ROOT))
  const context = resolveAdminGraph(resolvedCwd, memoize)
  return resolveAdminFileOwners(filePath, { resolvedCwd, ...context })
}

export function computeAdminComponentPassKeys({
  cwd,
  entries,
  components = ADMIN_COMPONENT_IDS,
  memoize = true,
} = {}) {
  for (const id of components) {
    if (!ADMIN_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown admin component "${id}". Expected one of: ${ADMIN_COMPONENT_IDS.join(', ')}`)
    }
  }
  if (components.length === 0) return {}
  const defaultCwd = existsSync(resolve(process.cwd(), 'admin/test')) ? process.cwd() : REPO_ROOT
  const resolvedCwd = resolve(cwd ?? (entries !== undefined ? defaultCwd : process.cwd()))
  const { resolvedAdminDir, graph } = resolveAdminGraph(resolvedCwd, memoize)
  const fileHashes = collectRepositoryFileHashes({ cwd: resolvedCwd, entries })
  const sortedEntries = [...fileHashes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const buckets = new Map(components.map((id) => [id, []]))
  const harnessSet = new Set(SHARED_ADMIN_CI_HARNESS_INPUTS)

  for (const [filePath, hash] of sortedEntries) {
    if (harnessSet.has(filePath)) {
      for (const bucket of buckets.values()) bucket.push([filePath, hash])
      continue
    }
    const owners = resolveAdminFileOwners(filePath, { resolvedCwd, resolvedAdminDir, graph })
    for (const id of owners) {
      const bucket = buckets.get(id)
      if (bucket) bucket.push([filePath, hash])
    }
  }

  const keys = {}
  for (const id of components) {
    const digest = createHash('sha256')
      .update(JSON.stringify({ schema: 'admin-comp-v1', component: id, inputs: buckets.get(id) }))
      .digest('hex')
    keys[id] = `admin-comp-v1-${id}-${digest}`
  }
  return keys
}

export function adminComponentPassKey(componentId, options = {}) {
  return computeAdminComponentPassKeys({ ...options, components: [componentId] })[componentId]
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

function buildComponentShardMatrix({
  affectedComponents,
  componentIds,
  familyLabel,
  passKeys,
  keyPrefix,
  shardsForComponent,
  cacheHits = {},
  bypassCache = false,
  componentById = null,
}) {
  if (!Array.isArray(affectedComponents)) {
    throw new TypeError('affectedComponents must be an array')
  }
  const selectedSet = new Set()
  for (const id of affectedComponents) {
    if (!componentIds.includes(id)) {
      throw new Error(`Unknown ${familyLabel} component "${id}"`)
    }
    selectedSet.add(id)
  }
  const ordered = componentIds.filter((id) => selectedSet.has(id))
  const cachedComponents = []
  const uncachedComponents = []
  const include = []

  for (const id of ordered) {
    const key = passKeys?.[id]
    if (!key || !new RegExp(`^${keyPrefix}-${id}-[0-9a-f]{64}$`).test(key)) {
      throw new Error(`Missing or invalid pass key for ${familyLabel} component "${id}"`)
    }
    const shardsPerComponent = shardsForComponent(id)
    if (!Number.isInteger(shardsPerComponent) || shardsPerComponent < 1) {
      throw new Error(`shardsForComponent("${id}") must return a positive integer`)
    }
    const hit = !bypassCache && (cacheHits[id] === true || cacheHits[id] === 'true')
    if (hit) {
      cachedComponents.push(id)
      continue
    }
    uncachedComponents.push(id)
    const component = componentById?.get(id)
    for (let index = 1; index <= shardsPerComponent; index += 1) {
      include.push({
        component: id,
        shard: `${index}/${shardsPerComponent}`,
        shard_slug: `${index}-of-${shardsPerComponent}`,
        pass_key: key,
        ...(componentById ? { requires_db: Boolean(component?.requiresDb) } : {}),
      })
    }
  }

  return {
    hasShards: include.length > 0,
    ...(componentById ? { hasDbShards: include.some((entry) => entry.requires_db) } : {}),
    cachedComponents,
    uncachedComponents,
    matrix: { include },
  }
}

export function buildApiShardMatrix({
  affectedComponents,
  passKeys,
  cacheHits = {},
  bypassCache = false,
  shardsPerComponent = API_SHARDS_PER_COMPONENT,
}) {
  if (!Number.isInteger(shardsPerComponent) || shardsPerComponent < 1) {
    throw new Error('shardsPerComponent must be a positive integer')
  }
  return buildComponentShardMatrix({
    affectedComponents,
    componentIds: API_COMPONENT_IDS,
    familyLabel: 'API',
    passKeys,
    keyPrefix: 'api-comp-v1',
    shardsForComponent: () => shardsPerComponent,
    cacheHits,
    bypassCache,
  })
}

// A small PR pays for one database restore. Large batches use the existing
// component packer, which needs up to four serial shards plus a parallel bucket.
export function focusedApiShardBudget(dbFiles) {
  if (dbFiles <= 40) return 1
  return Math.min(MAX_API_CI_SHARDS, Math.max(5, Math.ceil(dbFiles / 30)))
}

export function buildPackedApiShardMatrix({
  affectedComponents,
  passKeys,
  cacheHits = {},
  bypassCache = false,
  maxShards = MAX_API_CI_SHARDS,
  mode = 'db',
}) {
  if (!Number.isInteger(maxShards) || maxShards < 1) {
    throw new Error('maxShards must be a positive integer')
  }
  const base = buildComponentShardMatrix({
    affectedComponents,
    componentIds: API_COMPONENT_IDS,
    familyLabel: 'API',
    passKeys,
    keyPrefix: 'api-comp-v1',
    shardsForComponent: () => 1,
    cacheHits,
    bypassCache,
  })
  if (base.uncachedComponents.length === 0) {
    return {
      hasShards: false,
      cachedComponents: base.cachedComponents,
      uncachedComponents: [],
      matrix: { include: [] },
    }
  }
  const serialShards = []
  const parallelComponents = []
  for (const id of base.uncachedComponents) {
    const splitCount = maxShards >= 2 ? (SERIAL_API_COMPONENT_SHARDS[id] ?? 0) : 0
    if (splitCount > 1) {
      for (let i = 1; i <= splitCount; i += 1) {
        serialShards.push({
          component: id,
          shard: `${i}/${splitCount}`,
          shard_slug: `${id}-${i}-of-${splitCount}`,
          shard_label: `${id} (${i}/${splitCount})`,
          pass_key: passKeys[id],
          component_keys: JSON.stringify({ [id]: passKeys[id] }),
          mode,
        })
      }
    } else {
      parallelComponents.push(id)
    }
  }
  const parallelBudget = Math.max(1, maxShards - serialShards.length)
  const bucketCount = Math.min(parallelComponents.length, parallelBudget)
  const buckets = Array.from({ length: bucketCount }, () => ({ weight: 0, components: [] }))
  const sorted = [...parallelComponents].sort(
    (a, b) => (API_COMPONENT_WEIGHTS[b] ?? 120) - (API_COMPONENT_WEIGHTS[a] ?? 120),
  )
  for (const id of sorted) {
    buckets.sort((a, b) => a.weight - b.weight)
    buckets[0].components.push(id)
    buckets[0].weight += API_COMPONENT_WEIGHTS[id] ?? 120
  }
  const totalMatrixShards = buckets.length + serialShards.length
  const include = [
    ...buckets.map((bucket, idx) => {
      const ordered = API_COMPONENT_IDS.filter((id) => bucket.components.includes(id))
      const shardIndex = idx + 1
      return {
        component: ordered.join(','),
        shard: '1/1',
        shard_slug: `packed-${shardIndex}-of-${totalMatrixShards}`,
        shard_label: `${shardIndex}/${totalMatrixShards} (${ordered.join(', ')})`,
        pass_key: ordered.length === 1 ? passKeys[ordered[0]] : '',
        component_keys: JSON.stringify(Object.fromEntries(ordered.map((id) => [id, passKeys[id]]))),
        mode,
      }
    }),
    ...serialShards.map((entry, idx) => ({
      ...entry,
      shard_label: `${buckets.length + idx + 1}/${totalMatrixShards} (${entry.shard_label})`,
    })),
  ]
  return {
    hasShards: include.length > 0,
    cachedComponents: base.cachedComponents,
    uncachedComponents: base.uncachedComponents,
    matrix: { include },
  }
}

export function buildApiComponentCommand({ componentId, shard, mode = 'all', repoRoot = process.cwd() }) {
  const ids = String(componentId ?? '').split(',').map((id) => id.trim()).filter(Boolean)
  if (ids.length === 0) {
    throw new Error(`Unknown API component "${componentId}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`)
  }
  for (const id of ids) {
    if (!API_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown API component "${id}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`)
    }
  }
  const normalizedShard = shard && shard !== '1/1' ? validateShardFormat(shard) : undefined
  const resolvedRoot = resolve(repoRoot)
  const runnerScript = resolve(resolvedRoot, 'api/scripts/run-api-component.mjs')
  const args = [
    runnerScript,
    ids.join(','),
    ...(mode && mode !== 'all' ? [`--mode=${mode}`] : []),
    ...(normalizedShard ? [`--shard=${normalizedShard}`] : []),
  ]
  return {
    executable: process.execPath,
    args,
    cwd: resolvedRoot,
  }
}

function spawnNodeScript(args, { cwd, env, label, spawnImpl = spawn }) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawnImpl(process.execPath, args, {
      cwd,
      env,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    })
    child.on('error', rejectRun)
    child.on('close', (code, signal) => {
      if (code === 0) resolveRun()
      else rejectRun(new Error(signal ? `${label} killed (${signal})` : `${label} failed (${code})`))
    })
  })
}

export function resolveSelectedWorkerComponents(leg, rawAffected) {
  if (leg !== 'worker-unit') throw new Error(`Leg "${leg}" is not a CI worker unit component leg`)
  const trimmed = String(rawAffected ?? '').trim()
  if (!trimmed) return [...WORKER_UNIT_COMPONENT_IDS]
  const parsed = parseJsonArrayEnv(trimmed, [])
  const selectedSet = new Set()
  for (const id of parsed) {
    if (!WORKER_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown worker component "${id}"`)
    }
    selectedSet.add(id)
  }
  return WORKER_UNIT_COMPONENT_IDS.filter((id) => selectedSet.has(id))
}

export function resolveSelectedAdminComponents(rawAffected) {
  const trimmed = String(rawAffected ?? '').trim()
  if (!trimmed) return [...ADMIN_COMPONENT_IDS]
  const parsed = parseJsonArrayEnv(trimmed, [])
  const selectedSet = new Set()
  for (const id of parsed) {
    if (!ADMIN_COMPONENT_IDS.includes(id)) {
      throw new Error(`Unknown admin component "${id}"`)
    }
    selectedSet.add(id)
  }
  return ADMIN_COMPONENT_IDS.filter((id) => selectedSet.has(id))
}

export function computeComponentLegPassKey({
  leg,
  shard,
  env = process.env,
  cwd,
  entries,
  memoize = true,
}) {
  const rawShard = String(shard ?? env.CI_TEST_SHARD ?? '').trim()
  if (leg === 'admin-unit') {
    if (rawShard) throw new Error('The admin-unit leg cannot be sharded')
    const selectedIds = resolveSelectedAdminComponents(env.AFFECTED_ADMIN_COMPONENTS)
    if (selectedIds.length === 0) return ''
    const passKeys = computeAdminComponentPassKeys({ cwd, entries, components: selectedIds, memoize })
    return createHash('sha256')
      .update(JSON.stringify([leg, '', ...selectedIds.map((id) => passKeys[id])]))
      .digest('hex')
  }
  if (leg === 'worker-unit') {
    const normalizedShard = rawShard ? validateShardFormat(rawShard) : ''
    const selectedIds = resolveSelectedWorkerComponents(leg, env.AFFECTED_WORKER_COMPONENTS)
    if (selectedIds.length === 0) return ''
    const passKeys = computeWorkerComponentPassKeys({ cwd, entries, components: selectedIds })
    return createHash('sha256')
      .update(JSON.stringify([leg, normalizedShard, ...selectedIds.map((id) => passKeys[id])]))
      .digest('hex')
  }
  throw new Error(`Leg "${leg}" does not use component pass keys`)
}

export async function runComponentLeg({
  leg,
  shard,
  env = process.env,
  repoRoot = process.cwd(),
  run = turbo,
  spawnImpl = spawn,
}) {
  const rawShard = String(shard ?? env.CI_TEST_SHARD ?? '').trim()
  const resolvedRoot = resolve(repoRoot)

  if (leg === 'admin-unit') {
    if (rawShard) throw new Error('The admin-unit leg cannot be sharded')
    const selectedIds = resolveSelectedAdminComponents(env.AFFECTED_ADMIN_COMPONENTS)
    if (selectedIds.length === 0) return false
    await run(['build', `--concurrency=${buildConcurrency(env)}`, '--filter=@nessie/admin^...'], env)
    const childEnv = { ...env }
    delete childEnv.DATABASE_URL
    await spawnNodeScript(
      ['scripts/run-tests.mjs', 'unit', `--component=${selectedIds.join(',')}`],
      {
        cwd: resolve(resolvedRoot, 'admin'),
        env: childEnv,
        label: `Admin unit component(s) "${selectedIds.join(',')}"`,
        spawnImpl,
      },
    )
    return true
  }

  if (leg === 'worker-unit') {
    const normalizedShard = rawShard ? validateShardFormat(rawShard) : undefined
    const selectedIds = resolveSelectedWorkerComponents(leg, env.AFFECTED_WORKER_COMPONENTS)
    if (selectedIds.length === 0) return false
    await run(
      [
        'build',
        `--concurrency=${buildConcurrency(env)}`,
        '--filter=@nessie/worker...',
        '--filter=@nessie/local-inference-host...',
      ],
      env,
    )
    const childEnv = { ...env }
    delete childEnv.DATABASE_URL
    const runnerScript = resolve(resolvedRoot, 'worker/scripts/run-worker-component.mjs')
    for (const id of selectedIds) {
      await spawnNodeScript(
        [runnerScript, id, ...(normalizedShard ? [`--shard=${normalizedShard}`] : [])],
        {
          cwd: resolvedRoot,
          env: childEnv,
          label: `Worker component "${id}" shard "${normalizedShard ?? 'all'}"`,
          spawnImpl,
        },
      )
    }
    return true
  }

  throw new Error(`Leg "${leg}" is not a component leg`)
}

export async function runApiComponentShard({
  componentId,
  shard,
  mode = 'all',
  env = process.env,
  repoRoot = process.cwd(),
  spawnImpl = spawn,
}) {
  if (mode !== 'unit' && !env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required for an API test shard')
  }
  const plan = buildApiComponentCommand({ componentId, shard, mode, repoRoot })
  const childEnv = mode === 'unit' ? { ...env } : env
  if (mode === 'unit') delete childEnv.DATABASE_URL
  return spawnNodeScript(plan.args, {
    cwd: plan.cwd,
    env: childEnv,
    label: `API component "${componentId}" (${mode}) shard "${shard ?? 'all'}"`,
    spawnImpl,
  })
}

function writeShardReceiptFile({
  familyLabel,
  validIds,
  keyPrefix,
  expectedTotalShards,
  kind,
  outDir,
  componentId,
  shard,
  passKey,
  sha,
}) {
  if (!validIds.includes(componentId)) {
    throw new Error(`Unknown ${familyLabel} component "${componentId}"`)
  }
  const validShard = validateShardFormat(shard)
  if (expectedTotalShards !== undefined && Number(validShard.split('/')[1]) !== expectedTotalShards) {
    throw new Error(
      `Invalid shard total in "${validShard}" for ${familyLabel} component "${componentId}" (expected ${expectedTotalShards})`,
    )
  }
  if (!passKey || !new RegExp(`^${keyPrefix}-${componentId}-[0-9a-f]{64}$`).test(passKey)) {
    throw new Error(`Invalid pass key for ${familyLabel} component "${componentId}"`)
  }
  if (!sha || !String(sha).trim()) {
    throw new Error(`sha is required for ${familyLabel === 'API' ? 'an API' : 'a worker'} shard receipt`)
  }
  const slug = validShard.replace('/', '-of-')
  const resolvedOutDir = resolve(outDir)
  mkdirSync(resolvedOutDir, { recursive: true })
  const receiptPath = join(resolvedOutDir, `${componentId}__shard-${slug}.json`)
  writeFileSync(receiptPath, JSON.stringify({
    ...(kind ? { kind } : {}),
    component: componentId,
    shard: validShard,
    passKey,
    sha: String(sha).trim(),
  }))
  return receiptPath
}

export function writeApiShardReceipt({ outDir, componentId, shard, passKey, sha }) {
  return writeShardReceiptFile({
    familyLabel: 'API',
    validIds: API_COMPONENT_IDS,
    keyPrefix: 'api-comp-v1',
    outDir,
    componentId,
    shard,
    passKey,
    sha,
  })
}

function verifyComponentFamilyGate({
  familyLabel,
  jobLabel,
  shardsResult,
  hasShards,
  affectedComponents,
  cachedComponents = [],
  validIds,
  keyPrefix,
  shardsForComponent,
  componentPassKeys = {},
  bypassCache = false,
  shardReceiptsDir,
  expectedSha,
  passMarkersDir,
}) {
  const expectsShards = hasShards === true || hasShards === 'true'
  if (expectsShards && shardsResult !== 'success') {
    throw new Error(`${familyLabel} shards job did not succeed (${shardsResult})`)
  }
  if (!expectsShards && shardsResult !== 'skipped') {
    throw new Error(`Expected ${jobLabel} to be skipped when ${familyLabel === 'API' ? 'hasShards' : 'hasWorkerShards'} is false, got "${shardsResult}"`)
  }
  if (!Array.isArray(affectedComponents)) {
    throw new TypeError(`${familyLabel === 'API' ? 'affectedComponents' : 'affectedWorkerComponents'} must be an array`)
  }
  for (const id of affectedComponents) {
    if (!validIds.includes(id)) {
      throw new Error(`Unknown ${familyLabel} component "${id}" in ${familyLabel === 'API' ? 'affectedComponents' : 'affectedWorkerComponents'}`)
    }
  }
  if (bypassCache && cachedComponents.length > 0) {
    throw new Error(`Cached ${familyLabel} component receipts are forbidden when cache bypass is active`)
  }

  const cachedSet = new Set(cachedComponents)
  const freshlyVerified = []

  for (const id of affectedComponents) {
    const expectedKey = componentPassKeys[id]
    if (!expectedKey || !new RegExp(`^${keyPrefix}-${id}-[0-9a-f]{64}$`).test(expectedKey)) {
      throw new Error(`Missing or invalid pass key for expected ${familyLabel} component "${id}"`)
    }
    if (!bypassCache && cachedSet.has(id)) {
      continue
    }
    if (!shardReceiptsDir) {
      throw new Error(`shardReceiptsDir is required to verify freshly run ${familyLabel} component "${id}"`)
    }
    const totalShards = shardsForComponent(id)
    for (let index = 1; index <= totalShards; index += 1) {
      const shard = `${index}/${totalShards}`
      const receiptPath = join(shardReceiptsDir, `${id}__shard-${index}-of-${totalShards}.json`)
      if (!existsSync(receiptPath)) {
        throw new Error(`Missing ${familyLabel} shard verification receipt for ${id} (${shard})`)
      }
      let receipt
      try {
        receipt = JSON.parse(readFileSync(receiptPath, 'utf8'))
      } catch (error) {
        throw new Error(`Invalid ${familyLabel} shard receipt JSON for ${id} (${shard}): ${error.message}`)
      }
      if (receipt.component !== id || receipt.shard !== shard || receipt.passKey !== expectedKey) {
        throw new Error(`Mismatched ${familyLabel} shard receipt for ${id} (${shard})`)
      }
      if (expectedSha && receipt.sha !== expectedSha) {
        throw new Error(`SHA mismatch in ${familyLabel} shard receipt for ${id} (${shard})`)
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

export function verifyApiTestGate({
  focused = false,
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
  splitSerialComponents = false,
  optionalLegResults = {},
}) {
  if (scopeResult !== 'success') throw new Error(`CI scope job did not succeed (${scopeResult})`)
  if (testLegsResult !== undefined && testLegsResult !== '' && testLegsResult !== 'success') {
    throw new Error(`Test legs job did not succeed (${testLegsResult})`)
  }
  for (const [label, entry] of Object.entries(optionalLegResults)) {
    const expected = entry?.expected === true || entry?.expected === '1' || entry?.expected === 'true'
    const result = entry?.result
    if (expected && result !== 'success') {
      throw new Error(`${label} job did not succeed (${result})`)
    }
    if (!expected && result && result !== 'skipped' && result !== 'success') {
      throw new Error(`${label} job failed unexpectedly (${result})`)
    }
  }
  const hasAffectedApi = Array.isArray(affectedComponents) && affectedComponents.length > 0
  if (hasAffectedApi && preparedResult !== 'success') {
    throw new Error(`Prepare API tests job did not succeed (${preparedResult})`)
  }
  if (!hasAffectedApi && preparedResult !== 'success' && preparedResult !== 'skipped') {
    throw new Error(`Prepare API tests job did not succeed (${preparedResult})`)
  }

  const expectedSha = sha ? String(sha).trim() : ''
  const result = verifyComponentFamilyGate({
    familyLabel: 'API',
    jobLabel: 'api-shards',
    shardsResult: apiShardsResult,
    hasShards,
    affectedComponents,
    cachedComponents,
    validIds: API_COMPONENT_IDS,
    keyPrefix: 'api-comp-v1',
    shardsForComponent: (id) => (
      splitSerialComponents && shardsPerComponent === 1 && SERIAL_API_COMPONENT_SHARDS[id]
        ? SERIAL_API_COMPONENT_SHARDS[id]
        : shardsPerComponent
    ),
    componentPassKeys,
    bypassCache: focused || bypassCache,
    shardReceiptsDir,
    expectedSha,
    passMarkersDir: focused ? undefined : passMarkersDir,
  })
  // A PR receipt is valid only for this candidate's diff. It must never
  // create a reusable full-component pass, even with identical source.
  return focused ? { ...result, saveKeys: {} } : result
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

function resolveOutFlagDir(argv, envFallback) {
  const outFlagIndex = argv.indexOf('--out')
  const outInline = argv.find((arg) => arg.startsWith('--out='))
  if (outFlagIndex !== -1) return argv[outFlagIndex + 1]
  if (outInline) return outInline.slice('--out='.length)
  return envFallback
}

function readCacheHitFlags(ids, env) {
  return Object.fromEntries(ids.map((id) => {
    const envKey = `CACHE_HIT_${componentOutputSlug(id).toUpperCase()}`
    return [id, env[envKey] === 'true']
  }))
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
      const maxShardsEnv = process.env.CI_MAX_API_SHARDS?.trim()
      const mode = process.env.CI_API_MODE?.trim() || (maxShardsEnv ? 'db' : 'all')
      let maxShards = Number(maxShardsEnv)
      if (maxShardsEnv && process.env.CI_PR_DIFF && affected.length > 0) {
        const { buildComponentRunnerPlan } = await import('../api/scripts/run-api-component.mjs')
        const dbFiles = affected.reduce((total, id) =>
          total + buildComponentRunnerPlan([id, '--mode=db'], { CI_PR_DIFF: process.env.CI_PR_DIFF }).testCount, 0)
        maxShards = Math.min(maxShards, focusedApiShardBudget(dbFiles))
        console.error(`PR database tests: ${dbFiles} files, up to ${maxShards} shards`)
      }
      const result = maxShardsEnv
        ? buildPackedApiShardMatrix({
          affectedComponents: affected,
          passKeys,
          cacheHits: readCacheHitFlags(API_COMPONENT_IDS, process.env),
          bypassCache,
          maxShards,
          mode,
        })
        : buildApiShardMatrix({
          affectedComponents: affected,
          passKeys,
          cacheHits: readCacheHitFlags(API_COMPONENT_IDS, process.env),
          bypassCache,
        })
      writeCiOutputs({
        has_shards: result.hasShards ? 'true' : 'false',
        split_serial: maxShards >= 2 ? '1' : '0',
        split_api_unit: (mode === 'db' && result.uncachedComponents.length >= 5) ? 'true' : 'false',
        cached_components: JSON.stringify(result.cachedComponents),
        uncached_components: JSON.stringify(result.uncachedComponents),
        matrix: JSON.stringify(result.matrix),
      }, process.env)
    } else if (process.argv.includes('--api-unit-tests')) {
      const components = parseJsonArrayEnv(process.env.UNCACHED_API_COMPONENTS, [])
      if (components.length === 0) {
        console.log('No uncached API unit tests in scope; skipping.')
      } else {
        await runApiComponentShard({
          componentId: components.join(','),
          shard: undefined,
          mode: 'unit',
          env: process.env,
        })
      }
    } else if (process.argv.includes('--prepared-api-shard')) {
      const componentId = process.env.CI_API_COMPONENT?.trim()
      const shard = process.env.CI_TEST_SHARD?.trim()
      const mode = process.env.CI_API_MODE?.trim() || 'all'
      if (mode !== 'unit' && !process.env.DATABASE_URL?.trim()) throw new Error('DATABASE_URL is required for an API test shard')
      if (!shard) throw new Error('CI_TEST_SHARD is required')
      if (!componentId) throw new Error('CI_API_COMPONENT is required')
      await runApiComponentShard({ componentId, shard, mode, env: process.env })
    } else if (process.argv.includes('--write-shard-receipt')) {
      const outDir = resolveOutFlagDir(process.argv, process.env.SHARD_RECEIPTS_DIR)
      if (!outDir) throw new Error('--out or SHARD_RECEIPTS_DIR is required')
      const componentArg = process.env.CI_API_COMPONENT?.trim() ?? ''
      const shard = process.env.CI_TEST_SHARD?.trim()
      const sha = process.env.GITHUB_SHA?.trim()
      const componentKeys = JSON.parse(process.env.CI_API_COMPONENT_KEYS?.trim() || '{}')
      const ids = componentArg.split(',').map((id) => id.trim()).filter(Boolean)
      for (const id of ids) {
        writeApiShardReceipt({
          outDir,
          componentId: id,
          shard,
          passKey: componentKeys[id] ?? process.env.CI_API_PASS_KEY?.trim(),
          sha,
        })
      }
    } else if (process.argv.includes('--verify-test-gate')) {
      const affected = parseJsonArrayEnv(process.env.AFFECTED_API_COMPONENTS, [])
      const cached = parseJsonArrayEnv(process.env.CACHED_API_COMPONENTS, [])
      const componentPassKeys = JSON.parse(process.env.COMPONENT_PASS_KEYS?.trim() || '{}')
      const shardsPerComponent = Number(process.env.CI_API_SHARDS_PER_COMPONENT?.trim() || API_SHARDS_PER_COMPONENT)
      const optionalLegResults = process.env.UNIT_TESTS_RESULT !== undefined
        ? {
          'unit-tests': { expected: process.env.EXPECT_UNIT_TESTS, result: process.env.UNIT_TESTS_RESULT?.trim() },
          ...(process.env.API_UNIT_TESTS_RESULT !== undefined
            ? { 'api-unit-tests': { expected: process.env.EXPECT_API_UNIT_TESTS, result: process.env.API_UNIT_TESTS_RESULT?.trim() } }
            : {}),
          'team-admin-tests': { expected: process.env.EXPECT_TEAM_ADMIN_TESTS, result: process.env.TEAM_ADMIN_TESTS_RESULT?.trim() },
          'other-tests': { expected: process.env.EXPECT_OTHER_TESTS, result: process.env.OTHER_TESTS_RESULT?.trim() },
          'executor-tests': { expected: process.env.EXPECT_EXECUTOR_TESTS, result: process.env.EXECUTOR_TESTS_RESULT?.trim() },
        }
        : {}
      const verified = verifyApiTestGate({
        focused: Boolean(process.env.CI_PR_DIFF),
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
        shardsPerComponent,
        splitSerialComponents: process.env.CI_SPLIT_SERIAL_API_SHARDS === '1',
        optionalLegResults,
      })
      process.stderr.write(
        `Verified API test gate for ${verified.verifiedComponents.length} component(s): `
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
