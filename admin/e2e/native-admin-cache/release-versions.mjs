import assert from 'node:assert/strict'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openNativeCacheContext, waitForNativeCache } from './browser.mjs'
import { serveAdminCache } from './server.mjs'
import { writeNativeAdminBundle } from '../../scripts/native-admin-bundle.mjs'
import { agents, conversation } from '../channel-menu-loading/fixtures.mjs'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const results = []
for (const [device, options] of Object.entries({
  desktop: { viewport: { width: 1280, height: 800 }, formFactor: 'ipad' },
  phone: { viewport: { width: 390, height: 844 }, formFactor: 'phone' },
})) {
  const directory = resolve(output, device, 'server')
  await cp(resolve(process.env.NATIVE_ADMIN_CACHE_DIST), directory, { recursive: true })
  const number = async (releaseVersion) => {
    const pointer = resolve(directory, '.nessie-native-admin-version.json')
    const release = { ...JSON.parse(await readFile(pointer, 'utf8')), releaseVersion }
    await mkdir(resolve(directory, '.nessie-native-admin/releases'), { recursive: true })
    await writeFile(resolve(directory, '.nessie-native-admin/releases', `${release.version}.json`), JSON.stringify(release))
    await writeFile(pointer, JSON.stringify(release))
    return release.version
  }
  const original = await number('1.0.0')
  const fixture = await serveAdminCache({ directory, latencyMs: 0, bytesPerSecond: 100_000_000 })
  const profile = resolve(output, device, 'profile')
  let context = await openNativeCacheContext(profile, options)
  let page = context.pages()[0]
  await context.addInitScript(() => {
    const Original = window.MessageChannel
    window.__cacheReplies = []
    window.MessageChannel = class extends Original {
      constructor() {
        super()
        this.port1.addEventListener('message', (event) => window.__cacheReplies.push(event.data))
      }
    }
  })
  page.setDefaultTimeout(30_000)
  const popup = () => page.getByRole('dialog', { name: 'Update Nessie?', exact: true })
  const shot = (state) => page.screenshot({ path: resolve(output, `${device}-${state}.png`) })
  const threadPath = `/api/threads/${conversation(agents[0], 0).id}/messages`
  const row = () => page.getByText('CTO conversation 1', { exact: true }).filter({ visible: true }).first()
  let clockNow = Date.now()
  const advanceCooldown = async () => {
    clockNow += 120_000
    await page.clock.setSystemTime(clockNow)
  }
  try {
    await page.clock.install()
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    await waitForNativeCache(page, original)
    await advanceCooldown()
    fixture.failApi(threadPath, 502)
    const checked = page.waitForRequest((request) => new URL(request.url()).pathname === '/.nessie-native-admin-version.json')
    await row().click()
    await checked
    await delay(250)
    assert.equal(await popup().count(), 0, 'a current client does not receive an update prompt after an API failure')

    await writeFile(resolve(directory, 'native-cache-release.txt'), 'versioned update')
    await writeNativeAdminBundle(directory)
    const latest = await number('1.0.1')
    // A person deliberately checks for an update, then declines it.
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    await popup().getByText('1.0.0', { exact: true }).waitFor()
    await popup().getByText('1.0.1', { exact: true }).waitFor()
    await shot('versioned-update')
    await popup().getByRole('button', { name: 'Cancel', exact: true }).click()
    await popup().waitFor({ state: 'hidden' })
    await advanceCooldown()

    // Re-enter the conversation through the real sidebar after a full page reload.
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    await advanceCooldown()
    await row().click()
    await popup().waitFor()
    await popup().getByText('Some content could not load. A newer version of Nessie is available. Update reloads Nessie. Cancel keeps your current version.',
      { exact: true }).waitFor()
    await shot('api-failure-update')
    await popup().getByRole('button', { name: 'Cancel', exact: true }).click()
    await popup().waitFor({ state: 'hidden' })
    const requestsBeforeRetry = fixture.requests.length
    await advanceCooldown()
    await page.getByRole('button', { name: /retry|try again/i }).first().click()
    await delay(3_000)
    assert(fixture.requests.slice(requestsBeforeRetry).some((request) => request.path === threadPath), 'retry reaches the API')
    assert.equal(await popup().count(), 0, 'cancelling recovery prevents repeated prompts for this candidate')

    // Restart without the cooldown-test clock. Acceptance uses the worker's real deadlines.
    await context.close()
    fixture.failApi(threadPath, null)
    context = await openNativeCacheContext(profile, options)
    page = context.pages()[0]
    page.setDefaultTimeout(30_000)
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    assert.equal(await page.locator('meta[name="nessie-admin-release"]').getAttribute('content'), original)
    assert.equal(await popup().count(), 0, 'Cancel retains the old release across a browser process restart')
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    const manifest = JSON.parse(await readFile(resolve(directory, '.nessie-native-admin/manifests', `${latest}.json`), 'utf8'))
    const file = manifest.files.find((file) => file.url === '/native-cache-release.txt')
    const object = `/.nessie-native-admin/objects/${file.sha256}${extname(file.url)}`
    fixture.corrupt(object); fixture.holdPath(object)
    await popup().getByRole('button', { name: 'Update', exact: true }).click()
    assert(await popup().getByRole('button', { name: 'Cancel', exact: true }).isDisabled())
    await popup().getByRole('button', { name: 'Updating…', exact: true }).waitFor()
    await shot('updating')
    fixture.releasePath(object)
    await popup().getByRole('alert').waitFor()
    await popup().getByText('1.0.0', { exact: true }).waitFor()
    await popup().getByText('1.0.1', { exact: true }).waitFor()
    await shot('update-failed')
    assert.equal(await page.locator('meta[name="nessie-admin-release"]').getAttribute('content'), original)
    fixture.corrupt(null)
    await popup().getByRole('button', { name: 'Update', exact: true }).click()
    await page.waitForFunction((version) => document.querySelector('meta[name="nessie-admin-release"]')?.content === version,
      latest)
    await row().waitFor()
    assert.equal(await popup().count(), 0)
    results.push({ device, original, latest, flows: ['current client has no prompt', 'current/new versions',
      'decline and failed read', 'recovery can be cancelled', 'no repeated prompts', 'Cancel and process restart',
      'busy buttons disabled', 'integrity failure retains current version', 'retry accepts and reloads new version'] })
    await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
    process.stdout.write(`PASS ${device} release versions and API recovery\n`)
  } catch (error) {
    await shot('failure').catch(() => undefined)
    await writeFile(resolve(output, `${device}-failure.json`), JSON.stringify({ error: String(error),
      replies: await page.evaluate(() => window.__cacheReplies),
      body: await page.locator('body').innerText(), requests: fixture.requests }, null, 2))
    throw error
  } finally { await context.close(); await fixture.close() }
}
