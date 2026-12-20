import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/t3-local-session')
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(120_000)
    const errors = []
    page.on('response', async response => {
      if (response.status() >= 500) console.error(response.url(), (await response.text()).slice(0, 400))
    })
    page.on('pageerror', (error) => {
      console.error('[pageerror]', error)
      errors.push(String(error))
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[console.error]', msg.text())
    })

    await page.goto(`${ADMIN_URL}/e2e/t3-session-surface/local-session.html`)
    await page.getByText('Plan a Nessie Software Factory').first().waitFor()
    await page.getByText('The local T3 bridge is active on Maxis', { exact: false }).waitFor()
    assert.equal(await page.getByText('Read-only — link Dev environment', { exact: false }).count(), 0)
    await page.screenshot({ path: resolve(output, `initial-${width}.png`), fullPage: true })

    // Cursor pagination ("Load earlier activity")
    await page.getByRole('button', { name: 'Load earlier activity', exact: true }).click()
    await page.getByText('Earlier turn before cursor boundary', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Load earlier activity', exact: true }).count(), 0)

    // Expanding work still works after the conversation cursor is exhausted.
    await page.getByRole('button', { name: 'Load work details' }).click()
    await page.getByText('Build finished', { exact: true }).waitFor()
    // Lazy turn item hydration
    await page.locator('[data-t3-item-type="command_execution"] summary').click()
    await page.getByRole('button', { name: 'Load full item', exact: true }).click()
    await page.getByText('39 passing (3.2s)', { exact: false }).waitFor()

    // Inline approval response
    await page.getByRole('button', { name: 'Approve', exact: true }).click()
    await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'hidden' })
    await page.getByText('Resolved · Maxis', { exact: true }).waitFor()
    assert.equal(await page.getByText('Approval required', { exact: false }).count(), 0)

    // Send / steer message via enabled composer
    const composer = page.locator('textarea').first()
    assert.equal(await composer.getAttribute('placeholder'), 'Steer this run…')
    await composer.fill('Ship the verified local bridge')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('Ship the verified local bridge', { exact: true }).waitFor()

    // Stop active run
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Stop', exact: true }).count(), 0)

    await page.getByRole('button', { name: 'Branches & Pull Requests', exact: true }).click()
    await page.getByRole('button', { name: 'Load diff', exact: true }).click()
    await page.getByText('+bridge ok', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Workspace & Files', exact: true }).click()
    await page.getByRole('button', { name: 'Browse files', exact: true }).click()
    await page.getByRole('listitem').filter({ hasText: 'executor/src/t3-local-bridge.ts' }).waitFor()
    await page.getByRole('button', { name: 'Workspace & Files', exact: true }).click()
    // Verify no horizontal overflow and zero page errors
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.screenshot({ path: resolve(output, `after-${width}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Verified local T3 session surface at ${width}px`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
