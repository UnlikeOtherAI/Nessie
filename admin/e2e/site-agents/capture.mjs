import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.SITE_AGENTS_SCREENSHOTS
const captureBaseline = process.argv.includes('--before')
if (!directory) throw new Error('Set SITE_AGENTS_SCREENSHOTS outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
  throw new Error('Site agent screenshots must live outside this disposable worktree.')
}
await mkdir(directory, { recursive: true })
const admin = captureBaseline ? null : await startAdmin({ reuseExisting: false })
let browser
try {
  const health = await fetch(ADMIN_URL)
  assert.equal(health.status, 200)
  assert.ok((await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const errors = []
    const touchFailures = []
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => {
        window.__siteAgentCopied = text
      } } })
    })
    page.on('pageerror', (error) => errors.push(error.message))
    for (const state of ['empty', 'returning', 'new', 'detail', 'denied', 'no-team']) {
      const response = await page.goto(`${ADMIN_URL}/e2e/site-agents/index.html?state=${state}`)
      try { await page.locator('h1').waitFor({ timeout: 10_000 }) }
      catch (error) {
        const body = (await page.content()).slice(0, 1500)
        const overlay = await page.locator('vite-error-overlay').evaluateAll((nodes) =>
          nodes.map((node) => node.shadowRoot?.textContent).join('; '))
        throw new Error(`${state} did not render (${response?.status()}): ${errors.join('; ')}; ${overlay}; ${body}`, { cause: error })
      }
      if (state === 'detail') {
        const snippet = '<script src="https://api.example.test/api/site-agent/script.js"'
          + ' data-installation="site_test" defer></script>'
        assert.equal(await page.locator('code').innerText(), snippet)
        await page.getByRole('button', { name: 'Copy', exact: true }).click()
        await page.getByRole('button', { name: 'Copied', exact: true }).waitFor()
        assert.equal(await page.evaluate(() => window.__siteAgentCopied), snippet)
        await page.getByText('Add this script to https://orders.example.test.', { exact: false }).waitFor()
      }
      if (state === 'new' || state === 'detail') await page.getByRole('textbox', { name: 'Setup notes' }).waitFor()
      if (state === 'new' || state === 'detail') {
        const editing = state === 'detail'
        if (editing) {
          await page.getByLabel(/product name/i).fill('')
          await page.getByLabel(/site address/i).fill('')
        }
        await page.getByRole('button', { name: editing ? 'Save changes' : 'Save setup', exact: true }).click()
        if (!captureBaseline) {
          await page.getByText('This field is required.', { exact: true }).first().waitFor()
          assert.equal(await page.getByLabel(/product name/i).getAttribute('aria-invalid'), 'true')
          assert.equal(await page.getByLabel(/site address/i).getAttribute('aria-invalid'), 'true')
          assert.deepEqual(await page.evaluate(() => window.__siteAgentsFixture.writes), [])
        }
        await page.screenshot({ path: resolve(directory,
          `${editing ? 'detail' : 'new'}-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`),
        fullPage: true, animations: 'disabled' })
      }
      if (width === 390) {
        assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true)
        const small = await page.locator('button, input, select, textarea, [role="button"]').evaluateAll((nodes) =>
          nodes.flatMap((node) => {
            const bounds = node.getBoundingClientRect()
            if (!bounds.width || !bounds.height || getComputedStyle(node).visibility === 'hidden') return []
            return bounds.width < 44 || bounds.height < 44
              ? [{ name: node.getAttribute('aria-label') || node.id || node.textContent,
                width: bounds.width, height: bounds.height }] : []
          }))
        touchFailures.push(...small.map((control) => ({ state, ...control })))
      }
      await page.screenshot({ path: resolve(directory, `${state}-${width}.png`), fullPage: true, animations: 'disabled' })
      if (width === 390 && (state === 'new' || state === 'detail')) {
        const save = page.getByRole('button', { name: state === 'new' ? 'Save setup' : 'Save changes', exact: true })
        await save.scrollIntoViewIfNeeded()
        await save.click({ trial: true })
        if (state === 'detail') await page.getByRole('button', { name: 'Delete setup', exact: true }).click({ trial: true })
        await page.screenshot({ path: resolve(directory, `${state}-actions-${width}.png`), animations: 'disabled' })
      }
      if (errors.length) throw new Error(errors.join('\n'))
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
      if (overflow) throw new Error(`Horizontal page overflow in ${state} at ${width}`)
    }
    assert.deepEqual(touchFailures, [], 'all installation states must keep 44px touch targets')
    await page.close()
  }
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${ADMIN_URL}/e2e/site-agents/index.html?state=empty`)
  await page.getByRole('button', { name: 'Add site agent' }).first().click()
  await page.getByRole('textbox', { name: /product name/i }).fill('Support')
  await page.getByRole('textbox', { name: /site address/i }).fill('https://support.example.test')
  await page.getByRole('textbox', { name: 'Setup notes' }).fill('Support workspace setup notes.')
  await page.getByRole('button', { name: 'Save setup' }).click()
  await page.getByRole('heading', { name: 'Support' }).waitFor()
  await page.getByRole('textbox', { name: 'Setup notes' }).fill('Support workspace setup notes reviewed.')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByText('Changes saved.').waitFor()
  await page.getByRole('button', { name: 'Delete setup' }).click()
  await page.getByTestId('confirm-dialog-cancel').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'confirm-dialog-cancel')
  assert.equal(await page.getByTestId('confirm-dialog-cancel').evaluate((button) => button === document.activeElement), true)
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press(step < 4 ? 'Tab' : 'Shift+Tab')
    assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), true)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('button', { name: 'Delete setup', exact: true })
    .evaluate((button) => button === document.activeElement), true)
  await page.getByRole('button', { name: 'Delete setup' }).click()
  await page.getByTestId('confirm-dialog-confirm').click()
  await page.getByText('No site setups yet').waitFor()
  const writes = await page.evaluate(() => window.__siteAgentsFixture.writes)
  if (writes.length !== 3 || !writes[0].startsWith('POST')
    || !writes[1].startsWith('PATCH') || !writes[2].startsWith('DELETE')) {
    throw new Error(`Draft lifecycle did not use create, update and delete: ${writes.join(', ')}`)
  }
  if (errors.length) throw new Error(errors.join('\n'))
  await page.close()
  console.log(`Screenshots verified: ${directory}`)
} finally { await browser?.close(); await stopProcess(admin) }
