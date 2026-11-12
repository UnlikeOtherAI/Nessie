import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, rmSync, watch } from 'node:fs'
import { safeDiagnosticText, registerDiagnosticSecret } from './diagnostics.js'
import { basename, dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { paths, repoRoot, type ServiceName } from './local-config.js'
import { createInterface } from 'node:readline'
export const LOG_TAIL_BYTES = 16_384
export const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const pnpmOperations = {
  version: ['--version'],
  deploy: ['--filter', '@nessie/api', 'prisma:migrate:deploy'],
  reset: ['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'reset', '--force',
    '--skip-generate', '--schema', 'prisma/schema.prisma'],
} as const

export const pnpmInvocation = (operation: keyof typeof pnpmOperations): { command: string; args: string[] } => {
  const args = [...pnpmOperations[operation]]
  // Windows cannot execute .cmd through CreateProcess. Only these fixed tokens
  // enter the shell; paths, credentials and user arguments remain outside it.
  return process.platform === 'win32'
    ? { command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `pnpm.cmd ${args.join(' ')}`] }
    : { command: 'pnpm', args }
}

export const resolveLocalBin = (cwd: string, name: 'tsx' | 'vite'): string => {
  const require = createRequire(resolve(cwd, 'package.json'))
  return resolve(dirname(require.resolve(`${name}/package.json`)),
    name === 'tsx' ? 'dist/cli.mjs' : 'bin/vite.js')
}

export const runChecked = (
  command: string,
  args: string[],
  input: {
    env?: NodeJS.ProcessEnv
    stdio?: 'ignore' | 'inherit' | 'pipe'
  } = {},
): void => {
  registerDiagnosticSecret(input.env?.DATABASE_URL)
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: input.env ?? process.env,
    stdio: 'pipe',
    windowsHide: true,
  })

  if (result.status === 0) {
    return
  }

  const code = result.error && 'code' in result.error ? String(result.error.code) : result.signal
  throw Object.assign(new Error(
    safeDiagnosticText(basename(command)) + ' failed (exit ' + String(result.status)
      + (code ? ', code ' + safeDiagnosticText(code) : '') + ').',
  ), { code, status: result.status })
}

/** Explicit log viewing streams complete lines, so split URL chunks cannot leak. */
export const streamCommandLogs = async (command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> => {
  registerDiagnosticSecret(env.DATABASE_URL)
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const readers = [child.stdout, child.stderr].map(input => createInterface({ input }))
    for (const reader of readers) reader.on('line', line => console.log(safeDiagnosticText(line)))
    child.once('error', () => reject(new Error('Could not start the log reader.')))
    child.once('close', code => {
      for (const reader of readers) reader.close()
      if (code === 0 || code === null) resolvePromise()
      else reject(new Error(`Log reader failed (exit ${code}).`))
    })
  })
}

export const wait = async (ms: number): Promise<void> =>
  new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms)
  })

export const canReachTcpPort = async (host: string, port: number): Promise<boolean> => {
  const net = await import('node:net')

  return new Promise((resolvePromise) => {
    const socket = net.createConnection({ host, port })
    const finish = (result: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolvePromise(result)
    }

    socket.setTimeout(1_500)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export const waitForTcpPort = async (
  host: string,
  port: number,
  timeoutMs = 20_000,
): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (await canReachTcpPort(host, port)) {
      return
    }

    await wait(500)
  }

  throw new Error(`Timed out waiting for ${host}:${port}`)
}

export const waitForHttp = async (url: string, timeoutMs = 20_000): Promise<void> => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok || response.status === 401) {
        return
      }
    } catch {
      // Retry until timeout.
    }
    await wait(500)
  }

  throw new Error(`Timed out waiting for ${url}`)
}

export const waitForLogMatch = async (
  logFile: string,
  pattern: RegExp,
  timeoutMs = 20_000,
): Promise<string | null> => {
  const globalPattern = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  )

  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(logFile)) {
      const text = readFileSync(logFile, 'utf8')
      const matches = Array.from(text.matchAll(globalPattern))
      const lastMatch = matches.at(-1)
      if (lastMatch?.[0]) {
        return lastMatch[0]
      }
    }
    await wait(500)
  }

  return null
}

export const getServiceLogFile = (service: ServiceName): string =>
  resolve(paths.logsDir, `${service}.log`)

export const spawnDetachedService = (
  service: ServiceName,
  cwd: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): { logFile: string; pid: number } => {
  const logFile = getServiceLogFile(service)
  rmSync(logFile, { force: true })
  const logHandle = openSync(logFile, 'w', 0o600)
  const child = spawn(command, args, {
    cwd,
    detached: true,
    windowsHide: true,
    env,
    stdio: ['ignore', logHandle, logHandle],
  })

  closeSync(logHandle)
  child.unref()

  if (!child.pid) {
    throw new Error(`Failed to start ${service}`)
  }

  return {
    logFile,
    pid: child.pid,
  }
}

export const stopProcessGroup = (pid: number): void => {
  if (!isProcessAlive(pid)) {
    return
  }

  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    process.kill(pid, 'SIGTERM')
  }
}

export const tailLogFile = async (filePath: string, follow: boolean): Promise<void> => {
  if (!existsSync(filePath)) {
    throw new Error(`Log file not found: ${filePath}`)
  }

  const initial = readFileSync(filePath, 'utf8')
  const start = Math.max(0, initial.length - LOG_TAIL_BYTES)
  // A truncated first line might begin in the middle of a credential URL.
  const lineStart = start === 0 ? 0 : initial.indexOf('\n', start) + 1
  let pending = lineStart > 0 || start === 0 ? initial.slice(lineStart) : ''
  const publishLines = (): void => {
    const end = pending.lastIndexOf('\n')
    if (end < 0) return
    process.stdout.write(safeDiagnosticText(pending.slice(0, end + 1)))
    pending = pending.slice(end + 1)
  }
  if (!follow) {
    process.stdout.write(safeDiagnosticText(pending))
    return
  }
  publishLines()
  let offset = initial.length
  await new Promise<void>((resolvePromise) => {
    const watcher = watch(filePath, () => {
      const contents = readFileSync(filePath, 'utf8')
      if (contents.length < offset) { offset = 0; pending = '' }
      pending += contents.slice(offset)
      offset = contents.length
      publishLines()
    })

    const shutdown = () => {
      watcher.close()
      resolvePromise()
    }

    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  })
}
