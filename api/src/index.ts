import { captureNodeFault, flushNodeErrorReporting, installProcessFatalHandlers } from '@nessie/error-reporting/node'
import { initApiErrorReporting, isApiEntrypoint } from './instrument.js'

import { installApiShutdownHandlers } from './lifecycle.js'
import type * as Server from './server.js'

export { createCorsOriginChecker } from './lib/server-origin-policy.js'

// Load the route and worker graph when an application is actually constructed.
export const buildApp: typeof Server.buildApp = async options =>
  (await import('./server.js')).buildApp(options)

export const startApiServer: typeof Server.startApiServer = async options =>
  (await import('./server.js')).startApiServer(options)

// Only a standalone API process owns the OS signals — the same guard the worker
// uses (`worker/src/index.ts`), so an embedder that imports `buildApp` keeps its
// own SIGINT/SIGTERM instead of having this drain hijack them.
if (isApiEntrypoint) {
  try {
    initApiErrorReporting()
    installProcessFatalHandlers({ component: 'api', surface: 'api' })
    const { app, config, lifecycle, realtimeHub } = await startApiServer()
    installApiShutdownHandlers({
      app,
      hub: realtimeHub,
      lifecycle,
      timeoutMs: config.shutdownTimeoutMs,
    })
  } catch (error) {
    console.error('[api] Startup failed', error)
    captureNodeFault(error, {
      component: 'api', phase: 'startup', faultCode: 'startup_failed', level: 'fatal',
    })
    await flushNodeErrorReporting(2_000)
    process.exit(1)
  }
}
