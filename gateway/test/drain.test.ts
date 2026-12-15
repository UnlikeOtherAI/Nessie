// The gateway had no signal handler at all: SIGTERM killed the process outright,
// so its APNs HTTP/2 session was severed without a GOAWAY and every dead-token
// verdict still in flight was lost — those tokens then kept being pushed to.
// `sender.close()` runs from the app's `onClose`, which only a real
// `app.close()` reaches.

import assert from 'node:assert/strict'
import test from 'node:test'

import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'
import { buildGatewayApp } from '../src/app.js'
import { drainGatewayServer, resolveShutdownTimeoutMs } from '../src/index.js'
import type { GatewayConfig, GatewaySender } from '../src/types.js'
import type { PushResult } from '@nessie/push'

const config: GatewayConfig = {
  apiKey: 'secret',
  host: '127.0.0.1',
  port: 0,
}

const sent = (): PushResult => ({ ok: true, status: 200, deadToken: false })

const closableSender = () => {
  let closed = 0
  const sender: GatewaySender = {
    sendApns: async () => sent(),
    sendFcm: async () => sent(),
    close: async () => {
      closed += 1
    },
  }
  return { sender, closedCount: () => closed }
}

test('drain closes the app, which is what tears the APNs session down, and exits 0', async () => {
  const { sender, closedCount } = closableSender()
  const app = buildGatewayApp({ config, sender, logger: false })
  await app.listen({ host: '127.0.0.1', port: 0 })

  const exits: number[] = []
  await drainGatewayServer({
    app,
    timeoutMs: 5_000,
    signal: 'SIGTERM',
    exit: (code) => exits.push(code),
  })

  assert.equal(closedCount(), 1, 'the APNs session must be closed, not severed')
  assert.deepEqual(exits, [0])
})

test('a drain that outlives its deadline exits 1 instead of waiting for SIGKILL', async () => {
  const exits: number[] = []
  // A close that never settles is the wedged-shutdown case the timer exists for.
  const wedged = { close: () => new Promise<void>(() => {}) }

  await drainGatewayServer({
    app: wedged,
    timeoutMs: 50,
    exit: (code) => exits.push(code),
  })

  assert.deepEqual(exits, [1], 'the hard timer must fire when the drain hangs')
})

test('a failed drain captures a fatal event and flushes before exiting', async (t) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const order: string[] = []
  const reporter = initNodeErrorReporting({
    dsn: undefined,
    component: 'gateway',
    surface: 'gateway',
    onEvent: (event) => order.push(`${event.level}:${String(event.tags?.fault_code)}`),
  })
  reporter.flush = async (timeoutMs) => {
    assert.ok(timeoutMs !== undefined && timeoutMs > 0 && timeoutMs <= 1_500)
    order.push('flushed')
    return true
  }

  await drainGatewayServer({
    app: { close: async () => { throw new Error('failed to close') } },
    timeoutMs: 500,
    exit: (code) => order.push(`exit:${code}`),
  })

  assert.deepEqual(order, ['fatal:drain_failed', 'flushed', 'exit:1'])
})

test('NESSIE_SHUTDOWN_TIMEOUT_MS overrides the 25s default, and junk falls back', () => {
  assert.equal(resolveShutdownTimeoutMs({}), 25_000)
  assert.equal(resolveShutdownTimeoutMs({ NESSIE_SHUTDOWN_TIMEOUT_MS: '  ' }), 25_000)
  assert.equal(resolveShutdownTimeoutMs({ NESSIE_SHUTDOWN_TIMEOUT_MS: '0' }), 25_000)
  assert.equal(resolveShutdownTimeoutMs({ NESSIE_SHUTDOWN_TIMEOUT_MS: 'soon' }), 25_000)
  assert.equal(resolveShutdownTimeoutMs({ NESSIE_SHUTDOWN_TIMEOUT_MS: '9000' }), 9_000)
  assert.equal(resolveShutdownTimeoutMs({ NESSIE_SHUTDOWN_TIMEOUT_MS: '1' }), 2)
})

test('a tiny shutdown budget still calls flush after a timed-out drain', async (t) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const order: string[] = []
  const reporter = initNodeErrorReporting({
    dsn: undefined,
    component: 'gateway',
    surface: 'gateway',
    onEvent: (event) => order.push(String(event.tags?.fault_code)),
  })
  reporter.flush = async (timeoutMs) => {
    assert.ok(timeoutMs !== undefined && timeoutMs > 0)
    order.push('flush')
    return true
  }
  await drainGatewayServer({
    app: { close: () => new Promise(() => {}) },
    timeoutMs: 1,
    exit: (code) => order.push(`exit:${code}`),
  })
  assert.deepEqual(order, ['drain_timeout', 'flush', 'exit:1'])
})
