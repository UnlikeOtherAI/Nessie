import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const custom = 'https://nessie.engineering.example.com'
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_SETUP_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      permissions: ['clipboard-read', 'clipboard-write'] })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    for (const [name, server] of [['hosted', 'https://api.nessie.works'], ['custom', custom]]) {
      const query = new URLSearchParams({ state: 'first', help: '0', os: 'mac', server })
      await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?${query}`, { timeout: 90_000 })
      const step = page.getByTestId('computer-setup-step-2')
      await step.getByRole('button', { name: 'Add a computer', exact: true }).waitFor()
      assert.equal(await step.getByRole('button', { name: /Copy/ }).count(), name === 'custom' ? 1 : 0)
      await step.getByRole('button', { name: 'Add a computer', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Yes, it is installed', exact: true }).click()
      await dialog.getByText('Get a code from', { exact: false }).waitFor()
      const copy = dialog.getByRole('button', { name: /Copy.*https:/ })
      assert.equal(await copy.count(), name === 'custom' ? 1 : 0)
      if (name === 'custom') {
        await copy.click()
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), server)
        {
          const box = await copy.locator('..').boundingBox()
          assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'address stays inside the viewport')
          if (width === 1280) assert.ok(box.width > 400, 'custom address uses the wider field')
        }
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Computer server address checks passed`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
