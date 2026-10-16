import { runMailScopes } from './mail-scope-run.mjs'
import { runThresholds } from './threshold-run.mjs'
import { runBenchmarks } from './benchmark.mjs'
import { runMedia } from './media-run.mjs'
import { runAdapters } from './adapters-run.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.CHAT_VIRTUALIZATION_SCREENSHOT_DIRECTORY
  || resolve(REPO_ROOT, 'e2e/screenshots/chat-virtualization')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const measurements = []
const settle = (page) => page.evaluate(async () => {
  let previous = ''; let stable = 0
  for (let frame = 0; frame < 240 && stable < 8; frame++) {
    await new Promise(requestAnimationFrame)
    const scroller = document.querySelector('[data-testid="history"]')
    const state = `${scroller.scrollTop}:${scroller.scrollHeight}:${scroller.clientHeight}`
    stable = state === previous ? stable + 1 : 0
    previous = state
  }
})
const distance = (page) => page.getByTestId('history').evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)
const open = async (width, query = '') => {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'en-GB' })
  const errors = []
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/index.html${query}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
  await page.locator('[data-message-id]').first().waitFor({ timeout: 180_000 })
  await settle(page)
  return { page, errors }
}
try {
  await mkdir(directory, { recursive: true })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const { page, errors } = await open(width)
    console.log('loaded', width)
    const history = page.getByTestId('history')
    assert.ok(await page.locator('[data-message-id]').count() < 60, 'mounted rows are bounded')
    assert.ok(await distance(page) <= 2, 'chat opens at latest')
    await page.screenshot({ path: resolve(directory, `${width}-latest.png`) })
    const appendMs = await page.evaluate(async () => {
      const start = performance.now(); window.__virtualFixture.append()
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame)
      return performance.now() - start
    })
    await settle(page)
    assert.ok(await distance(page) <= 2, 'append follows from the bottom')
    await history.evaluate((node) => { node.scrollTop = node.scrollHeight / 2 })
    await settle(page)
    console.log('reading', width)
    const beforeAppend = await history.evaluate((node) => node.scrollTop)
    await page.evaluate(() => window.__virtualFixture.append())
    await settle(page)
    assert.ok(Math.abs(await history.evaluate((node) => node.scrollTop) - beforeAppend) < 2, 'append preserves reading position')
    console.log('prepend', width)
    const anchor = await history.evaluate((node) => {
      const top = node.getBoundingClientRect().top
      const row = [...node.querySelectorAll('[data-message-id]')].find((entry) => entry.getBoundingClientRect().bottom > top)
      return { id: row.dataset.messageId, top: row.getBoundingClientRect().top }
    })
    await page.evaluate(() => window.__virtualFixture.prepend())
    await settle(page)
    const anchorTop = await page.locator(`[data-message-id="${anchor.id}"]`).evaluate((node) => node.getBoundingClientRect().top)
    assert.ok(Math.abs(anchorTop - anchor.top) < 4, `prepend preserves the keyed anchor (${anchorTop - anchor.top}px)`)
    console.log('jump', width)
    await page.evaluate(() => window.__virtualFixture.jump('message-150'))
    await page.locator('[data-message-id="message-150"]').waitFor()
    await settle(page)
    assert.ok(await page.locator('[data-message-id="message-150"]').evaluate((node) => {
      const bounds = node.getBoundingClientRect(); return bounds.bottom > 0 && bounds.top < innerHeight
    }))
    console.log('focus', width)
    const focus = page.locator('[data-message-id="message-150"] input')
    await focus.focus()
    await history.evaluate((node) => { node.scrollTop = node.scrollHeight / 2 })
    await settle(page)
    assert.equal(await focus.evaluate((node) => document.activeElement === node), true, 'focused controls survive unmount pressure')
    console.log('keyboard', width)
    await page.keyboard.press('Tab')
    await page.waitForFunction(() => document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id') === 'message-151')
    console.log('stream', width)
    await page.evaluate(() => window.__virtualFixture.end())
    await settle(page)
    await page.evaluate(() => window.__virtualFixture.stream())
    await settle(page)
    assert.ok(await distance(page) <= 2, 'stream growth stays pinned')
    await page.screenshot({ path: resolve(directory, `${width}-streaming.png`) })
    await page.setViewportSize({ width, height: 600 })
    await settle(page)
    assert.ok(await distance(page) <= 2, 'viewport resize keeps latest visible')
    console.log('reset', width)
    await page.evaluate(() => window.__virtualFixture.reset())
    await settle(page)
    assert.ok(await distance(page) <= 2, 'conversation reset starts at latest')
    assert.deepEqual(errors, [])
    measurements.push({ width, appendMs, mounted: await page.locator('[data-message-id]').count() })
    await page.close()
    const mail = await open(width, '?mail')
    assert.equal(await mail.page.getByTestId('history').evaluate((node) => node.scrollTop), 0, 'mail preserves first-message arrival')
    await mail.page.screenshot({ path: resolve(directory, `${width}-mail.png`) })
    assert.deepEqual(mail.errors, [])
    await mail.page.close()
  }
  measurements.push(...await runBenchmarks(browser))
  await writeFile(resolve(directory, 'measurements.json'), `${JSON.stringify(measurements, null, 2)}\n`)
  await runThresholds(browser)
  await runAdapters(browser, directory)
  await runMedia(browser)
  await runMailScopes(browser, directory)
  await writeFile(resolve(directory, 'measurements.json'), `${JSON.stringify(measurements, null, 2)}\n`)
  console.log(JSON.stringify(measurements))
  console.log('chat virtualization: all checks passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
