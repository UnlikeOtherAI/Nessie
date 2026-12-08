import assert from 'node:assert/strict'
import { launchBrowser } from './lib/browser.mjs'
import { ADMIN_URL } from './lib/config.mjs'
import { startAdmin, stopProcess } from './lib/servers.mjs'

const before = process.env.SIDEBAR_SEARCH_BEFORE === '1'
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_SETUP_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 800, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    for (const visible of [false, true]) {
      await page.goto(`${ADMIN_URL}/e2e/support/shell-entry.html?search=${visible ? 'visible' : 'hidden'}`,
        { timeout: 90_000 })
      const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true })
      await nav.waitFor()
      if (width >= 768) {
        assert.equal(await nav.getByRole('link', { name: 'Search', exact: true }).count(),
          visible && !before ? 0 : 1)
        if (visible) {
          const search = page.getByRole('combobox', { name: 'Search', exact: true })
          await search.fill('project')
          assert.equal(await search.inputValue(), 'project')
          await search.press('Escape')
          await search.fill('')
          await search.blur()
        }
      } else {
        // Phones retain their existing navigation; the desktop rail is absent.
        assert.equal(await page.locator('.admin-sidebar-rail').count(), 0)
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Sidebar search checks passed`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
