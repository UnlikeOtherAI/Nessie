import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { agents } from '../read-cache/menu-fixture.mjs'
import { fixtureToken, serveAdminCache } from './server.mjs'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE
  ?? resolve(repoRoot, '.nessie/testing/native-admin-cache'))
const directory = resolve(process.env.NATIVE_ADMIN_CACHE_DIST ?? resolve(repoRoot, 'admin/dist'))
const runs = Number(process.env.NATIVE_ADMIN_CACHE_RUNS ?? 10)
const profile = resolve(output, 'profile')
const fixture = await serveAdminCache({ directory, port: resolveAdminPort() })
const token = fixtureToken()
const records = []
let activeContext
const save = () => writeFile(resolve(output, 'measurements.json'), JSON.stringify({
  directory, origin: fixture.origin,
  revision: process.env.NATIVE_ADMIN_CACHE_REVISION,
  requestDelayMs: 150, bytesPerSecond: 1_250_000, records }, null, 2))
await mkdir(output, { recursive: true })

const launch = async () => {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true, viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'en-GB',
    args: ['--host-resolver-rules=MAP app.localhost 127.0.0.1'],
  })
  // Structural native facts and the synthetic session are supplied before the
  // actual app's entry runs. Its QueryClient, storage and worker are unchanged.
  await context.addInitScript(({ token, agentIds }) => {
    window.__nessieNativeShell = { platform: 'android', formFactor: 'ipad' }
    window.ReactNativeWebView = { postMessage: () => undefined }
    window.__nessieNativeAdminOrigin = location.origin
    if (!localStorage.getItem('nessie.admin.token')) localStorage.setItem('nessie.admin.token', token)
    localStorage.setItem('nessie.sidebar.agent-conversations-expanded',
      JSON.stringify(Object.fromEntries(agentIds.map((id) => [id, true]))))
  }, { token, agentIds: agents.map((agent) => agent.id) })
  return context
}

try {
  for (let run = 0; run <= runs; run++) {
    fixture.resetRequests()
    if (run > 0) { fixture.holdSession(); fixture.fixture().hold(true) }
    const processStarted = performance.now()
    const context = await launch()
    activeContext = context
    const launchMs = performance.now() - processStarted
    const page = context.pages()[0] ?? await context.newPage()
    page.setDefaultTimeout(60_000)
    const started = performance.now()
    await page.goto(`${fixture.origin}/channels`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first().waitFor()
    const usableMs = performance.now() - started
    const processToUsableMs = performance.now() - processStarted
    // A cache hit can paint before React starts its revalidation effect.
    // Keep the measured usable timestamp, then prove that effect is held.
    if (run > 0) {
      const requestedBy = Date.now() + 5_000
      while (!fixture.requests.some((request) => request.path === '/api/auth/me') && Date.now() < requestedBy) {
        await delay(10)
      }
    }
    const beforeLiveSession = run > 0 && fixture.requests.some((request) =>
      request.path === '/api/auth/me' && !request.finishedAt)
    if (run > 0) assert(beforeLiveSession, 'saved content is visible while the live session response is held')
    fixture.releaseSession(); fixture.fixture().release()
    const timing = await page.evaluate(() => ({
      navigation: performance.getEntriesByType('navigation').map((entry) => entry.toJSON()),
      paints: performance.getEntriesByType('paint').map((entry) => entry.toJSON()),
      cacheBytes: Object.keys(localStorage).filter((key) => key.endsWith(':nessie.read-cache.v2'))
        .reduce((sum, key) => sum + localStorage.getItem(key).length, 0),
      release: document.querySelector('meta[name="nessie-admin-release"]')?.content ?? null,
    }))
    if (run === 0) {
      await page.waitForFunction(() => Object.keys(localStorage).some((key) =>
        key.endsWith(':nessie.read-cache.v2') && localStorage.getItem(key).includes('CTO conversation 1')))
      if (timing.release) await page.waitForFunction(async (version) => {
        const registration = await navigator.serviceWorker.getRegistration()
        if (!registration?.active) return false
        return new Promise((done) => {
          const channel = new MessageChannel()
          const timeout = setTimeout(() => { channel.port1.close(); done(false) }, 1000)
          channel.port1.onmessage = (event) => {
            clearTimeout(timeout); channel.port1.close(); done(event.data.active === version)
          }
          registration.active.postMessage({ type: 'nessie.native-admin-cache', action: 'status', version }, [channel.port2])
        })
      }, timing.release, { timeout: 180_000 })
    }
    const settleDeadline = Date.now() + 5_000
    while (Date.now() < settleDeadline) {
      const staticRequests = fixture.requests.filter((request) => !request.api)
      if (staticRequests.every((request) => request.finishedAt)
        && staticRequests.every((request) => Date.now() - request.at > 250)) break
      await delay(25)
    }
    records.push({ run, usableMs, processToUsableMs, launchMs, beforeLiveSession,
      ...timing, requests: fixture.requests.map((request) => ({ ...request })) })
    await save()
    await context.close() // Terminates the browser process; storageState cannot preserve HTTP/SW caches.
    activeContext = undefined
    assert.equal(fixture.fixture().unexpected.length, 0, 'fixture covers every real app API request')
    process.stdout.write(`${JSON.stringify({ run, usableMs, processToUsableMs, beforeLiveSession, release: timing.release,
      staticRequests: records.at(-1).requests.filter((request) => !request.api).length })}\n`)
  }
} catch (error) {
  const page = activeContext?.pages()[0]
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
  await writeFile(resolve(output, 'failure.json'), JSON.stringify({ error: String(error), requests: fixture.requests,
    text: await page?.locator('body').innerText().catch(() => ''),
    storage: await page?.evaluate(() => Object.fromEntries(Object.keys(localStorage)
      .map((key) => [key, localStorage.getItem(key)]))).catch(() => ({})),
  }, null, 2))
  throw error
} finally {
  fixture.releaseSession(); fixture.fixture().release()
  await activeContext?.close()
  await fixture.close()
}
