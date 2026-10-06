import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of the Computers home and the Add-a-computer flow over mock data,
 * in both states a person can be in (nothing of their own yet; some set up),
 * at 1280 and 390 px. A design-approval suite: it asserts only that each
 * screen rendered without a page error and that its headline is on screen.
 */
const output = resolve(REPO_ROOT, 'e2e/screenshots/computers-home')
const SCREENS = [
  { headline: 'Install Nessie Computer', name: 'home-first', query: 'state=first&os=mac' },
  { headline: 'Your computers', name: 'home-some', query: 'state=some&os=mac&drafts=2' },
  { headline: 'Connect this computer', name: 'home-first-desktop', query: 'state=first&desktop=1' },
  { headline: 'Install Nessie Computer on the computer', name: 'add-1-install', query: 'state=first&add=1&step=1' },
  { headline: 'choose Add team', name: 'add-2-code-screen', query: 'state=first&add=1&step=2' },
  { headline: 'Type the code', name: 'add-3-enter-code', query: 'state=first&add=1&step=3' },
  { headline: 'wants to join', name: 'add-4-check', query: 'state=first&add=1&step=4&confirm=form' },
  { headline: 'Now confirm on', name: 'add-4-waiting', query: 'state=first&add=1&step=4&confirm=waiting' },
  { headline: 'declined', name: 'add-4-declined', query: 'state=first&add=1&step=4&confirm=declined' },
  { headline: 'is connected', name: 'add-5-done', query: 'state=first&add=1&step=5' },
]
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?${screen.query}`, { timeout: 90_000 })
      // The sidebar's Personal group also says "Your computers", folded, so look in the page or the dialog.
      const surface = screen.query.includes('add=1') ? page.getByRole('dialog') : page.locator('main')
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: !screen.query.includes('add=1'),
        path: resolve(output, `${screen.name}-${width}.png`) })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Computers home pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
