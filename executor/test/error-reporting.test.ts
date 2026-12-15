import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { afterEach, test } from 'node:test'

import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'

import {
  ExecutorUsageError,
  initializeExecutorErrorReporting,
  reportExecutorFault,
} from '../src/error-reporting.js'
import { guestRuntimeFaultCode } from '../src/guest-vm-faults.js'

const DSN = 'https://0123456789abcdef0123456789abcdef@sentry.example.test/123'
const optIn = { NESSIE_EXECUTOR_SENTRY_DSN: DSN }

afterEach(resetNodeErrorReportingForTest)

test('executor reporting requires its own valid DSN even with generic opt-ins', () => {
  const generic = { NESSIE_SENTRY_DSN: DSN, SENTRY_DSN: DSN }
  const packets: unknown[] = []
  const onEvent = (event: unknown) => { packets.push(event) }
  for (const value of [undefined, 'garbage', DSN.replace('https:', 'http:'), DSN.replace('/123', '/not-a-project')]) {
    assert.equal(initializeExecutorErrorReporting({ ...generic, NESSIE_EXECUTOR_SENTRY_DSN: value }, onEvent), false)
    assert.equal(reportExecutorFault('daemon', 'poll_failed'), false)
  }
  assert.equal(packets.length, 0)
  assert.equal(initializeExecutorErrorReporting(optIn, onEvent), true)
  assert.equal(reportExecutorFault('daemon', 'poll_failed'), true)
  assert.equal(packets.length, 1)
})

test('executor faults ignore a shared reporter initialized by another entry point', () => {
  const packets: unknown[] = []
  initNodeErrorReporting({
    component: 'api',
    surface: 'api',
    dsn: DSN,
    onEvent: (event) => { packets.push(event) },
  })
  assert.equal(initializeExecutorErrorReporting({ SENTRY_DSN: DSN }), false)
  assert.equal(reportExecutorFault('daemon', 'poll_failed'), false)
  assert.equal(packets.length, 0)
})

test('executor events discard error messages, stacks, codes and attached data', () => {
  const packets: unknown[] = []
  initializeExecutorErrorReporting(optIn, (event) => { packets.push(event) })
  const error = Object.assign(new Error('token=private-token @ local-user'), {
    name: 'local-user',
    code: 'secret-system-code',
    stack: 'Error\n at local-user (C:\\Users\\local-user\\executor\\private-file.js:17:2)\n'
      + ' at command (/home/local-user/executor/private-script.js:15:2)',
    stdout: 'private-stdout',
    stderr: 'private-stderr',
    env: { KEY: 'private-env' },
    cause: new Error('private-cause'),
  })
  assert.equal(reportExecutorFault('command_session', 'cleanup_failed', error), true)
  assert.equal(reportExecutorFault('command_session', 'cleanup_failed', error), false)
  const serialized = JSON.stringify(packets)
  assert.match(serialized, /"fault_code":"cleanup_failed"/)
  assert.doesNotMatch(serialized, /local-user|Users|home|private-|secret-system-code|stacktrace/)
})

test('routine executor failures are ignored even when classified by the CLI as fatal', () => {
  const packets: unknown[] = []
  initializeExecutorErrorReporting(optIn, (event) => { packets.push(event) })
  for (const code of [
    'ECONNREFUSED', 'EXECUTOR_API_TIMEOUT', 'EXECUTOR_CONNECTION_FENCED',
    'EXECUTOR_API_CANCELLED', 'LOCAL_INFERENCE_API_UNREACHABLE', 'ENOSPC',
  ]) {
    const error = new TypeError('request failed', { cause: Object.assign(new Error('details'), { code }) })
    assert.equal(reportExecutorFault('cli_failure', 'cli_failure', error, 'fatal'), false)
  }
  assert.equal(reportExecutorFault('cli_failure', 'cli_failure', new ExecutorUsageError(), 'fatal'), false)
  assert.equal(reportExecutorFault('daemon', 'poll_failed', new DOMException('', 'AbortError')), false)
  assert.equal(reportExecutorFault('daemon', 'poll_failed', new TypeError('unexpected')), true)
  assert.equal(packets.length, 1)
})

test('guest response fault recognition accepts only fixed codes and closed frames', () => {
  const fault = (body: string) => guestRuntimeFaultCode(Buffer.from(body))
  assert.equal(fault('{"code":"EXECUTOR_GUEST_CONTROL_PANIC"}'), 'EXECUTOR_GUEST_CONTROL_PANIC')
  assert.equal(fault('{"code":"EXECUTOR_GUEST_CAPABILITY_UNAVAILABLE"}'), undefined)
  assert.equal(fault('{"code":"EXECUTOR_GUEST_CONTROL_PANIC","raw":"private-token"}'), undefined)
  assert.equal(fault('{"code":"EXECUTOR_GUEST_SECRET"}'), undefined)
})

test('a broken pipe at a fatal boundary is reported', () => {
  const packets: unknown[] = []
  initializeExecutorErrorReporting(optIn, (event) => { packets.push(event) })
  const error = Object.assign(new Error('private pipe path'), { code: 'EPIPE' })
  assert.equal(reportExecutorFault('daemon', 'screen_relay_failed', error), false)
  assert.equal(reportExecutorFault('uncaught_exception', 'uncaught_exception', error, 'fatal'), true)
  assert.equal(packets.length, 1)
  assert.doesNotMatch(JSON.stringify(packets), /private pipe path/)
})

test('fatal process listeners have one owner and stop the child with reporting disabled', () => {
  const moduleUrl = new URL('../src/error-reporting.ts', import.meta.url).href
  for (const trigger of ['Promise.reject(new Error("fault"))', 'throw new Error("fault")']) {
    const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
      import { installExecutorFatalHandlers } from ${JSON.stringify(moduleUrl)}
      installExecutorFatalHandlers()
      installExecutorFatalHandlers()
      if (process.listenerCount('uncaughtException') !== 1
        || process.listenerCount('unhandledRejection') !== 1) process.exit(9)
      setInterval(() => {}, 60_000)
      ${trigger}
    `], { encoding: 'utf8', timeout: 10_000 })
    assert.equal(child.error, undefined)
    assert.equal(child.status, 1, child.stderr)
  }
})
