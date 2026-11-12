#!/usr/bin/env node

import { flushErrors, reportError } from './error-reporting.js'
import { safeException } from './diagnostics.js'

import {
  instanceBrandHelpLines,
  isInstanceBrandCommand,
  runInstanceBrandCommand,
} from './instance-brand.js'
import { runLocalCommand } from './local.js'
import {
  isSuperAdminCommand,
  runSuperAdminCommand,
  superAdminHelpLines,
} from './super-admin.js'

const printHelp = (): void => {
  console.log([
    'nessie local up [--docker|--no-docker] [--no-open]',
    'nessie local down',
    'nessie local status',
    'nessie local logs [api|worker|admin|postgres] [--no-follow]',
    'nessie local doctor',
    'nessie local migrate-storage [source-directory]',
    'nessie local reset --yes',
    ...superAdminHelpLines,
    ...instanceBrandHelpLines,
  ].join('\n'))
}

const main = async (): Promise<void> => {
  const [scope, ...rest] = process.argv.slice(2)

  if (scope === 'local') {
    await runLocalCommand(rest)
    return
  }

  if (isSuperAdminCommand(scope)) {
    await runSuperAdminCommand(scope, rest)
    return
  }

  if (isInstanceBrandCommand(scope)) {
    await runInstanceBrandCommand(scope, rest)
    return
  }

  printHelp()
}

await main().catch((error) => {
  reportError(error)
  process.stderr.write(`${safeException(error).message}\n`)
  process.exitCode = 1
}).finally(flushErrors)
