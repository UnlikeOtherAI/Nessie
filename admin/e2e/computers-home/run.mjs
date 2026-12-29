import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkPendingSetup } from './pending-setup.mjs'
import { checkListRecovery } from './list-recovery.mjs'
import { checkSessionFilter } from './session-filter.mjs'
import { checkSessionOverview } from './session-overview.mjs'

/**
 * Pictures of the Computers home and the Add-a-computer flow over mock data,
 * in both states a person can be in (nothing of their own yet; some set up),
 * at 1280 and 390 px. Exercise the setup actions at each width too.
 */
// `COMPUTERS_HOME_SCREENSHOTS` keeps a before/after pair apart, for example under the ignored `.artifacts/`.
const output = resolve(REPO_ROOT, process.env.COMPUTERS_HOME_SCREENSHOTS ?? 'e2e/screenshots/computers-home')
const STUDIO = '11111111-0000-4000-8000-000000000001'
const SCREENS = [
  { headline: 'An agent in Nessie has no computer', name: 'home-install-first', query: 'state=first&os=mac' },
  // What the app itself offers today, and the way to the Linux packages on the download page.
  { headline: 'Linux and all other downloads', name: 'home-install-live',
    query: 'state=first&os=windows&downloads=live' },
  { headline: 'Other people set these up', name: 'home-computers-first', query: 'state=first&tab=computers' },
  { headline: 'Studio Mac', name: 'home-computers-some', query: 'state=some&drafts=2' },
  { headline: 'Studio Mac', name: 'home-computers-help-closed', query: 'state=some&help=0' },
  { headline: 'Studio Mac', name: 'home-computers-help-open', query: 'state=some&help=1' },
  { headline: 'Connect this computer', name: 'home-install-desktop', query: 'state=first&desktop=1' },
  { headline: 'Have you installed', name: 'add-1-installed', query: 'state=first&add=1&step=installed' },
  { headline: 'Download for Mac', name: 'add-1-how', query: 'state=first&add=1&step=installed&how=1' },
  { headline: 'Get a code from', name: 'add-2-get-code', query: 'state=first&add=1&step=code' },
  { headline: 'Enter the code here', name: 'add-3-enter-code', query: 'state=first&add=1&step=enter' },
  { headline: 'did not work', name: 'add-3-code-failed', query: 'state=first&add=1&step=enter&code=bad' },
  { headline: 'Is this your computer', name: 'add-3-confirm', query: 'state=first&add=1&step=enter&found=1' },
  // Nessie Computer's "Open Nessie to finish": the code arrives, is looked up, and waits for Connect.
  { headline: 'Is this your computer', name: 'add-3-linked', query: 'state=first&add=1&link=1' },
  { headline: 'Testing the connection', name: 'add-4-testing', query: 'state=first&add=1&step=testing' },
  { headline: 'has not answered yet', name: 'add-4-slow', query: 'state=first&add=1&step=testing&connect=slow' },
  { headline: 'stopped the connection', name: 'add-4-cancelled',
    query: 'state=first&add=1&step=testing&connect=cancelled' },
  { headline: 'Computer connected', name: 'add-5-connected', query: 'state=first&add=1&step=connected&connect=online' },
  { headline: 'Share Studio Mac', name: 'add-6-share', query: 'state=first&add=1&step=share&connect=online' },
  { headline: 'Set on Studio Mac', name: 'computer-overview', query: 'screen=computer&tab=overview' },
  { headline: 'Agents that may use it', name: 'computer-agents', query: 'screen=computer&tab=agents' },
  { headline: 'Who can use it', name: 'computer-people', query: 'screen=computer&tab=people' },
  { headline: 'Fix the checkout form validation', name: 'computer-sessions', query: 'screen=computer&tab=sessions' },
  { headline: 'Waiting for your approval', name: 'computer-activity', query: 'screen=computer&tab=activity' },
  // A computer paired before owner proofs were captured, read by its owner.
  { headline: 'Confirm it’s mine', name: 'computer-owner-confirmation',
    query: 'screen=computer&tab=overview&owner=unconfirmed' },
  // A reader who may use a colleague's computer but not administer it.
  { headline: 'Only its administrators can see', name: 'computer-overview-user',
    query: 'screen=computer&tab=overview&access=team' },
  { headline: 'Only its administrators can see', name: 'computer-people-user',
    query: 'screen=computer&tab=people&access=team' },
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
    // The owner's single read says the computer needs confirming until the confirmation is posted.
    let confirmed = false
    await context.route(`**/api/v1/executors/${STUDIO}/owner-confirmation`, async (route) => {
      confirmed = true
      await route.fulfill({ json: { data: { confirmed: true } } })
    })
    await context.route(`**/api/v1/executors/${STUDIO}`, (route) => route.fulfill({ json: { data: {
      id: STUDIO, label: 'Studio Mac', pairedByViewer: true, profiles: [],
      scope: { kind: 'private', organizationId: '22222222-0000-4000-8000-000000000001' }, status: 'online',
      authorizationRevision: 1, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
      ...(confirmed ? {} : { ownerConfirmationNeeded: true }),
    } } }))
    await checkPendingSetup(page, ADMIN_URL)
    await checkListRecovery(page, ADMIN_URL)
    await checkSessionOverview(page, ADMIN_URL)
    for (const screen of SCREENS) {
      // Only the owner=unconfirmed screen reads a computer that needs confirming.
      confirmed = !screen.query.includes('owner=unconfirmed')
      await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?${screen.query}`, { timeout: 90_000 })
      // The sidebar's Personal group also says "Your computers", folded, so look in the page or the dialog.
      const surface = screen.query.includes('add=1') ? page.getByRole('dialog') : page.locator('main')
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      if (screen.name === 'computer-sessions') {
        const sessions = surface.locator(`[data-session-catalog="${STUDIO}"]`)
        await sessions.getByRole('button', { name: 'Close Fix the checkout form validation' }).waitFor()
        const ticket = sessions.getByRole('link', { name: 'Checkout form validation', exact: true })
        assert.equal(await ticket.getAttribute('href'), '/projects/website/board?task=t1')
      }
      await page.waitForTimeout(250)
      if (width === 1280 && !screen.query.includes('add=1') && !screen.query.includes('screen=computer')
        && !screen.query.includes('help=0')) {
        const [heading, rail] = await Promise.all([
          page.locator('main h1').first().boundingBox(), page.getByTestId('help-rail').boundingBox(),
        ])
        assert.ok(heading && rail && rail.y <= heading.y + heading.height + 20,
          `${screen.name}: Help starts beside the page header`)
        assert.equal(await page.getByTestId('help-rail').count(), 1, 'one shared help rail is rendered')
        assert.doesNotMatch(await page.getByTestId('help-rail').locator('dl').innerText(), /—\s*—/,
          'the shared terms render one separator')
      }
      if (screen.query.includes('add=1')) {
        // Every step fits the screen it is read on: three buttons once pushed a phone's first step off its right edge.
        const fit = await surface.evaluate((dialog) => {
          const frame = dialog.getBoundingClientRect()
          const clipped = [...dialog.querySelectorAll('button, a, h3, p, li, ol')].filter((node) => {
            const box = node.getBoundingClientRect()
            return box.width > 0 && (box.right > frame.right + 1 || box.left < frame.left - 1)
          }).map((node) => node.textContent?.trim().slice(0, 40))
          return { clipped, left: frame.left, right: frame.right, viewport: window.innerWidth }
        })
        assert.ok(fit.left >= 0 && fit.right <= fit.viewport, `${screen.name}-${width}: the dialog fits the screen`)
        assert.deepEqual(fit.clipped, [], `${screen.name}-${width}: nothing in the dialog is cut off`)
      }
      await page.screenshot({ animations: 'disabled', fullPage: !screen.query.includes('add=1'),
        path: resolve(output, `${screen.name}-${width}.png`) })
      if (screen.name === 'computer-sessions') await checkSessionFilter(page, STUDIO)
    }
    // Confirming posts once and the notice leaves with the answer.
    confirmed = false
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?screen=computer&tab=overview&owner=unconfirmed`,
      { timeout: 90_000 })
    const notice = page.getByTestId('computer-owner-confirmation')
    await notice.getByRole('button', { name: 'Confirm it’s mine' }).click()
    await notice.waitFor({ state: 'detached', timeout: 30_000 })
    assert.equal(confirmed, true, 'the confirmation reached the server')
    // A row opens its computer from the keyboard, and the flow moves itself on.
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?state=some&help=0`, { timeout: 90_000 })
    const showHelp = page.getByRole('button', { name: 'Show help' })
    // Counted once the page has drawn, not the moment navigation returns.
    await showHelp.first().waitFor({ timeout: 60_000 })
    assert.equal(await showHelp.count(), 1, 'closed help has one reopening button')
    await showHelp.click()
    const hideHelp = page.getByTestId('help-rail').getByRole('button', { name: 'Hide help' })
    await hideHelp.waitFor()
    assert.equal(await hideHelp.count(), 1, 'the shared rail opens')
    await hideHelp.click()
    assert.equal(await showHelp.count(), 1, 'closing help restores the reopening button')
    await page.getByRole('button', { name: 'Open Studio Mac', exact: true }).focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.openedComputer), STUDIO)
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?state=first&add=1&connect=online`, { timeout: 90_000 })
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Yes, it is installed', exact: true }).click()
    await dialog.getByRole('button', { name: 'I have the code', exact: true }).click()
    await dialog.getByRole('textbox').first().click()
    await page.keyboard.type('87654321')
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
    await dialog.getByText('did not work', { exact: false }).waitFor()
    // A clicked box keeps its character, so the second code goes in after Backspace clears the boxes.
    await dialog.getByRole('textbox').last().click()
    for (let index = 0; index < 9; index += 1) await page.keyboard.press('Backspace')
    await page.keyboard.type('01234567')
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
    // The code names a computer; nothing is claimed until the person presses Connect.
    await dialog.getByText('Studio Mac', { exact: true }).waitFor()
    assert.equal(await dialog.getByText(/sha256|fingerprint/i).count(), 0, 'no fingerprint is shown')
    await dialog.getByRole('button', { name: 'Connect', exact: true }).click()
    await dialog.getByText('Computer connected', { exact: true }).waitFor().catch(async (error) => {
      await page.screenshot({ path: resolve(output, `flow-failure-${width}.png`) })
      throw error
    })
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Computers home pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
