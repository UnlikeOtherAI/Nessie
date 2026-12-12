#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { API_COMPONENT_IDS, listComponentTestFiles } from '../../scripts/api-components.mjs'

const defaultApiRoot = fileURLToPath(new URL('../', import.meta.url))
const MAX_WINDOWS_COMMAND_CHARS = 28_000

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
      'Usage: node scripts/run-api-component.mjs <component-id> [--shard=i/n] [--dry-run] [--list]\n'
      + `Available components: ${API_COMPONENT_IDS.join(', ')}`,
    )
  }
  if (!API_COMPONENT_IDS.includes(componentId)) {
    throw new Error(
      `Unknown API component "${componentId}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`,
    )
  }

  const shard = validateShard(shardArg ?? env.TEST_SHARD ?? env.CI_TEST_SHARD)
  const resolvedApiDir = resolve(apiDir)
  const testFiles = listComponentTestFiles(componentId, resolvedApiDir)
  if (testFiles.length === 0) {
    throw new Error(`API component "${componentId}" resolved to 0 test files in ${resolvedApiDir}`)
  }

  const nodeArgs = [
    '--test',
    '--import',
    'tsx',
    // The T3 shard exchanges live, five-second permits with guarded child processes.
    // Bound sibling test files so discovery and Prisma do not starve those exchanges.
    ...(componentId === 't3-sessions' ? ['--test-concurrency=2'] : []),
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

function main() {
  const plan = buildComponentRunnerPlan(process.argv.slice(2))
  if (plan.list) {
    process.stdout.write(`${plan.testFiles.join('\n')}\n`)
    return
  }
  if (plan.dryRun) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
    return
  }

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
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
  child.on('close', (code, signal) => {
    process.off('SIGINT', forwardSignal)
    process.off('SIGTERM', forwardSignal)
    if (signal) {
      process.exit(1)
      return
    }
    process.exit(code ?? 1)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
