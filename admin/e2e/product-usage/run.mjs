import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { ADMIN_URL, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installApi } from './api.mjs'

const before = process.env.PRODUCT_USAGE_BEFORE === '1'
const live = process.env.PRODUCT_USAGE_LIVE === '1'
const endpoint = 'https://unlikeotherai.com/_metrics-qa/v1/collect/nessie'
process.env.VITE_PRODUCT_ANALYTICS_ENDPOINT = endpoint
const output = resolve(process.env.PRODUCT_USAGE_SCREENSHOTS ?? resolve(homedir(), '.nessie', 'testing', 'product-usage', 'screenshots'), before ? 'before' : 'after')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = withShellBoot(await chromium.launch({ executablePath: chromiumPath(), headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }))
const results = []
try {
  for (const theme of ['nessie', 'midnight']) for (const [device, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: device === 'phone' })
    const state = await installApi(context)
    const batches = [], errors = [], statuses = []
    await context.addInitScript(() => {
      const write = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (window.failUsageSave && key.startsWith('nessie.product-counts')) throw new Error('Synthetic preference failure')
        return write.call(this, key, value)
      }
    })
    if (!live) await context.route(endpoint, async route => {
      batches.push(route.request().postDataJSON())
      await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': ADMIN_URL } })
    })
    let page = await context.newPage()
    const watch = () => {
      page.setDefaultTimeout(30_000); page.setDefaultNavigationTimeout(120_000)
      page.on('pageerror', error => errors.push(String(error)))
      if (live) page.on('request', request => { if (request.url() === endpoint && request.method() === 'POST') batches.push(request.postDataJSON()) })
      page.on('response', response => { if (response.url() === endpoint && response.request().method() === 'POST') statuses.push(response.status()) })
    }
    watch()
    const shot = async name => {
      // Let the switch's actual CSS transition finish before recording its state.
      await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        await Promise.all(document.getAnimations()
          .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map(animation => animation.finished.catch(() => undefined)))
      })
      await page.screenshot({ path: resolve(output, `${device}-${theme}-${name}.png`) })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
      if (!before && /^0[356789]|^10/.test(name) && device === 'phone') {
        await page.locator('.admin-page-body').evaluate(element => { element.scrollTop = element.scrollHeight })
        await page.screenshot({ path: resolve(output, `${device}-${theme}-${name}-bottom.png`) })
      }
    }
    const choice = () => page.getByRole('switch', { name: 'Share product counts', exact: true })
    const open = async () => {
      await page.goto(`${ADMIN_URL}/e2e/product-usage/index.html?theme=${theme}`)
      try { await page.getByRole('link', { name: 'Profile', exact: true }).waitFor() }
      catch (error) {
        await shot('failure-settings-menu')
        console.error('Fixture render errors:', errors)
        console.error('Fixture body:', await page.locator('body').innerText())
        throw error
      }
      await shot('01-settings-menu')
      await page.getByRole('link', { name: 'Profile', exact: true }).click()
      await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
      await page.getByText('Example team', { exact: true }).waitFor()
    }
    await open(); await shot('02-profile-top')
    if (before) {
      await page.locator('.admin-page-body').evaluate(element => { element.scrollTop = element.scrollHeight })
      await shot('03-profile-bottom')
      assert.equal(await choice().count(), 0)
    } else {
      await choice().scrollIntoViewIfNeeded()
      assert.equal(await choice().getAttribute('aria-checked'), 'true')
      await page.evaluate(() => window.usageFixture.flush())
      assert.ok(batches.flatMap(batch => batch.rows).some(row => row.measure === 'app_open'))
      await shot('03-default-on')
      await page.locator('.admin-page-body').evaluate(element => { element.scrollTop = element.scrollHeight })
      await shot('04-disclosure-bottom')
      await page.evaluate(() => { window.failUsageSave = true })
      await choice().click(); await page.getByRole('alert').filter({ hasText: 'Your choice could not be saved' }).waitFor()
      assert.equal(await choice().getAttribute('aria-checked'), 'false')
      await shot('05-save-error')
      await page.evaluate(() => { window.failUsageSave = false })
      await page.getByRole('button', { name: 'Save Off again' }).click()
      await shot('06-recovered-off')
      await choice().click(); assert.equal(await choice().getAttribute('aria-checked'), 'true')
      await shot('07-on')
      for (const operation of ['send', 'task', 'document']) await page.evaluate(operation => window.usageFixture[operation](), operation)
      state.failOperation = true
      assert.equal(await page.evaluate(() => window.usageFixture.task().then(() => false, () => true)), true)
      state.failOperation = false
      await page.evaluate(() => window.usageFixture.flush())
      const rows = batches.flatMap(batch => batch.rows)
      for (const activity of ['chat_send', 'task_create', 'document_create']) assert.ok(rows.some(row => row.activity === activity && row.measure === 'activity_complete'))
      assert.ok(rows.some(row => row.activity === 'task_create' && row.measure === 'load_error'))
      assert.doesNotMatch(JSON.stringify(batches), /PRIVATE|example\.test|10000000|Bearer|\/settings/)
      await page.close(); page = await context.newPage(); watch(); await open()
      await choice().scrollIntoViewIfNeeded(); assert.equal(await choice().getAttribute('aria-checked'), 'true')
      await shot('08-on-after-new-page')
      await choice().click(); assert.equal(await choice().getAttribute('aria-checked'), 'false')
      const afterRevoke = batches.length
      await shot('09-revoked')
      await page.evaluate(() => window.usageFixture.send()); await page.evaluate(() => window.usageFixture.flush())
      assert.equal(batches.length, afterRevoke)
      await page.close(); page = await context.newPage(); watch(); await open()
      await choice().scrollIntoViewIfNeeded(); assert.equal(await choice().getAttribute('aria-checked'), 'false')
      await page.evaluate(() => window.usageFixture.flush()); assert.equal(batches.length, afterRevoke)
      await shot('10-off-after-new-page')
      if (live) assert.ok(statuses.length > 0 && statuses.every(status => status === 204), `Live responses ${statuses}`)
    }
    assert.deepEqual(state.unexpected, [], 'Fixture must handle every API read explicitly')
    assert.deepEqual(errors, [], 'No browser rendering errors')
    results.push({ device, theme, batches: batches.length, statuses, operationWrites: state.writes.length })
    await context.close()
  }
  await writeFile(resolve(output, 'verification.json'), JSON.stringify({ before, live, results }, null, 2))
  console.log(JSON.stringify({ before, live, results }))
} finally { await browser.close(); await stopProcess(admin) }
