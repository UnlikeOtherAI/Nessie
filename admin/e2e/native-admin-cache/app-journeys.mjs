import assert from 'node:assert/strict'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openNativeCacheContext, waitForNativeCache } from './browser.mjs'
import { nativeCachePublicFormId, serveAdminCache } from './server.mjs'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const results = []
await mkdir(output, { recursive: true })
const until = async (condition) => {
  const deadline = Date.now() + 15_000
  while (!condition() && Date.now() < deadline) await delay(10)
  assert(condition(), 'expected HTTP fixture boundary was reached')
}
const cacheStatus = (target, version) => target.evaluate((version) => new Promise((done, reject) => {
  const channel = new MessageChannel()
  const timer = setTimeout(() => { channel.port1.close(); reject(new Error('cache status timed out')) }, 5_000)
  channel.port1.onmessage = ({ data }) => { clearTimeout(timer); channel.port1.close(); done(data) }
  navigator.serviceWorker.controller.postMessage({ type: 'nessie.native-admin-cache', action: 'status', version }, [channel.port2])
}), version)
for (const [name, options] of Object.entries({
  desktop: { viewport: { width: 1280, height: 800 }, formFactor: 'ipad' },
  phone: { viewport: { width: 390, height: 844 }, formFactor: 'phone' },
})) {
  const directory = resolve(output, name, 'server')
  await cp(resolve(process.env.NATIVE_ADMIN_CACHE_DIST), directory, { recursive: true })
  const fixture = await serveAdminCache({ directory, latencyMs: 0, bytesPerSecond: 100_000_000 })
  const profile = resolve(output, name, 'profile')
  let context
  let page
  const errors = []
  const numberRelease = async (version, releaseVersion) => {
    await mkdir(resolve(directory, '.nessie-native-admin/releases'), { recursive: true })
    await writeFile(resolve(directory, '.nessie-native-admin/releases', `${version}.json`),
      JSON.stringify({ schema: 1, version, releaseVersion }))
    const pointer = resolve(directory, '.nessie-native-admin-version.json')
    await writeFile(pointer, JSON.stringify({ ...JSON.parse(await readFile(pointer, 'utf8')), releaseVersion }))
  }
  const launch = async () => {
    context = await openNativeCacheContext(profile, options)
    page = context.pages()[0]
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(error.message))
  }
  const version = () => page.locator('meta[name="nessie-admin-release"]').getAttribute('content')
  const row = () => page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first()
  const popup = () => page.getByRole('dialog', { name: 'Update Nessie?', exact: true })
  const shot = (state) => page?.screenshot({ path: resolve(output, `${name}-${state}.png`) }) ?? Promise.resolve()
  const deploy = async (label) => {
    await writeFile(resolve(directory, 'native-cache-release.txt'), label)
    const release = await writeNativeAdminBundle(directory)
    await numberRelease(release.version, label === 'B' ? '1.0.1' : '1.1.0')
    const manifest = JSON.parse(await readFile(resolve(directory,
      '.nessie-native-admin/manifests', `${release.version}.json`), 'utf8'))
    const file = manifest.files.find((file) => file.url === '/native-cache-release.txt')
    return { ...release, object: `/.nessie-native-admin/objects/${file.sha256}${extname(file.url)}` }
  }
  await numberRelease(JSON.parse(await readFile(resolve(directory, '.nessie-native-admin-version.json'), 'utf8')).version, '1.0.0')
  try {
    // A real, HTTP-cached prior protocol: replacing its imported worker must
    // bypass the worker cache, not just reload URLs in the document cache.
    const workerPath = resolve(directory, 'native-admin-cache-worker.js')
    const worker = await readFile(workerPath, 'utf8')
    const reply = 'port.postMessage({ ok: true, protocol: 1, maxOperationMs: store.MAX_OPERATION_MS, ...result })'
    assert(worker.includes(reply))
    await writeFile(workerPath, worker.replace(reply, `delete result.cacheable; ${reply}`))
    const priorContext = await openNativeCacheContext(resolve(output, name, 'prior-protocol-profile'), options)
    try {
      const priorPage = priorContext.pages()[0]
      await priorPage.goto(`${fixture.origin}/native-admin-cache-store.js`)
      await priorPage.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js?nativeCache=1', { updateViaCache: 'all' })
        await navigator.serviceWorker.ready
        if (!navigator.serviceWorker.controller) await new Promise((done) => navigator.serviceWorker
          .addEventListener('controllerchange', done, { once: true }))
      })
      assert.equal((await cacheStatus(priorPage)).cacheable, undefined)
      await writeFile(workerPath, worker)
      await priorPage.goto(`${fixture.origin}/newsletter/subscribe/${nativeCachePublicFormId}`)
      let migrated = await cacheStatus(priorPage)
      const migrationDeadline = Date.now() + 30_000
      while (migrated.cacheable === undefined && Date.now() < migrationDeadline) {
        await delay(100)
        migrated = await cacheStatus(priorPage)
      }
      assert.equal(migrated.cacheable, false)
      assert.equal(migrated.selected, null, 'protocol negotiation cannot select a release from a public document')
      await priorPage.goto(`${fixture.origin}/channels`)
      await priorPage.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first().waitFor()
      const version = await priorPage.locator('meta[name="nessie-admin-release"]').getAttribute('content')
      await waitForNativeCache(priorPage, version)
      assert.equal((await cacheStatus(priorPage, version)).cacheable, true)
      assert.equal(await priorPage.evaluate(async () => (await navigator.serviceWorker.getRegistration('/')).updateViaCache), 'all')
    } finally { await writeFile(workerPath, worker); await priorContext.close() }
    await launch()
    // Upgrade an already installed push-only registration through the app's
    // own bootstrap, rather than granting it a ready cache worker in advance.
    await page.goto(`${fixture.origin}/native-admin-cache-store.js`)
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js?pushOnly=1')
      await navigator.serviceWorker.ready
    })
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    const a = await version()
    await numberRelease(a, '1.0.0')
    await waitForNativeCache(page, a)
    if (name === 'desktop') {
      await page.getByRole('button', { name: 'Account menu', exact: true }).click()
      await page.getByRole('button', { name: 'One-off login code', exact: true }).click()
      await page.getByRole('dialog', { name: 'One-off login code', exact: true }).waitFor()
    }
    const b = await deploy('B')
    const publicPage = await context.newPage()
    let publicNavigations = 0
    publicPage.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === publicPage.mainFrame()) publicNavigations += 1
    })
    await publicPage.goto(`${fixture.origin}/newsletter/subscribe/${nativeCachePublicFormId}`)
    const publicStatus = await cacheStatus(publicPage, b.version)
    assert.equal(publicStatus.cacheable, false)
    assert.equal(publicStatus.selected, a)
    // Cross the deferred first-seed boundary; a mismatched public document must
    // neither reload itself nor offer the admin installation's update dialog.
    await delay(2_500)
    assert.equal(publicNavigations, 1)
    assert.equal(await publicPage.getByRole('dialog', { name: 'Update Nessie?', exact: true }).count(), 0)
    await publicPage.close()
    await page.bringToFront()
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    assert.equal(await version(), a)
    await popup().getByText('1.0.0', { exact: true }).waitFor()
    await popup().getByText('1.0.1', { exact: true }).waitFor()
    const cancel = () => popup().getByRole('button', { name: 'Cancel', exact: true })
    const update = () => popup().getByRole('button', { name: 'Update', exact: true })
    for (const button of [cancel(), update()]) {
      await button.click({ trial: true })
      const bounds = await button.boundingBox()
      assert(bounds.height >= 44 && bounds.width >= 44, `update touch target: ${JSON.stringify(bounds)}`)
    }
    await shot('update-available')

    const pointer = '/.nessie-native-admin-version.json'
    fixture.holdPath(pointer)
    const beforeCancelCheck = fixture.requests.length
    await page.keyboard.press('Control+r')
    await until(() => fixture.requests.slice(beforeCancelCheck).some((request) => request.path === pointer))
    await cancel().click()
    await popup().waitFor({ state: 'hidden' })
    if (name === 'desktop') {
      await page.getByRole('dialog', { name: 'One-off login code', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Close One-off login code', exact: true }).click()
    }
    fixture.releasePath(pointer)
    await delay(300)
    assert.equal(await popup().count(), 0, 'late discovery cannot reopen a cancelled popup')
    await context.close()
    fixture.holdSession(); fixture.fixture().hold(true)
    await launch()
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    assert.equal(await version(), a, 'Cancel survives a genuine browser process restart')
    assert.equal(await popup().count(), 0)
    fixture.releaseSession(); fixture.fixture().release()
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    const route = page.url()
    await update().click()
    await page.waitForFunction((expected) => document.querySelector('meta[name="nessie-admin-release"]')
      ?.content === expected, b.version)
    await row().waitFor()
    assert.equal(page.url(), route, 'Update reloads the complete document at the current route')
    await waitForNativeCache(page, b.version)

    const c = await deploy('C')
    fixture.corrupt(c.object)
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    fixture.holdPath(pointer); fixture.holdPath(c.object)
    const beforeAcceptCheck = fixture.requests.length
    await page.keyboard.press('Control+r')
    await until(() => fixture.requests.slice(beforeAcceptCheck).some((request) => request.path === pointer))
    await update().click()
    const updating = popup().getByRole('button', { name: 'Updating…', exact: true })
    await updating.waitFor()
    assert(await cancel().isDisabled())
    fixture.releasePath(pointer)
    await delay(300)
    assert(await cancel().isDisabled(), 'late discovery must not re-enable Cancel during acceptance')
    assert(await updating.isDisabled())
    await shot('updating')
    fixture.releasePath(c.object)
    await popup().getByRole('alert').waitFor()
    assert.equal(await version(), b.version)
    await shot('update-failed')
    await cancel().click()
    await popup().waitFor({ state: 'hidden' })
    fixture.corrupt(null)
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    await update().click()
    await page.waitForFunction((expected) => document.querySelector('meta[name="nessie-admin-release"]')
      ?.content === expected, c.version)
    await row().waitFor()
    await waitForNativeCache(page, c.version)

    // Lose only this test profile's HTTP cache and selected bundle bytes.
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.clearBrowserCache'); await cdp.detach()
    await page.evaluate(async (selected) => {
      for (const name of await caches.keys()) if (name.startsWith(`nessie-native-admin-${selected}-`)) {
        await caches.delete(name)
      }
    }, c.version)
    fixture.setOffline(true)
    await page.reload()
    await page.getByRole('link', { name: 'Try again', exact: true }).waitFor()
    await shot('cache-loss-retry')
    fixture.setOffline(false)
    await page.getByRole('link', { name: 'Try again', exact: true }).click()
    await row().waitFor()
    assert.equal(await version(), c.version, 'recovery does not substitute an unaccepted release')
    await waitForNativeCache(page, c.version)
    assert.equal(await page.evaluate(async () => {
      for (const name of await caches.keys()) if (name.startsWith('nessie-native-admin-')) {
        if ((await (await caches.open(name)).keys()).some((key) => new URL(key.url).pathname.startsWith('/api/'))) {
          return true
        }
      }
      return false
    }), false, 'release caches contain no authenticated API responses')

    const login = () => page.getByRole('heading', {
      name: 'The European Slack alternative for an AI world', exact: true,
    })
    fixture.refuseSession(true)
    const refused = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/me'
      && response.status() === 403)
    await page.reload(); await refused
    await login().waitFor()
    assert.equal(await row().count(), 0, 'canonical access refusal removes saved content')
    await page.reload(); await login().waitFor()
    assert.equal(await row().count(), 0, 'restart cannot revive refused saved content')

    fixture.refuseSession(false)
    await page.getByRole('button', { name: 'One-off login code', exact: true }).click()
    await page.getByRole('textbox', { name: 'One-off login code', exact: true }).fill('a'.repeat(43))
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await row().waitFor()
    if (name === 'phone') await page.evaluate(() => window.__nessieToggleAccountMenu())
    else await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await login().waitFor()
    await page.reload(); await login().waitFor()
    assert.equal(await row().count(), 0, 'sign-out remains effective after cached-bundle restart')
    assert.deepEqual(errors, [])
    assert.deepEqual(fixture.fixture().unexpected, [])
    results.push({ viewport: name, oldVersion: a, acceptedVersion: c.version,
      flows: ['cached protocol replacement', 'push-worker adoption', 'public form isolation across deployment',
        'cancel-discovery race', 'Cancel and process restart',
        'Update and full reload', 'busy-discovery race', 'integrity failure and retry', 'cache-loss recovery',
        'canonical access refusal and restart', 'normal sign-out and restart', 'API responses excluded'] })
    await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
    process.stdout.write(`PASS ${name} app update and recovery journeys\n`)
  } catch (error) {
    await shot('failure').catch(() => undefined)
    await writeFile(resolve(output, `${name}-failure.json`), JSON.stringify({ error: String(error), errors,
      unexpected: fixture.fixture().unexpected, requests: fixture.requests }, null, 2))
    throw error
  } finally {
    fixture.releaseSession(); fixture.fixture().release()
    await context?.close(); await fixture.close()
  }
}
