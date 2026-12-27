#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { focusedTests } from '../../scripts/ci-pr-tests.mjs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  WORKER_COMPONENTS,
  WORKER_COMPONENT_IDS,
  listWorkerComponentTestFiles,
} from '../../scripts/worker-components.mjs'

const defaultWorkerRoot = fileURLToPath(new URL('../', import.meta.url))
const MAX_WINDOWS_COMMAND_CHARS = 28_000
const COMPONENT_BY_ID = new Map(WORKER_COMPONENTS.map(component => [component.id, component]))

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

export function buildWorkerComponentRunnerPlan(rawArgs, env = process.env, workerDir = defaultWorkerRoot) {
  let componentId
  let shardArg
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
    if (componentId !== undefined) {
      throw new Error(`Unexpected extra positional argument "${token}"`)
    }
    componentId = token
  }

  if (!componentId) {
    throw new Error(
      'Usage: node scripts/run-worker-component.mjs <component-id> [--shard=i/n] [--dry-run] [--list]\n'
      + `Available components: ${WORKER_COMPONENT_IDS.join(', ')}`,
    )
  }
  const component = COMPONENT_BY_ID.get(componentId)
  if (!component) {
    throw new Error(
      `Unknown worker component "${componentId}". Expected one of: ${WORKER_COMPONENT_IDS.join(', ')}`,
    )
  }

  const shard = validateShard(shardArg ?? env.TEST_SHARD ?? env.CI_TEST_SHARD)
  const resolvedWorkerDir = resolve(workerDir)
  const testFiles = focusedTests(listWorkerComponentTestFiles(componentId, resolvedWorkerDir),
    componentId, resolvedWorkerDir, env.CI_PR_DIFF)
  if (testFiles.length === 0) {
    throw new Error(`Worker component "${componentId}" resolved to 0 test files in ${resolvedWorkerDir}`)
  }

  const nodeArgs = [
    '--test',
    `--test-concurrency=${component.concurrency}`,
    ...(component.timeoutMs ? [`--test-timeout=${component.timeoutMs}`] : []),
    '--import',
    'tsx',
    ...(shard ? [`--test-shard=${shard}`] : []),
    ...testFiles,
  ]
  const commandLineLength = [process.execPath, ...nodeArgs].join(' ').length
  if (commandLineLength >= MAX_WINDOWS_COMMAND_CHARS) {
    throw new Error(
      `Component "${componentId}" command line (${commandLineLength} chars) exceeds safe Windows limit `
      + `(${MAX_WINDOWS_COMMAND_CHARS})`,
    )
  }

  return {
    componentId,
    requiresDb: component.requiresDb,
    concurrency: component.concurrency,
    timeoutMs: component.timeoutMs,
    shard: shard ?? null,
    dryRun,
    list,
    cwd: resolvedWorkerDir,
    executable: process.execPath,
    args: nodeArgs,
    testCount: testFiles.length,
    commandLineLength,
    testFiles,
  }
}

export { buildWorkerComponentRunnerPlan as buildComponentRunnerPlan }

async function main() {
  const plan = buildWorkerComponentRunnerPlan(process.argv.slice(2))
  if (plan.list) {
    process.stdout.write(`${plan.testFiles.join('\n')}\n`)
    return
  }
  if (plan.dryRun) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
    return
  }

  if (plan.requiresDb && process.env.NESSIE_DISPOSABLE_WORKER_DB === '1') {
    const { pnpm, withPermissionDatabase } = await import('../../scripts/agent-permissions/suite-database.mjs')
    return withPermissionDatabase('worker_test', async ({ url }) => {
      const env = { ...process.env, DATABASE_URL: url('worker_test') }
      pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env)
      return runTests(plan, env)
    })
  }
  return runTests(plan, process.env)
}

async function runTests(plan, env) {
  const child = spawn(plan.executable, plan.args, {
    cwd: plan.cwd,
    env,
    shell: false,
    stdio: 'inherit',
    windowsHide: true,
  })

  const forwardSignal = signal => {
    if (!child.killed) child.kill(signal)
  }
  process.on('SIGINT', forwardSignal)
  process.on('SIGTERM', forwardSignal)

  try {
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', code => resolve(code ?? 1))
    })
  } finally {
    process.off('SIGINT', forwardSignal)
    process.off('SIGTERM', forwardSignal)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
