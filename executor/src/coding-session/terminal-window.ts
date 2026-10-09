import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { resolveExecutorEntry } from './host-spawn.js'
import { packagedJobHelper } from './process-control.js'
import { readJson, writeJsonAtomic, type CodingSessionPaths } from './session-files.js'

const run = promisify(execFile)
const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
const appleQuote = (value: string) => JSON.stringify(value)

/** This marker controls only the local window; hiding it never stops the PTY. */
export type TerminalWindow = { token: string; visible: boolean; tty?: string }
export const terminalWindowPath = (paths: CodingSessionPaths): string => join(paths.dir, 'terminal-window.json')

export const terminalWindowVisible = async (paths: CodingSessionPaths): Promise<boolean> => {
  const window = await readJson<TerminalWindow>(terminalWindowPath(paths))
  const client = await readJson<{ token: string; seenAt: number }>(join(paths.dir, 'terminal-window-client.json'))
  return Boolean(window?.visible && client?.token === window.token && Date.now() - client.seenAt < 3_000)
}

/** Open the executor's local terminal client, with literal paths/arguments on every OS. */
export const terminalWindowLaunch = (input: {
  platform: NodeJS.Platform; argv: readonly string[]; token: string; packaged: boolean; env: NodeJS.ProcessEnv
}): { file: string; args: string[] } => {
  if (input.platform === 'win32') {
    const helper = packagedJobHelper() ?? (input.packaged ? undefined
      : fileURLToPath(new URL('../../native/target/release/nessie-executor-native.exe', import.meta.url)))
    if (!helper) throw new Error('terminal_window_helper_missing')
    return { file: helper, args: ['terminal-window', '--', ...input.argv] }
  }
  const argv = input.packaged ? ['env', 'NESSIE_EXECUTOR_PACKAGED_CLI=1', ...input.argv] : [...input.argv]
  if (input.platform === 'darwin') {
    return { file: '/usr/bin/osascript', args: ['-e', [
      'tell application "Terminal"',
      `set terminalTab to do script ${appleQuote('exec ' + argv.map(shellQuote).join(' '))}`,
      `set custom title of terminalTab to ${appleQuote(input.token)}`,
      'set number of columns of terminalTab to 120',
      'set number of rows of terminalTab to 36',
      'activate',
      'return tty of terminalTab',
      'end tell',
    ].join('\n')] }
  }
  if (!input.env.DISPLAY && !input.env.WAYLAND_DISPLAY) throw new Error('terminal_window_no_desktop')
  return { file: 'x-terminal-emulator', args: ['-e', ...argv] }
}

export const createTerminalWindow = (paths: CodingSessionPaths, env: NodeJS.ProcessEnv) => {
  let current: TerminalWindow | undefined
  const hide = async () => {
    if (!current) return
    await writeJsonAtomic(terminalWindowPath(paths), { ...current, visible: false })
    // Terminal.app keeps finished shell windows according to the user's preferences.
    // Match the launched tab's TTY: shells may overwrite a custom window title.
    if (process.platform === 'darwin' && current.tty) {
      const deadline = Date.now() + 3_000
      while (Date.now() < deadline) {
        const client = await readJson<{ token: string; seenAt: number }>(join(paths.dir, 'terminal-window-client.json'))
        if (client?.token !== current.token || client.seenAt === 0) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await run('/usr/bin/osascript', ['-e', [
        'tell application "Terminal"',
        'repeat with terminalWindow in windows',
        `if tty of selected tab of terminalWindow is ${appleQuote(current.tty)} then`,
        'close terminalWindow',
        'end if', 'end repeat', 'end tell',
      ].join('\n')], { timeout: 10_000 }).catch(() => undefined)
    }
    current = undefined
  }
  return {
    hide,
    show: async (): Promise<void> => {
      if (current) await hide()
      current = { token: `nessie-terminal-${randomUUID()}`, visible: true }
      await writeJsonAtomic(terminalWindowPath(paths), current)
      try {
        const execArgv = process.execArgv.map((arg) => arg === 'tsx'
          ? pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href : arg)
        const launch = terminalWindowLaunch({
          platform: process.platform, token: current.token, env,
          packaged: process.env.NESSIE_EXECUTOR_PACKAGED_CLI === '1',
          argv: [process.execPath, ...execArgv, resolveExecutorEntry(), 'terminal-session-window',
            '--directory', paths.dir, '--token', current.token],
        })
        if (process.platform === 'linux') {
          await new Promise<void>((resolve, reject) => {
            const child = spawn(launch.file, launch.args, { env, detached: true, stdio: 'ignore' })
            child.once('error', reject)
            child.once('spawn', () => { child.unref(); resolve() })
          })
        } else {
          const launched = await run(launch.file, launch.args, { env: { ...env,
            ...(process.env.NESSIE_EXECUTOR_PACKAGED_CLI === '1' ? { NESSIE_EXECUTOR_PACKAGED_CLI: '1' } : {}),
          }, windowsHide: true, timeout: 15_000 })
          if (process.platform === 'darwin' && current) {
            const tty = launched.stdout.trim()
            if (!/^\/dev\/ttys?[A-Za-z0-9]+$/u.test(tty)) throw new Error('terminal_window_unavailable')
            current.tty = tty
            await writeJsonAtomic(terminalWindowPath(paths), current)
          }
        }
        const deadline = Date.now() + 20_000
        while (Date.now() < deadline) {
          const client = await readJson<{ token: string }>(join(paths.dir, 'terminal-window-client.json'))
          if (current && client?.token === current.token) return
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
        throw new Error('terminal_window_unavailable')
      } catch (error) {
        await hide()
        throw error
      }
    },
  }
}
