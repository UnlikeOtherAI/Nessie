import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshotPath = resolve(REPO_ROOT, 'e2e/screenshots/executors/windows-companion.png')
const failureScreenshotPath = resolve(REPO_ROOT, 'e2e/screenshots/executors/windows-companion-failure.png')
const executorId = '00000000-0000-4000-8000-000000000701'

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
let page
try {
  const context = await browser.newContext({
    locale: 'en-GB',
    deviceScaleFactor: 1,
    viewport: { height: 900, width: 1280 },
  })
  page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/executor-companion/index.html?scene=running`)
  await page.getByRole('heading', { name: 'Nessie Desktop companion' }).waitFor()
  const stop = page.getByRole('button', { name: 'Stop computer', exact: true })
  await stop.waitFor()
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--main').trim() !== '')

  const text = await page.locator('body').innerText()
  for (const expected of [
    // The process's state in words (lib/status-sentences.ts), not its name.
    'Computer: Running · Folder: Nessie',
    'Agents can use only the folder chosen when this computer was connected in Nessie Desktop.',
    'Forget pairing on this computer',
    'permanently deletes local draft copies',
  ]) {
    if (!text.includes(expected)) throw new Error(`Executor companion visual is missing: ${expected}`)
  }
  if (await page.getByRole('button', { name: /Change folder|Save permissions/ }).count()) {
    throw new Error('Nessie must not expose machine resource permission controls.')
  }
  if (text.includes('C:\\') || text.includes('/Users/')) {
    throw new Error('Executor companion visual disclosed a full local path.')
  }
  if (errors.length > 0) throw new Error(`Executor companion page errors: ${errors.join(' | ')}`)

  await mkdir(dirname(screenshotPath), { recursive: true })
  await page.screenshot({ fullPage: true, path: screenshotPath })
  await page.goto(`${ADMIN_URL}/e2e/executor-companion/index.html?scene=recovery`)
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  const start = page.getByRole('button', { name: 'Start computer', exact: true })
  const forget = page.getByRole('button', { name: 'Forget pairing on this computer', exact: true })
  await retry.waitFor()
  await page.getByText('Status unavailable on this device.').waitFor()
  assert.equal(await forget.count(), 0)
  await retry.click()
  await stop.waitFor()
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  await stop.click()
  await page.getByText('Waiting for the computer to stop…', { exact: true }).waitFor()
  assert.equal(await stop.count(), 0)
  assert.equal(await start.count(), 0)
  assert.equal(await forget.isDisabled(), true)
  await page.clock.fastForward(3100)
  await retry.waitFor()
  assert.equal(await forget.count(), 0)
  await retry.click()
  await start.waitFor()
  assert.equal(await forget.isEnabled(), true)
  assert.equal(await page.getByText('Still stopping this computer.').count(), 0)
  await page.clock.fastForward(6100)
  assert.deepEqual(await page.evaluate(() => window.__companionFixture), {
    actions: [{ command: 'executor_companion_stop', executorId }], reads: 5,
  })
  assert.deepEqual(errors, [])
  console.log(`Executor companion visual passed: ${screenshotPath}`)
  await context.close()
} catch (error) {
  if (page) {
    await mkdir(dirname(failureScreenshotPath), { recursive: true })
    await page.screenshot({ fullPage: true, path: failureScreenshotPath }).catch(() => undefined)
    console.error(`Executor companion failure screenshot: ${failureScreenshotPath}`)
  }
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
