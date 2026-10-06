import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of the Automations screens over mock data, in both states a person
 * can be in (nothing of their own yet; some set up), at 1280 and 390 px. A
 * design-approval suite: it asserts that each screen rendered without a page
 * error with its headline on screen, and that folding the help rail is
 * remembered for that page and only that page.
 */
const output = resolve(REPO_ROOT, 'e2e/screenshots/automations-home')
const SCREENS = [
  { headline: 'Have an agent do something by itself', name: 'home-automations-first', query: 'state=first' },
  { headline: 'Nightly digest needs fixing', name: 'home-automations-some', query: 'state=some' },
  { headline: 'Morning sales summary', name: 'home-automations-help-folded', query: 'state=some&help=0' },
  { headline: 'Have a list worked through', name: 'home-lists-first', query: 'state=first&tab=lists' },
  { headline: 'Company enrichment is waiting for you', name: 'home-lists-some', query: 'state=some&tab=lists' },
  { headline: 'Chain steps into a workflow', name: 'home-workflows-first', query: 'state=first&tab=workflows' },
  { headline: 'Lead qualification', name: 'home-workflows-some', query: 'state=some&tab=workflows' },
  { headline: 'What should start it?', name: 'new-1-starts', query: 'state=first&new=1&step=1' },
  { headline: 'When should it run?', name: 'new-2-when-schedule', query: 'state=first&new=1&kind=schedule&step=2' },
  { headline: 'Which board', name: 'new-2-when-ticket', query: 'state=first&new=1&kind=ticket&step=2' },
  { headline: 'Which agent should do it', name: 'new-3-who', query: 'state=first&new=1&kind=schedule&step=3&filled=1' },
  { headline: 'What should it do each time?', name: 'new-4-what',
    query: 'state=first&new=1&kind=schedule&step=4&filled=1' },
  { headline: 'Review it, then turn it on', name: 'new-5-check',
    query: 'state=first&new=1&kind=schedule&step=5&filled=1' },
  { headline: 'What it does', name: 'automation-overview', query: 'page=automation&id=morning-summary' },
  { headline: 'What happened', name: 'automation-history', query: 'page=automation&id=morning-summary&tab=history' },
  { headline: 'It needs fixing', name: 'automation-stopped', query: 'page=automation&id=nightly-digest' },
  { headline: 'Review your changes', name: 'automation-edit', query: 'page=automation&id=morning-summary&edit=1' },
  { headline: 'Coding on a computer', name: 'automation-tickets', query: 'page=automation&id=ticket-work' },
  { headline: 'could not be done', name: 'list-job-items', query: 'page=list-job' },
  { headline: 'How it works', name: 'list-job-setup', query: 'page=list-job&tab=setup' },
  { headline: 'What starts it', name: 'workflow-steps', query: 'page=workflow' },
  { headline: 'Failed at step', name: 'workflow-runs', query: 'page=workflow&tab=runs' },
]
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    for (const screen of SCREENS) {
      // Every picture states the fold it wants: storage carries a fold from one picture to the next.
      const query = screen.query.includes('help=') ? screen.query : `${screen.query}&help=1`
      await page.goto(`${ADMIN_URL}/e2e/automations-home/index.html?${query}`, { timeout: 90_000 })
      const dialog = screen.query.includes('new=1') || screen.query.includes('edit=1')
      const surface = dialog ? page.getByRole('dialog') : page.locator('main')
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(250)
      await page.screenshot({ animations: 'disabled', fullPage: !dialog,
        path: resolve(output, `${screen.name}-${width}.png`) })
    }

    // The fold is remembered for the page it was made on, and only there.
    await page.goto(`${ADMIN_URL}/e2e/automations-home/index.html?state=some&help=1`, { timeout: 90_000 })
    await page.getByRole('button', { name: 'Hide help' }).first().click()
    // Without a help switch, so the fixture leaves the stored fold alone.
    await page.goto(`${ADMIN_URL}/e2e/automations-home/index.html?state=some`, { timeout: 90_000 })
    await page.locator('main').getByRole('button', { name: 'Help', exact: true }).waitFor({ timeout: 30_000 })
    await page.goto(`${ADMIN_URL}/e2e/automations-home/index.html?page=list-job`, { timeout: 90_000 })
    await page.getByRole('button', { name: 'Hide help' }).first().waitFor({ timeout: 30_000 })

    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Automations pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
