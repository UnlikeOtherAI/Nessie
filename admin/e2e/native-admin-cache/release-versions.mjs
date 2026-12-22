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
const before = process.env.NATIVE_ADMIN_CACHE_BEFORE === '1'
const decline = before ? 'Cancel' : 'Not now'
const traceCache = (context) => context.addInitScript(() => {
  const Original = window.MessageChannel
  window.__cacheReplies = []
  window.MessageChannel = class extends Original {
    constructor() {
      super()
      this.port1.addEventListener('message', (event) => {
        if (event.data?.protocol === 1) window.__cacheReplies.push(event.data)
      })
    }
  }
})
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
  const notesDirectory = resolve(output, device, 'notes')
  await mkdir(resolve(notesDirectory, '2026/11'), { recursive: true })
  await writeFile(resolve(notesDirectory, '2026/11/2026-11-01-already-installed.json'),
    JSON.stringify({ schema: 1, audience: 'system', title: 'Already installed change', changes: ['This change is in the current version.'] }))
  await writeNativeAdminBundle(directory, { notesDirectory })
  const original = await number('1.0.0')
  const fixture = await serveAdminCache({ directory, latencyMs: 0, bytesPerSecond: 100_000_000 })
  const profile = resolve(output, device, 'profile')
  let context = await openNativeCacheContext(profile, options)
  let page = context.pages()[0]
  await traceCache(context)
  page.setDefaultTimeout(30_000)
  const popup = () => page.getByRole('dialog', { name: 'Update Nessie?', exact: true })
  const shot = async (state) => {
    if (state !== 'failure') {
      const panel = await page.getByRole('dialog').filter({ visible: true }).last().elementHandle()
      try {
        await page.waitForFunction(({ panel, width, height }) => {
          const box = panel?.getBoundingClientRect()
          return box && Math.abs(box.x + box.width / 2 - width / 2) <= 1
            && Math.abs(box.y + box.height / 2 - height / 2) <= 1
        }, { panel, ...options.viewport }, { timeout: 5_000 })
      } finally { await panel?.dispose() }
    }
    return page.screenshot({ path: resolve(output, `${device}-${state}.png`) })
  }
  const threadPath = `/api/v1/messaging/threads/${conversation(agents[0], 0).id}/messages`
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
    for (let index = 1; index <= 12; index++) {
      await writeFile(resolve(notesDirectory, '2026/11/2026-11-07-change-' + String(index).padStart(2, '0') + '.json'),
        JSON.stringify({ schema: 1, audience: 'system', title: 'A clearer update prompt ' + index,
          ...(index === 12 ? { pullRequest: 1646 } : {}),
          changes: Array.from({ length: 8 }, (_, line) => 'Change ' + (line + 1) +
            ': Read the release notes before deciding when to update. Your current version stays selected until you choose Update.') }))
    }
    await writeNativeAdminBundle(directory, { notesDirectory })
    const latest = await number('1.0.1')
    // A person deliberately checks for an update, then declines it.
    await page.keyboard.press('Control+r')
    await popup().waitFor()
    await popup().getByText('1.0.0', { exact: true }).waitFor()
    await popup().getByText('1.0.1', { exact: true }).waitFor()
    await shot('versioned-update')
    if (!before) {
      assert(!fixture.requests.some((request) => request.path.includes('/notes/')), 'notes are not requested before expansion')
      const catalogPath = '/.nessie-native-admin/notes/' + latest + '.json'
      fixture.holdPath(catalogPath)
      await popup().getByRole('button', { name: 'Show release notes', exact: true }).click()
      await popup().getByRole('status').waitFor()
      await shot('notes-loading')
      fixture.corrupt(catalogPath)
      fixture.releasePath(catalogPath)
      await popup().getByRole('alert').waitFor()
      await shot('notes-failed')
      fixture.corrupt(null)
      await popup().getByRole('button', { name: 'Try again', exact: true }).click()
      await popup().getByRole('heading', { name: 'A clearer update prompt 12', exact: true }).waitFor()
      await popup().getByText(/#1646/).waitFor()
      assert.equal(await popup().locator('article').count(), 10)
      assert.equal(await popup().getByText('Already installed change', { exact: true }).count(), 0)
      assert.equal(await popup().locator('[lang="en"]').count(), 1)
      const panel = await popup().boundingBox()
      assert(panel.height <= options.viewport.height * 0.8 + 1, 'dialog is capped at 80% of the viewport')
      assert(panel.width <= options.viewport.width * 0.8 + 1, 'expanded dialog uses at most 80% of the viewport width')
      assert(Math.abs(panel.x + panel.width / 2 - options.viewport.width / 2) <= 1, 'dialog is horizontally centred')
      assert(Math.abs(panel.y + panel.height / 2 - options.viewport.height / 2) <= 1, 'dialog is vertically centred')
      assert.equal(await popup().evaluate((element) => element.scrollWidth <= element.clientWidth), true)
      const body = popup().locator('.overflow-y-auto')
      assert(await body.evaluate((element) => element.scrollHeight > element.clientHeight), 'long notes scroll inside the dialog')
      const action = await popup().getByRole('button', { name: decline, exact: true }).boundingBox()
      assert(action.y + action.height <= panel.y + panel.height, 'decision buttons remain in the panel')
      await shot('notes-expanded')
      for (const button of await popup().getByRole('button').all()) {
        const bounds = await button.boundingBox()
        assert(bounds && bounds.height >= 44 && bounds.width >= 44, 'dialog controls retain 44-pixel touch targets')
      }
      await popup().getByRole('button', { name: 'Load more', exact: true }).click()
      await popup().getByRole('heading', { name: 'A clearer update prompt 1', exact: true }).waitFor()
      assert.equal(await popup().locator('article').count(), 12)
      await body.evaluate((element) => { element.scrollTop = element.scrollHeight })
      await shot('notes-end')
      await popup().getByRole('button', { name: 'Hide release notes', exact: true }).click()
      assert.equal(await popup().locator('article').count(), 0)
    }

    await popup().getByRole('button', { name: decline, exact: true }).click()
    await popup().waitFor({ state: 'hidden' })
    await advanceCooldown()

    if (!before) {
      await page.goto(`${fixture.origin}/channels`)
      await row().waitFor()
      // Native avatars use the same production bridge to open the shared menu.
      const avatar = page.getByRole('button', { name: 'Account menu', exact: true }).filter({ visible: true }).first()
      if (await page.evaluate(() => typeof window.__nessieToggleAccountMenu === 'function')) {
        await page.evaluate(() => window.__nessieToggleAccountMenu())
      } else await avatar.click()
      const menu = page.getByRole('menu', { name: 'Account menu', exact: true })
      await menu.getByRole('button', { name: 'Update Nessie', exact: true }).click()
      await popup().waitFor()
      await popup().getByText('1.0.1', { exact: true }).waitFor()
      await popup().getByRole('button', { name: decline, exact: true }).click()
      await popup().waitFor({ state: 'hidden' })
    }

    // Re-enter the conversation through the real sidebar after a full page reload.
    await page.goto(`${fixture.origin}/channels`)
    await row().waitFor()
    await advanceCooldown()
    await row().click()
    await popup().waitFor()
    await popup().getByText('Some content could not load. A newer version of Nessie is available. Update reloads Nessie. ' + decline + ' keeps your current version.',
      { exact: true }).waitFor()
    await shot('api-failure-update')
    await popup().getByRole('button', { name: decline, exact: true }).click()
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
    await traceCache(context)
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
    assert(await popup().getByRole('button', { name: decline, exact: true }).isDisabled())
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
    if (!before) {
      await writeFile(resolve(notesDirectory, '2026/11/2026-11-07-language-controls.json'), JSON.stringify({
        schema: 1, audience: 'system', title: 'Release notes stay in English', changes: ['The buttons follow your selected language.'],
      }))
      await writeNativeAdminBundle(directory, { notesDirectory })
      await number('1.0.2')
      for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
        const words = JSON.parse(await readFile(new URL('../../src/i18n/locales/' + locale + '/nativeShell.json',
          import.meta.url), 'utf8')).adminUpdate
        await page.evaluate((locale) => localStorage.setItem('nessie.language', locale), locale)
        await page.reload()
        const localized = page.getByRole('dialog', { name: words.title, exact: true })
        await localized.getByRole('button', { name: words.notNow, exact: true }).waitFor()
        await localized.getByRole('button', { name: words.showReleaseNotes, exact: true }).click()
        await localized.getByRole('heading', { name: 'Release notes stay in English', exact: true }).waitFor()
        const bounds = await localized.boundingBox()
        assert(bounds.height <= options.viewport.height * 0.8 + 1, locale + ' fits vertically')
        assert.equal(await localized.evaluate((element) => element.scrollWidth <= element.clientWidth), true,
          locale + ' has no horizontal overflow')
        if (locale === 'cs') await shot('notes-translated')
      }
    }
    results.push({ device, revision: process.env.NATIVE_ADMIN_CACHE_REVISION, viewport: options.viewport,
      before, platform: process.platform, node: process.version, original, latest,
      flows: ['current client has no prompt', 'current/new versions',
      'decline and failed read', 'recovery can be cancelled', 'no repeated prompts', 'Cancel and process restart',
      'busy buttons disabled', 'integrity failure retains current version', 'retry accepts and reloads new version'] })
    await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
    process.stdout.write(`PASS ${device} release versions and API recovery\n`)
  } catch (error) {
    await shot('failure').catch(() => undefined)
    await writeFile(resolve(output, `${device}-failure.json`), JSON.stringify({ error: String(error),
      replies: await page.evaluate(() => window.__cacheReplies),
      revision: await page.locator('meta[name="nessie-admin-release"]').getAttribute('content'),
      url: page.url(),
      geometry: await page.evaluate(() => {
        const panel = [...document.querySelectorAll('[role="dialog"]')]
          .filter((element) => element.getBoundingClientRect().width > 0).at(-1)
        return { panel: panel?.getBoundingClientRect().toJSON(),
          scrim: panel?.parentElement?.getBoundingClientRect().toJSON(),
          inset: panel?.parentElement && getComputedStyle(panel.parentElement).paddingBottom,
          viewport: { height: visualViewport?.height, top: visualViewport?.offsetTop },
          innerHeight, scrollY }
      }),
      body: await page.locator('body').innerText(), requests: fixture.requests }, null, 2))
    throw error
  } finally { await context.close(); await fixture.close() }
}
