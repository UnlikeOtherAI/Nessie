#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDbTestClassifier } from '../../../api/scripts/run-api-component.mjs'
import { focusedTests } from '../../../scripts/ci-pr-tests.mjs'

const defaultPackageRoot = fileURLToPath(new URL('../', import.meta.url))
const VALID_MODES = new Set(['all', 'unit', 'db'])

function walkTestFiles(dir, rootDir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkTestFiles(full, rootDir))
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      results.push(relative(rootDir, full).replaceAll('\\', '/'))
    }
  }
  return results.sort()
}

function validateShard(raw) {
  if (!raw) return undefined
  const trimmed = String(raw).trim()
  if (!trimmed) return undefined
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(trimmed)) {
    throw new Error(`Invalid test shard "${trimmed}"`)
  }
  const [index, total] = trimmed.split('/').map(Number)
  if (index > total) throw new Error(`Invalid test shard "${trimmed}"`)
  return trimmed
}

export function buildTeamAdminTestPlan(rawArgs, env = process.env, packageRoot = defaultPackageRoot) {
  let mode = 'all'
  let shard
  let concurrency
  let dryRun = false
  let list = false

  for (let i = 0; i < rawArgs.length; i += 1) {
    const token = rawArgs[i]
    if (token === '--') continue
    if (token === '--dry-run') { dryRun = true; continue }
    if (token === '--list') { list = true; continue }
    if (token.startsWith('--mode=')) { mode = token.slice('--mode='.length).trim(); continue }
    if (token === '--mode') { mode = rawArgs[++i]?.trim(); continue }
    if (token.startsWith('--shard=') || token.startsWith('--test-shard=')) {
      shard = token.slice(token.indexOf('=') + 1)
      continue
    }
    if (token === '--shard' || token === '--test-shard') { shard = rawArgs[++i]; continue }
    if (token.startsWith('--concurrency=') || token.startsWith('--test-concurrency=')) {
      concurrency = Number(token.slice(token.indexOf('=') + 1))
      continue
    }
    throw new Error(`Unknown option "${token}"`)
  }

  if (!VALID_MODES.has(mode)) {
    throw new Error(`Unknown mode "${mode}"; expected one of: all, unit, db`)
  }
  const normalizedShard = validateShard(shard ?? env.CI_TEST_SHARD)
  const resolvedRoot = resolve(packageRoot)
  const allFiles = focusedTests(walkTestFiles(resolve(resolvedRoot, 'test'), resolvedRoot),
    'team-admin', resolvedRoot, env.CI_PR_DIFF)
  const isDb = createDbTestClassifier(resolvedRoot)
  const files = mode === 'all'
    ? allFiles
    : allFiles.filter((relPath) => (mode === 'db' ? isDb(relPath) : !isDb(relPath)))
  const effectiveConcurrency = concurrency ?? (mode === 'unit' ? 4 : 3)
  if (!Number.isInteger(effectiveConcurrency) || effectiveConcurrency < 1) {
    throw new Error(`Invalid concurrency "${effectiveConcurrency}"`)
  }
  const args = [
    '--test',
    `--test-concurrency=${effectiveConcurrency}`,
    '--import',
    'tsx',
    ...(normalizedShard ? [`--test-shard=${normalizedShard}`] : []),
    ...files,
  ]
  return {
    mode,
    shard: normalizedShard ?? null,
    concurrency: effectiveConcurrency,
    dryRun,
    list,
    cwd: resolvedRoot,
    executable: process.execPath,
    args,
    testCount: files.length,
    testFiles: files,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const plan = buildTeamAdminTestPlan(process.argv.slice(2))
  if (plan.list) {
    process.stdout.write(`${plan.testFiles.join('\n')}\n`)
  } else if (plan.dryRun) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
  } else if (plan.testCount === 0) {
    process.stdout.write(`team-admin (${plan.mode}): 0 matching test files.\n`)
  } else {
    const env = { ...process.env }
    if (plan.mode === 'unit') delete env.DATABASE_URL
    const child = spawn(plan.executable, plan.args, {
      cwd: plan.cwd,
      env,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    })
    child.on('error', (err) => { console.error(err.message); process.exit(1) })
    child.on('close', (code, signal) => { process.exit(signal ? 1 : (code ?? 1)) })
  }
}
