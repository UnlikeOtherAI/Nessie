import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { prepareNativeFixture } from './native-fixture.mjs'
import { serveAdminCache } from './server.mjs'
import { waitForNativeCache } from './browser.mjs'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'

assert.equal(process.platform, 'win32')
const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const executable = resolve(process.env.NATIVE_ADMIN_CACHE_EXECUTABLE)
const port = Number(process.env.NATIVE_ADMIN_CACHE_PORT ?? 5896)
const native = resolve(output, 'native')
await mkdir(native, { recursive: true })
const launcher = fileURLToPath(new URL('./windows-launch.ps1', import.meta.url))
const launch = (action, graceful = false) => execFileSync('pwsh.exe', ['-NoProfile', '-File', launcher,
  '-Action', action, '-Executable', executable, '-Directory', native, ...(graceful ? ['-Graceful'] : [])],
{ stdio: 'pipe' })
const baseline = resolve(output, 'baseline-server')
const final = resolve(output, 'final-server')
const releases = {
  baseline: await prepareNativeFixture(process.env.NATIVE_ADMIN_CACHE_BASELINE_DIST, baseline),
  final: await prepareNativeFixture(process.env.NATIVE_ADMIN_CACHE_DIST, final),
}
let observed = []
const fixture = await serveAdminCache({ directory: baseline, port, requireSignIn: true,
  evidence: async (sample) => { observed.push(sample) } })
const results = { sourceRevision: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
  executable, releases, samples: [] }
let browser
let page
const save = () => writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
const connect = async () => {
  launch('Start')
  const deadline = Date.now() + 30_000
  let error
  while (Date.now() < deadline) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 1_000 })
      page = browser.contexts()[0].pages().find((page) => page.url().startsWith(`http://localhost:${port}`))
      if (page) { page.setDefaultTimeout(30_000); return JSON.parse(await readFile(resolve(native, 'process.json'))) }
      await browser.close()
    } catch (cause) { error = cause }
    await delay(100)
  }
  throw error ?? new Error('Native WebView2 page not found')
}
const stop = async (graceful = false) => {
  if (graceful) await page.getByRole('button', { name: 'Close window', exact: true }).click()
    .catch((error) => { if (!page.isClosed()) throw error })
  launch('Stop', graceful)
  await browser?.close().catch(() => undefined)
  browser = undefined
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (!await fetch('http://127.0.0.1:9333/json/version').then(() => true).catch(() => false)) return
    await delay(100)
  }
  throw new Error('Owned native WebView2 process did not exit')
}
const row = () => page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first()
try {
  for (const phase of ['baseline', 'final']) {
    fixture.useDirectory(phase === 'baseline' ? baseline : final)
    fixture.releaseSession(); fixture.fixture().release()
    await connect()
    results.engine = browser.version()
    if (phase === 'baseline') {
      await page.getByRole('button', { name: 'One-off login code', exact: true }).click()
      await page.getByRole('textbox', { name: 'One-off login code', exact: true }).fill('a'.repeat(43))
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.getByRole('button', { name: /^projects$/i }).click()
      await page.getByRole('button', { name: 'Expand conversations with CTO', exact: true }).click()
    }
    await row().waitFor()
    await page.waitForFunction(() => Object.keys(localStorage).some((key) =>
      key.endsWith(':nessie.read-cache.v2') && localStorage.getItem(key).includes('CTO conversation 1')))
    if (phase === 'final') await waitForNativeCache(page, releases.final.version)
    await stop(true)
    fixture.holdSession(); fixture.fixture().hold(true)
    for (let run = 1; run <= 5; run++) {
      observed = []; fixture.resetRequests()
      const nativeProcess = await connect()
      await row().waitFor()
      const deadline = Date.now() + 10_000
      while (!observed.some((sample) => sample.kind === 'usable') && Date.now() < deadline) await delay(25)
      const sample = observed.find((sample) => sample.kind === 'usable')
      assert(sample, 'the native document reports a painted saved row')
      assert.equal(sample.authAnswered, false)
      assert.equal(sample.summariesAnswered, false)
      const settle = Date.now() + 3_000
      while (Date.now() < settle && fixture.requests.some((request) => !request.api && !request.finishedAt)) {
        await delay(25)
      }
      results.samples.push({ phase, run, process: nativeProcess, sample,
        processToUsableMs: sample.atMs - nativeProcess.birthMs,
        requests: fixture.requests.map((request) => ({ ...request })) })
      await save()
      process.stdout.write(`PASS ${phase} native restart ${run}: ${sample.atMs - nativeProcess.birthMs} ms\n`)
      await stop()
    }
  }
  fixture.releaseSession(); fixture.fixture().release()
  await connect(); await row().waitFor()
  await writeFile(resolve(final, 'native-cache-release.txt'), 'accepted-update')
  const update = await writeNativeAdminBundle(final)
  await page.keyboard.press('Control+r')
  const popup = () => page.getByRole('dialog', { name: 'Update Nessie?', exact: true })
  await popup().waitFor()
  await page.screenshot({ path: resolve(output, 'windows-update-available.png') })
  await popup().getByRole('button', { name: 'Not now', exact: true }).click()
  await popup().waitFor({ state: 'hidden' })
  await stop(); await connect(); await row().waitFor()
  assert.equal(await page.locator('meta[name="nessie-admin-release"]').getAttribute('content'), releases.final.version)
  await page.keyboard.press('Control+r'); await popup().waitFor()
  await popup().getByRole('button', { name: 'Update', exact: true }).click()
  await page.waitForFunction((version) => document.querySelector('meta[name="nessie-admin-release"]')?.content === version,
    update.version)
  await row().waitFor()
  results.flows = ['normal one-off sign-in', 'abrupt native process termination', 'held-response saved content',
    'push-only worker adoption', 'Update popup', 'Cancel and native restart', 'Update and hard refresh']
  await save()
} catch (error) {
  results.failure = String(error)
  results.failureText = await page?.locator('body').innerText().catch(() => '')
  await save()
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
  throw error
} finally {
  fixture.releaseSession(); fixture.fixture().release()
  await stop().catch(() => undefined)
  launch('Remove')
  await fixture.close()
}
