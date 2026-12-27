#!/usr/bin/env node

import { CliExpectedError } from './expected-error.js'

// A short-lived command should only load the reporting SDK when opted in.
const reporting = async () => {
  const dsn = process.env.NESSIE_CLI_SENTRY_DSN?.trim()
  if (!dsn) return
  const { initNodeErrorReporting, installProcessFatalHandlers } = await import('@nessie/error-reporting/node')
  const reporter = initNodeErrorReporting({ dsn, component: 'cli', surface: 'cli' })
  if (reporter.enabled) installProcessFatalHandlers({ component: 'cli', surface: 'cli', flushTimeoutMs: 1_500 })
  return reporter
}
const reporter = await reporting()

const printHelp = (commandHelp: string[]): void => {
  console.log([
    'nessie cto --help    Inspect ticket work, message an agent and confirm pickup',
    'nessie local up [--docker|--no-docker] [--no-open]',
    'nessie local down',
    'nessie local status',
    'nessie local logs [api|worker|admin|postgres] [--no-follow]',
    'nessie local doctor',
    'nessie local recover-uploads <legacy-storage-directory>',
    'nessie local reset --yes',
    ...commandHelp,
  ].join('\n'))
}

const main = async (): Promise<void> => {
  const [scope, ...rest] = process.argv.slice(2)

  if (scope === 'cto') {
    const { runCto } = await import('./cto/command.js')
    await runCto(rest)
    return
  }

  if (scope === 'local') {
    const { runLocalCommand } = await import('./local.js')
    await runLocalCommand(rest)
    return
  }

  const { isSuperAdminCommand, runSuperAdminCommand, superAdminHelpLines } = await import('./super-admin.js')
  if (isSuperAdminCommand(scope)) {
    await runSuperAdminCommand(scope, rest)
    return
  }

  const { isInstanceBrandCommand, runInstanceBrandCommand, instanceBrandHelpLines } =
    await import('./instance-brand.js')
  if (isInstanceBrandCommand(scope)) {
    await runInstanceBrandCommand(scope, rest)
    return
  }

  printHelp([...superAdminHelpLines, ...instanceBrandHelpLines])
}

await main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
  if (error instanceof CliExpectedError || !reporter?.enabled) return

  const captured = reporter.captureFault(error instanceof Error ? error : null, {
    component: 'cli',
    phase: 'command',
    faultCode: 'unexpected_command_failure',
  })
  if (captured) await reporter.flush(1_500)
})
