import './instrument.js'
import { pathToFileURL } from 'node:url'
import { captureNodeFault, getGlobalNodeReporter } from '@nessie/error-reporting/node'
import { PushProviderConfigurationError } from '@nessie/push'
import { buildGatewayApp } from './app.js'
import { loadGatewayConfig } from './config.js'
import { createGatewaySender } from './sender.js'

export { buildGatewayApp } from './app.js'
export { loadGatewayConfig } from './config.js'
export { createGatewaySender } from './sender.js'
export type {
  GatewayConfig,
  GatewayPushPayload,
  GatewayPushRequest,
  GatewayPushResponse,
  GatewayPushTarget,
  GatewaySender,
  GatewayTargetResult,
} from './types.js'

export const startGatewayServer = async () => {
  const config = loadGatewayConfig()
  const sender = createGatewaySender(config)
  const app = buildGatewayApp({ config, sender })

  await app.listen({
    host: config.host,
    port: config.port,
  })

  return app
}

// Hard ceiling on the drain. The gateway does not load `@nessie/config` (it has
// its own tiny env loader and no dependency on the package), so it reads the
// same `NESSIE_SHUTDOWN_TIMEOUT_MS` variable directly, with the same 25 s
// default the API's `shutdownTimeoutMs` carries.
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 25_000
const FLUSH_TIMEOUT_MS = 1_500
const MIN_SHUTDOWN_TIMEOUT_MS = 2

export const resolveShutdownTimeoutMs = (env: NodeJS.ProcessEnv): number => {
  const raw = env.NESSIE_SHUTDOWN_TIMEOUT_MS?.trim()
  if (!raw) return DEFAULT_SHUTDOWN_TIMEOUT_MS

  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_SHUTDOWN_TIMEOUT_MS
  return Math.max(MIN_SHUTDOWN_TIMEOUT_MS, parsed)
}

/**
 * Drain the gateway and exit.
 *
 * `app.close()` stops accepting and runs the registered `onClose`, which is
 * where `sender.close()` tears the APNs HTTP/2 session down with a GOAWAY.
 * Without this the session was severed mid-flight on every deploy and the
 * dead-token verdicts still in it were lost, so those tokens kept being pushed
 * to. The gateway holds no long-lived client connections of its own, so there
 * is nothing to notify first — unlike the API, it goes straight to close.
 */
export const drainGatewayServer = async (input: {
  // Only `close()` is needed, so the deadline branch is reachable in a test
  // without wedging a real listening server.
  app: { close: () => Promise<unknown> }
  timeoutMs: number
  exit?: (code: number) => void
  signal?: string
}): Promise<void> => {
  const exit = input.exit ?? ((code: number) => process.exit(code))
  const reporter = getGlobalNodeReporter()
  const timeoutMs = Math.max(MIN_SHUTDOWN_TIMEOUT_MS, input.timeoutMs)
  const finishBy = performance.now() + timeoutMs
  const flushReserve = Math.min(FLUSH_TIMEOUT_MS, Math.ceil(timeoutMs / 4))
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = Symbol('drain timed out')
  let exitCode = 0
  try {
    console.log(`[gateway] ${input.signal ?? 'shutdown'} received; draining`)
    await Promise.race([
      input.app.close(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(timedOut), timeoutMs - flushReserve)
      }),
    ])
  } catch (error) {
    exitCode = 1
    const timeout = error === timedOut
    console.error(timeout ? '[gateway] shutdown drain timed out' : '[gateway] drain failed')
    captureNodeFault(error instanceof Error ? { name: error.name, stack: error.stack } : new Error(), {
      component: 'gateway',
      phase: 'shutdown',
      faultCode: timeout ? 'drain_timeout' : 'drain_failed',
      level: 'fatal',
    })
  } finally {
    clearTimeout(timer)
  }
  const remaining = Math.max(1, Math.floor(finishBy - performance.now()))
  const flushMs = Math.min(FLUSH_TIMEOUT_MS, remaining)
  try {
    await Promise.race([
      reporter.flush(flushMs),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, flushMs) }),
    ])
  } finally {
    clearTimeout(timer)
    exit(exitCode)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const app = await startGatewayServer()
    const timeoutMs = resolveShutdownTimeoutMs(process.env)
    let draining = false
    const drain = (signal: string): void => {
      if (draining) return
      draining = true
      void drainGatewayServer({ app, timeoutMs, signal })
    }
    process.on('SIGTERM', () => drain('SIGTERM'))
    process.on('SIGINT', () => drain('SIGINT'))
  } catch (error) {
    if (!(error instanceof PushProviderConfigurationError)) {
      captureNodeFault(error instanceof Error ? { name: error.name, stack: error.stack } : new Error(), {
        component: 'gateway',
        phase: 'startup',
        faultCode: 'startup_failed',
        level: 'fatal',
      })
    }
    console.error('[gateway] startup failed', error)
    await getGlobalNodeReporter().flush(FLUSH_TIMEOUT_MS)
    process.exit(1)
  }
}
