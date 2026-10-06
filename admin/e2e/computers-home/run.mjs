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
  { headline: 'An agent in Nessie has no computer', name: 'home-install-first', query: 'state=first&os=mac' },
  { headline: 'from a terminal', name: 'home-cli', query: 'state=first&tab=cli' },
  { headline: 'other people set them up', name: 'home-computers-first', query: 'state=first&tab=computers' },
  { headline: 'Studio Mac', name: 'home-computers-some', query: 'state=some&drafts=2' },
  { headline: 'Studio Mac', name: 'home-computers-help-closed', query: 'state=some&help=0' },
  { headline: 'Studio Mac', name: 'home-computers-help-open', query: 'state=some&help=1' },
  { headline: 'Connect this computer', name: 'home-install-desktop', query: 'state=first&desktop=1' },
  { headline: 'Have you installed', name: 'add-1-installed', query: 'state=first&add=1&step=1' },
  { headline: 'Download for Mac', name: 'add-1-how', query: 'state=first&add=1&step=1&how=1' },
  { headline: 'Get a code', name: 'add-2-get-code', query: 'state=first&add=1&step=2' },
  { headline: 'Paste the code', name: 'add-3-paste-code', query: 'state=first&add=1&step=3' },
  { headline: 'did not work', name: 'add-3-code-failed', query: 'state=first&add=1&step=3&code=bad' },
  { headline: 'Connecting to', name: 'add-4-connecting', query: 'state=first&add=1&step=4&connect=checking' },
  { headline: 'is connected', name: 'add-4-connected', query: 'state=first&add=1&step=4&connect=connected' },
  { headline: 'Share Studio Mac', name: 'add-5-share', query: 'state=first&add=1&step=5' },
  { headline: 'Set on Studio Mac', name: 'computer-overview', query: 'page=computer&tab=overview' },
  { headline: 'Agents that may use it', name: 'computer-agents', query: 'page=computer&tab=agents' },
  { headline: 'Who can use it', name: 'computer-people', query: 'page=computer&tab=people' },
  { headline: 'Running now', name: 'computer-sessions', query: 'page=computer&tab=sessions' },
  { headline: 'Waiting for your approval', name: 'computer-activity', query: 'page=computer&tab=activity' },
  // A reader who may use a colleague's computer but not administer it.
  { headline: 'Only its administrators can see', name: 'computer-overview-user',
    query: 'page=computer&tab=overview&access=team' },
  { headline: 'Only its administrators can see', name: 'computer-people-user',
    query: 'page=computer&tab=people&access=team' },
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
