#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { API_COMPONENT_IDS, listComponentTestFiles } from '../../scripts/api-components.mjs'
import { focusedTests } from '../../scripts/ci-pr-tests.mjs'

const defaultApiRoot = fileURLToPath(new URL('../', import.meta.url))
const MAX_WINDOWS_COMMAND_CHARS = 28_000
const VALID_MODES = new Set(['all', 'unit', 'db'])

/** Conservative static classifier: anything referencing Postgres, DATABASE_URL or DB helpers stays `db`. */
export function isDbTestFile(relPath, source) {
  const norm = String(relPath).replaceAll('\\', '/')
  if (/(?:-db|-postgres|\.db|\.postgres)\.test\.ts$/.test(norm)) return true
  if (/\bDATABASE_URL\b/.test(source)) return true
  const runtimeOnly = source.replace(/^\s*import\s+type\b[^\n]*$/gm, '')
  if (/from\s+['"](?:pg|@nessie\/db|[^'"]*(?:postgres|test-db|db-harness|real-db|support\/db|fixtures\/db|prisma-test))['"]/.test(runtimeOnly)) {
    return true
  }
  if (/\b(?:getPrismaClient|createPrismaClient|new\s+(?:PrismaClient|Pool|Client)|createTestDatabase|ensureTestDb|connectTestDb|withTestDb|seedTestOrg|createPgPool)\b/.test(runtimeOnly)) {
    return true
  }
  return false
}

const RELATIVE_RUNTIME_IMPORT = /\b(?:from\s*|import\s*\(\s*)['"](\.\.?\/[^'"]+)['"]/g
const RESOLVE_EXTS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '/index.ts', '/index.mjs', '/index.js']

/**
 * Transitive test-fixture classifier: follows relative runtime imports inside
 * `<rootDir>/test/` so any test importing a local DB fixture/harness (e.g.
 * `./outbox-fixture.js`, `./support/finance-harness.js`) is classified as `db`.
 */
export function createDbTestClassifier(rootDir) {
  const resolvedRoot = resolve(rootDir)
  const testPrefix = `${resolve(resolvedRoot, 'test').replaceAll('\\', '/')}/`
  const memo = new Map()

  const resolveLocal = (fromAbs, spec) => {
    const stem = resolve(dirname(fromAbs), spec).replace(/\.[cm]?js$/, '')
    for (const ext of RESOLVE_EXTS) {
      const candidate = stem + ext
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  const checkAbs = (absPath, visiting = new Set()) => {
    if (memo.has(absPath)) return memo.get(absPath)
    if (visiting.has(absPath)) return false
    visiting.add(absPath)
    let source
    try {
      source = readFileSync(absPath, 'utf8')
    } catch {
      return false
    }
    if (isDbTestFile(absPath, source)) {
      memo.set(absPath, true)
      return true
    }
    const runtimeOnly = source.replace(/^\s*import\s+type\b[^\n]*$/gm, '')
    for (const match of runtimeOnly.matchAll(RELATIVE_RUNTIME_IMPORT)) {
      const target = resolveLocal(absPath, match[1])
      if (target && target.replaceAll('\\', '/').startsWith(testPrefix) && checkAbs(target, visiting)) {
        memo.set(absPath, true)
        return true
      }
    }
    memo.set(absPath, false)
    return false
  }

  return (relPath) => checkAbs(resolve(resolvedRoot, relPath))
}

function filterFilesByMode(testFiles, mode, apiDir) {
  if (mode === 'all') return testFiles
  const isDb = createDbTestClassifier(apiDir)
  return testFiles.filter((relPath) => (mode === 'db' ? isDb(relPath) : !isDb(relPath)))
}

function validateShard(rawShard) {
  if (rawShard === undefined || rawShard === null) return undefined
  const trimmed = String(rawShard).trim()
  if (!trimmed) return undefined
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(trimmed)) {
    throw new Error(`Invalid test shard "${trimmed}"; expected <index>/<total> with positive integers`)
  }
  const [index, total] = trimmed.split('/').map(Number)
  if (index > total) {
    throw new Error(`Invalid test shard "${trimmed}"; shard index ${index} exceeds total ${total}`)
  }
  return trimmed
}

export function buildComponentRunnerPlan(rawArgs, env = process.env, apiDir = defaultApiRoot) {
  let componentArg
  let shardArg
  let modeArg
  let concurrencyArg
  let dryRun = false
  let list = false

  for (let index = 0; index < rawArgs.length; index += 1) {
    const token = rawArgs[index]
    if (token === '--') continue
    if (token === '--dry-run') {
      dryRun = true
      continue
    }
    if (token === '--list') {
      list = true
      continue
    }
    if (token.startsWith('--mode=')) {
      modeArg = token.slice('--mode='.length).trim()
      continue
    }
    if (token === '--mode') {
      index += 1
      if (index >= rawArgs.length) throw new Error('--mode requires one of: all, unit, db')
      modeArg = rawArgs[index].trim()
      continue
    }
    if (token.startsWith('--concurrency=') || token.startsWith('--test-concurrency=')) {
      concurrencyArg = token.slice(token.indexOf('=') + 1).trim()
      continue
    }
    if (token.startsWith('--shard=') || token.startsWith('--test-shard=')) {
      shardArg = token.slice(token.indexOf('=') + 1)
      continue
    }
    if (token === '--shard' || token === '--test-shard') {
      index += 1
      if (index >= rawArgs.length) throw new Error(`${token} requires a <index>/<total> argument`)
      shardArg = rawArgs[index]
      continue
    }
    if (token.startsWith('-')) {
      throw new Error(`Unknown option "${token}"`)
    }
    if (componentArg !== undefined) {
      throw new Error(`Unexpected extra positional argument "${token}"`)
    }
    componentArg = token
  }

  if (!componentArg) {
    throw new Error(
      'Usage: node scripts/run-api-component.mjs <component-id[,id2,...]> [--mode=all|unit|db] [--shard=i/n] [--dry-run] [--list]\n'
      + `Available components: ${API_COMPONENT_IDS.join(', ')}`,
    )
  }
  const componentIds = [...new Set(componentArg.split(',').map((id) => id.trim()).filter(Boolean))]
  for (const id of componentIds) {
    if (!API_COMPONENT_IDS.includes(id)) {
      throw new Error(
        `Unknown API component "${id}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`,
      )
    }
  }
  const componentId = componentIds.join(',')
  const mode = (modeArg ?? env.CI_API_MODE ?? 'all').trim() || 'all'
  if (!VALID_MODES.has(mode)) {
    throw new Error(`Unknown API test mode "${mode}". Expected one of: all, unit, db`)
  }

  const shard = validateShard(shardArg ?? env.TEST_SHARD ?? env.CI_TEST_SHARD)
  const resolvedApiDir = resolve(apiDir)
  const rawTestFiles = [...new Set(componentIds.flatMap((id) =>
    focusedTests(listComponentTestFiles(id, resolvedApiDir), id, resolvedApiDir, env.CI_PR_DIFF),
  ))].sort()
  if (rawTestFiles.length === 0) {
    throw new Error(`API component "${componentId}" resolved to 0 test files in ${resolvedApiDir}`)
  }
  const testFiles = filterFilesByMode(rawTestFiles, mode, resolvedApiDir)

  const concurrencyFlag = (() => {
    if (concurrencyArg) {
      const parsed = Number(concurrencyArg)
      if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`Invalid concurrency "${concurrencyArg}"`)
      return [`--test-concurrency=${parsed}`]
    }
    // The T3 shard exchanges live, five-second permits with guarded child processes.
    // Run its DB files serially so discovery and Prisma do not starve those exchanges.
    if (mode !== 'unit' && componentIds.includes('t3-sessions') && componentIds.length === 1) {
      return ['--test-concurrency=1']
    }
    if (mode === 'unit') return ['--test-concurrency=4']
    const envConc = String(env.CI_API_DB_CONCURRENCY ?? (env.CI ? '3' : '')).trim()
    if (envConc) {
      const parsed = Number(envConc)
      if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`Invalid CI_API_DB_CONCURRENCY "${envConc}"`)
      return [`--test-concurrency=${parsed}`]
    }
    return []
  })()

  const nodeArgs = [
    '--test',
    '--import',
    'tsx',
    ...concurrencyFlag,
    ...(shard ? [`--test-shard=${shard}`] : []),
    ...testFiles,
  ]
  const commandLineLength = [process.execPath, ...nodeArgs].join(' ').length
  if (commandLineLength >= MAX_WINDOWS_COMMAND_CHARS) {
    throw new Error(
      `Component "${componentId}" command line (${commandLineLength} chars) exceeds safe Windows limit (${MAX_WINDOWS_COMMAND_CHARS})`,
    )
  }

  return {
    componentId,
    componentIds,
    mode,
    shard: shard ?? null,
    dryRun,
    list,
    cwd: resolvedApiDir,
    executable: process.execPath,
    args: nodeArgs,
    testCount: testFiles.length,
    commandLineLength,
    testFiles,
  }
}

function runSpawnedPlan(plan) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(plan.executable, plan.args, {
      cwd: plan.cwd,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    })

    const forwardSignal = signal => {
      if (!child.killed) child.kill(signal)
    }
    process.on('SIGINT', forwardSignal)
    process.on('SIGTERM', forwardSignal)

    child.on('error', error => {
      process.off('SIGINT', forwardSignal)
      process.off('SIGTERM', forwardSignal)
      rejectRun(error)
    })
    child.on('close', (code, signal) => {
      process.off('SIGINT', forwardSignal)
      process.off('SIGTERM', forwardSignal)
      resolveRun(signal ? 1 : (code ?? 1))
    })
  })
}

async function main() {
  const rawArgs = process.argv.slice(2)
  const plan = buildComponentRunnerPlan(rawArgs)
  if (plan.list) {
    process.stdout.write(`${plan.testFiles.join('\n')}\n`)
    return
  }
  if (plan.dryRun) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
    return
  }
  if (plan.testCount === 0) {
    process.stdout.write(`API component "${plan.componentId}" (${plan.mode}) has 0 matching test files; nothing to run.\n`)
    return
  }

  // When a packed DB shard mixes `t3-sessions` (which must run serially) with
  // parallel-safe components, run the parallel components at bounded DB
  // concurrency first and `t3-sessions` alone at concurrency=1 so `t3-sessions`
  // never drags sibling components down to serial execution.
  if (plan.mode !== 'unit' && !plan.shard && plan.componentIds.includes('t3-sessions') && plan.componentIds.length > 1) {
    const parallelIds = plan.componentIds.filter(id => id !== 't3-sessions')
    const baseOpts = [`--mode=${plan.mode}`]
    const parallelPlan = buildComponentRunnerPlan([parallelIds.join(','), ...baseOpts])
    if (parallelPlan.testCount > 0) {
      const code = await runSpawnedPlan(parallelPlan)
      if (code !== 0) {
        process.exit(code)
        return
      }
    }
    const serialPlan = buildComponentRunnerPlan(['t3-sessions', ...baseOpts])
    if (serialPlan.testCount > 0) {
      const code = await runSpawnedPlan(serialPlan)
      process.exit(code)
      return
    }
    process.exit(0)
    return
  }

  const code = await runSpawnedPlan(plan)
  process.exit(code)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
