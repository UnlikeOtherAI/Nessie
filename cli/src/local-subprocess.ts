import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { CliExpectedError, isMissingExecutable } from './expected-error.js'
import { paths, repoRoot } from './local-config.js'

export const getPnpmCommand = (): string =>
  process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'

export const resolveLocalBin = (cwd: string, name: 'tsx' | 'vite'): string =>
  resolve(
    cwd,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${name}.cmd` : name,
  )

export const runChecked = (
  command: string,
  args: string[],
  input: {
    env?: NodeJS.ProcessEnv
    stdio?: 'ignore' | 'inherit' | 'pipe'
  } = {},
): void => {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: input.env ?? process.env,
    stdio: input.stdio ?? 'inherit',
  })

  if (result.status === 0) {
    return
  }

  if (result.error) {
    if (isMissingExecutable(result.error)) throw new CliExpectedError(`${command} is required`)
    throw result.error
  }
  if (result.signal) throw new CliExpectedError(`${command} terminated by ${result.signal}`)

  const stderr = result.stderr?.toString().trim()
  const stdout = result.stdout?.toString().trim()
  throw new CliExpectedError(stderr || stdout || `${command} ${args.join(' ')} failed`)
}

export const runDockerCompose = (
  args: string[],
  env: NodeJS.ProcessEnv,
  stdio: 'ignore' | 'inherit' | 'pipe' = 'inherit',
): void => {
  runChecked(
    process.platform === 'win32' ? 'docker.exe' : 'docker',
    ['compose', '-f', paths.composeFile, '-p', 'nessie-local', ...args],
    { env, stdio },
  )
}
