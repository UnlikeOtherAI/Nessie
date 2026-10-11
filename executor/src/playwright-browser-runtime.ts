import { resolveExecutorEntry } from './coding-session/host-spawn.js'
import type { ExecutorRuntime } from './coding-sessions-policy.js'
import type { ExecutorLocalMcpServer } from './mcp-servers.js'

/** All inputs stay on the computer. The packaged dependency is never resolved through npx. */
export const withPlaywrightBrowserRuntime = (servers: readonly ExecutorLocalMcpServer[], stateDir: string,
  runtime: ExecutorRuntime = { execPath: process.execPath, execArgv: process.execArgv,
    entry: resolveExecutorEntry(), packaged: process.env.NESSIE_EXECUTOR_PACKAGED_CLI === '1' }):
ExecutorLocalMcpServer[] => servers.map(server => server.browser ? {
  ...server, command: [runtime.execPath, ...runtime.execArgv, runtime.entry, 'serve-playwright-browser-mcp'],
  env: { NESSIE_BROWSER_CONFIGURATION: JSON.stringify(server.browser), NESSIE_BROWSER_STATE_DIR: stateDir,
    ...(runtime.packaged ? { NESSIE_EXECUTOR_PACKAGED_CLI: '1' } : {}) },
} : server)
