import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const require = createRequire(resolve(root, 'admin/package.json'))
const { chromium } = require('playwright-core')
const runtime = process.env.NESSIE_RECOVERY_WEB_NODE_MODULES
if (!runtime) throw new Error('Set NESSIE_RECOVERY_WEB_NODE_MODULES to the React Native Web preview runtime.')
const webRequire = createRequire(resolve(runtime, '../package.json'))
const { build } = webRequire('esbuild')
const built = await build({
  entryPoints: [resolve(root, 'mobile/test/connection-recovery/fixture.tsx')],
  bundle: true, write: false, platform: 'browser', jsx: 'automatic',
  alias: {
    'react-native': resolve(runtime, 'react-native-web'),
    'react': resolve(runtime, 'react'), 'react-dom': resolve(runtime, 'react-dom'),
    // Fixture does not use these; locale imports are type-only.
  },
  define: { 'process.env.NODE_ENV': '"development"' },
})
const server = createServer((_request, response) => {
  if (_request.url === '/fixture.js') {
    response.setHeader('Content-Type', 'text/javascript')
    response.end(built.outputFiles[0].contents)
  } else response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style><div id="root"></div><script src="/fixture.js"></script>')
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const artifacts = resolve(process.env.NESSIE_RECOVERY_ARTIFACTS ?? '/tmp/nessie-connection-recovery', String(Date.now()))
await mkdir(artifacts, { recursive: true })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 960 }]) {
    for (const theme of ['dark', 'light']) {
      const page = await browser.newPage({ viewport })
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.clock.install()
      await page.goto(`http://127.0.0.1:${server.address().port}/?${theme === 'light' ? 'light' : ''}`)
      await page.waitForFunction(() => window.recovery)
      await page.evaluate(() => { window.recovery.noteLoadStart(); window.recovery.noteLoadFailure(); window.recovery.noteLoadEnd() })
      const retry = page.getByRole('button', { name: 'Retry', exact: true })
      await retry.waitFor()
      const bounds = await retry.boundingBox()
      assert.ok(bounds.height >= 44 && bounds.width >= 44)
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) < 2)
      assert.ok(bounds.y > viewport.height * 0.4 && bounds.y < viewport.height * 0.65)
      await page.screenshot({ path: resolve(artifacts, `${viewport.width}-${theme}-unavailable.png`) })
      // A failure followed by load-end stays a failure. The app asks again by itself, once.
      assert.equal(await page.evaluate(() => window.recovery.webviewKey), 0)
      await page.clock.runFor(2500)
      await page.getByRole('button', { name: 'Connecting…' }).waitFor()
      await page.clock.runFor(12000)
      assert.equal(await page.evaluate(() => window.recovery.webviewKey), 1)
      await page.evaluate(() => { window.recovery.noteLoadStart(); window.recovery.noteLoadFailure() })
      await retry.waitFor()
      // Manual retries never inherit the automatic retry limit.
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await retry.click()
        await page.getByRole('button', { name: 'Connecting…' }).waitFor()
        await page.evaluate(() => window.recovery.noteLoadStart())
        assert.equal(await page.evaluate(() => window.recovery.reloadPath), '/channels/example?view=files#message')
        await page.evaluate(() => { window.recovery.noteLoadFailure(); window.recovery.noteLoadEnd() })
        await retry.waitFor()
      }
      await retry.click()
      await page.getByRole('button', { name: 'Connecting…' }).waitFor()
      await page.screenshot({ path: resolve(artifacts, `${viewport.width}-${theme}-retrying.png`) })
      await page.evaluate(() => window.recovery.noteLoadStart())
      await page.clock.runFor(31000)
      await retry.waitFor() // Hung navigation releases the button.
      await retry.click()
      await page.evaluate(() => { window.recovery.noteLoadStart(); window.recovery.noteLoadEnd(); window.recovery.markBooted() })
      await page.locator('[data-state="ready"]').waitFor()
      await page.clock.runFor(60000)
      assert.equal(await page.evaluate(() => window.recovery.loadState), 'ready')
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
  for (const appName of ['Nessie', 'Nessie Family']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.goto(`http://127.0.0.1:${server.address().port}/?${appName === 'Nessie Family' ? 'family' : ''}`)
    await page.waitForFunction(() => window.recovery)
    await page.evaluate(() => window.recovery.noteLoadFailure())
    await page.getByText(`Can’t reach ${appName}`, { exact: true }).waitFor()
    await page.close()
  }
  const watchdog = await browser.newPage()
  await watchdog.clock.install()
  await watchdog.goto(`http://127.0.0.1:${server.address().port}/`)
  await watchdog.waitForFunction(() => window.recovery)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await watchdog.evaluate(() => { window.recovery.noteLoadStart(); window.recovery.noteLoadEnd() })
    await watchdog.clock.runFor(10000)
  }
  await watchdog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
  assert.equal(await watchdog.evaluate(() => window.recovery.webviewKey), 4)
  // Stale route acknowledgements after a failed load cannot hide recovery.
  await watchdog.evaluate(() => { window.recovery.noteLoadFailure(); window.recovery.markBooted() })
  await watchdog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
  // A page that hung and then failed is asked for as soon as any failed one, not as a slow page is.
  const late = await browser.newPage()
  await late.clock.install()
  await late.goto(`http://127.0.0.1:${server.address().port}/`)
  await late.waitForFunction(() => window.recovery)
  await late.evaluate(() => window.recovery.noteLoadStart())
  await late.clock.runFor(31000)
  await late.getByRole('button', { name: 'Retry', exact: true }).waitFor()
  await late.clock.runFor(10000)
  assert.equal(await late.evaluate(() => window.recovery.webviewKey), 0)
  await late.evaluate(() => window.recovery.noteLoadFailure())
  await late.clock.runFor(2500)
  await late.waitForFunction(() => window.recovery.webviewKey === 1)
  // The same for one that arrives late and stays blank.
  await late.evaluate(() => window.recovery.noteLoadStart())
  await late.clock.runFor(31000)
  await late.evaluate(() => window.recovery.noteLoadEnd())
  await late.clock.runFor(10000)
  assert.equal(await late.evaluate(() => window.recovery.webviewKey), 1)
  await late.clock.runFor(4500)
  await late.waitForFunction(() => window.recovery.webviewKey === 2)
  await late.close()
  // Returning from network settings recovers only the failed page.
  await watchdog.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await watchdog.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await watchdog.getByRole('button', { name: 'Connecting…' }).waitFor()
  assert.equal(await watchdog.evaluate(() => window.recovery.webviewKey), 5)
  await watchdog.evaluate(() => { window.recovery.noteLoadStart(); window.recovery.noteLoadEnd() })
  await watchdog.clock.runFor(10000)
  await watchdog.waitForFunction(() => window.recovery.webviewKey === 6)
  await watchdog.close()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.goto(`http://127.0.0.1:${server.address().port}/?de&light`)
  await page.waitForFunction(() => window.recovery)
  await page.evaluate(() => window.recovery.noteLoadFailure())
  await page.getByRole('button', { name: 'Erneut versuchen' }).waitFor()
  await page.screenshot({ path: resolve(artifacts, '390-de-light.png') })
  await page.close()
  console.log(`Connection recovery journeys passed. Screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await new Promise((done) => server.close(done))
}
