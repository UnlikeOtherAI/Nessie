import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.NESSIE_MEMORY_EVIDENCE ?? 'e2e/screenshots/local-memory')
await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const settled = () => page.waitForFunction(() =>
      document.getAnimations().every(animation => animation.playState !== 'running'))
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto(`${ADMIN_URL}/e2e/local-memory/index.html`)
    await page.getByRole('heading', { name: 'Saved memories' }).waitFor().catch(async error => {
      await page.screenshot({ fullPage: true, path: resolve(evidence, `failed-${width}.png`) })
      console.log(JSON.stringify({ errors, body: await page.locator('body').innerText() }))
      throw error
    })
    await page.getByRole('button', { name: /At most three decisions/ }).click()
    await page.getByTestId('memory-detail').waitFor()
    await settled()
    await page.screenshot({ fullPage: true, path: resolve(evidence, `saved-${width}.png`) })
    await page.getByRole('button', { name: 'Correct', exact: true }).click()
    await page.getByRole('textbox', { name: 'Memory text' }).fill('At most two decisions.')
    await settled()
    await page.screenshot({ fullPage: true, path: resolve(evidence, `correction-${width}.png`) })
    await page.getByRole('button', { name: 'Update memory', exact: true }).click()
    await page.getByText('Your saved memory was updated.').waitFor()
    await page.getByRole('button', { name: 'Forget', exact: true }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Forget', exact: true }).click()
    await page.waitForFunction(() => window.__localMemoryFixture.forgotten())
    await page.getByTestId('memory-detail').waitFor({ state: 'detached' })
    await settled()
    await page.screenshot({ fullPage: true, path: resolve(evidence, `forgotten-${width}.png`) })
    const calls = await page.evaluate(() => window.__localMemoryFixture.calls)
    assert.ok(calls.some(call => call.endsWith('/revisions')))
    assert.ok(calls.some(call => call.endsWith('/forget')))
    assert.ok(calls.every(call => !call.includes('/memories?') || call.includes('store=local') || call.includes('store=learned')))
    assert.deepEqual(errors, [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await context.close()
  }
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/local-memory/index.html?variant=procedure`)
    await page.getByRole('heading', { name: 'Learned procedures', exact: true }).waitFor()
    await page.getByRole('button', { name: /Prepare a checked report/ }).click()
    const detail = page.getByTestId('memory-detail')
    await detail.getByRole('link', { name: 'Last successful run' }).waitFor()
    await detail.getByText('Candidate', { exact: true }).waitFor()
    assert.doesNotMatch(await detail.innerText(), /<a id=/)
    const shot = async name => {
      await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
      await page.screenshot({ fullPage: true, path: resolve(evidence, `${name}-${width}.png`) })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    await shot('procedure-candidate')
    await detail.getByRole('switch', { name: 'Reliable', exact: true }).click()
    await detail.getByText('Marked reliable by a person', { exact: true }).waitFor()
    await shot('procedure-active')
    await detail.getByRole('switch', { name: 'Reliable', exact: true }).click()
    await detail.getByText('Marked unreliable by a person', { exact: true }).waitFor()
    await shot('procedure-suspended')
    await detail.getByRole('button', { name: 'Correct', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Memory text' })
    const original = await editor.inputValue()
    assert.match(original, /<a id="preconditions"><\/a>/)
    await editor.fill(original.replace('Check the totals in the returned content.',
      'Check the current totals twice in the returned content.'))
    await shot('procedure-correction')
    await page.getByRole('button', { name: 'Propose correction', exact: true }).click()
    await detail.getByText('Check the current totals twice in the returned content.', { exact: true }).waitFor()
    await detail.getByRole('button', { name: 'Forget', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Forget', exact: true }).click()
    await page.waitForFunction(() => window.__localMemoryFixture.forgotten())
    await detail.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    const calls = await page.evaluate(() => window.__localMemoryFixture.calls)
    assert.equal(calls.filter(call => call.startsWith('PUT ')).length, 2)
    await context.close()
  }
  for (const width of [1280, 390]) for (const [reason, message] of [
    ['write_denied', 'You need permission to change this agent.'],
    ['requires_trials', 'This procedure needs independent verification before it can be marked reliable.'],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/local-memory/index.html?variant=procedure&blocked=${reason}`)
    await page.getByRole('button', { name: /Prepare a checked report/ }).click()
    const detail = page.getByTestId('memory-detail')
    await detail.getByText(message, { exact: true }).waitFor()
    assert.equal(await detail.getByRole('switch', { name: 'Reliable', exact: true }).isDisabled(), true)
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
    await page.screenshot({ fullPage: true, path: resolve(evidence, `procedure-${reason}-${width}.png`) })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await context.close()
  }
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/local-memory/index.html?variant=timing`)
    await page.getByTestId('run-timing-memory').waitFor()
    await page.getByText('Memory: about 245 of 480 budgeted tokens', { exact: true }).waitFor()
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('main')?.scrollIntoView({ block: 'start' }) })
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
    await page.screenshot({ fullPage: true, path: resolve(evidence, `timing-${width}.png`) })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await context.close()
  }
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    const labels = JSON.parse(await readFile(new URL(`../../src/i18n/locales/${locale}/agents.json`, import.meta.url), 'utf8')).memories
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    await page.goto(`${ADMIN_URL}/e2e/local-memory/index.html?locale=${locale}`)
    await page.getByRole('heading', { name: labels.savedPreferences, exact: true }).waitFor()
    await page.getByText(labels.localAvailable, { exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), locale)
    await context.close()
  }
  console.log(`Saved memories disconnected/correct/forget desktop+phone proof passed: ${evidence}`)
} finally {
  try { await browser?.close() } finally { await stopProcess(admin) }
}
