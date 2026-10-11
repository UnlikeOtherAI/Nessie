import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BrowserTargetReferenceSchema } from '@nessie/schemas'
import { browserFacts, managedBrowserExecutable, parsePlaywrightBrowsers,
  withConfiguredPlaywrightBrowsers } from '../src/playwright-browser-configuration.js'
import { withPlaywrightBrowserRuntime } from '../src/playwright-browser-runtime.js'

const browser = { handle: 'work-chrome', label: 'Work Chrome', engine: 'chrome', mode: 'managed', localExtraction: false }
test('a missing explicitly selected executable never falls back to another installed browser', () => {
  for (const engine of ['chrome', 'msedge', 'chromium', 'firefox', 'webkit'] as const) {
    assert.throws(() => managedBrowserExecutable({ ...browser, mode: 'managed', engine,
      localExtraction: false, executablePath: join(tmpdir(), randomUUID(), 'missing-browser') }), /BROWSER_NOT_INSTALLED/)
  }
})
test('only safe configured browser facts reach a reviewed descriptor', () => {
  const privateConfig = { ...browser, mode: 'cdp', endpoint: 'http://localhost:9222', headers: { Authorization: 'private-canary' } }
  const [entry] = withConfiguredPlaywrightBrowsers([], [privateConfig])
  assert.deepEqual(browserFacts(entry!), { ...browser, mode: 'cdp' })
  assert.doesNotMatch(JSON.stringify(browserFacts(entry!)), /localhost|private-canary|Authorization/)
})
test('unsupported modes and malformed private configuration are refused', () => {
  for (const input of [{ ...browser, mode: 'extension' }, { ...browser, endpoint: 'ws://localhost:9222' },
    { ...browser, mode: 'playwright', endpoint: 'https://localhost' },
    { ...browser, mode: 'cdp', engine: 'firefox', endpoint: 'http://localhost' },
    { ...browser, mode: 'cdp', endpoint: 'http://secret@localhost' },
    { ...browser, headers: { Authorization: 'Bearer\r\ncanary' } }]) {
    assert.throws(() => parsePlaywrightBrowsers([input]))
  }
})
test('changing browser setup preserves opaque owner-configured MCP programs', () => {
  const ordinary = { name: 'kelpie', command: ['my-kelpie', 'mcp'] }
  const configured = withConfiguredPlaywrightBrowsers([ordinary], [browser])
  assert.equal(configured[0], ordinary)
  assert.deepEqual(withConfiguredPlaywrightBrowsers(configured, []), [ordinary])
  assert.throws(() => withConfiguredPlaywrightBrowsers([ordinary], [{ ...browser, handle: 'kelpie' }]))
})
test('an update launches the built-in browser on the current packaged runtime', () => {
  const [entry] = withConfiguredPlaywrightBrowsers([], [browser])
  const runtime = { entry: '/new/nessie-executor.cjs', execPath: '/new/nessie-executor-runtime', execArgv: [], packaged: true }
  const [started] = withPlaywrightBrowserRuntime([entry!], '/private/team-state', runtime)
  assert.deepEqual(started!.command, [runtime.execPath, runtime.entry, 'serve-playwright-browser-mcp'])
  assert.equal(started!.env?.NESSIE_EXECUTOR_PACKAGED_CLI, '1')
})
test('public references cannot include private dialling information or mixed provider identities', () => {
  assert.equal(BrowserTargetReferenceSchema.safeParse({ provider: 'executor', executorId: randomUUID(),
    handle: 'work-chrome', endpoint: 'http://localhost' }).success, false)
  assert.equal(BrowserTargetReferenceSchema.safeParse({ provider: 'kelpie', installationId: randomUUID(),
    handle: 'work-chrome' }).success, false)
})
