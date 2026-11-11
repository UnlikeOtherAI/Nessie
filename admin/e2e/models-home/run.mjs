import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Admin › AI models, Super users › Models and levels and Model
 * profiles over mock data, in every state a person can be in, at 1280 and
 * 390 px. A design-approval suite: it asserts only that each screen rendered
 * without a page error and that its headline is on screen, plus the one thing
 * a picture cannot show — the help rail's button appears exactly when the
 * rail is closed, and the rail comes back from it.
 */
const output = resolve(REPO_ROOT, 'e2e/screenshots/models-home')
const SCREENS = [
  // Admin › AI models: where the organisation's models run.
  { headline: 'Where models run', name: 'home-org-first', query: '' },
  { headline: 'Runs on Ministral 3 8B', name: 'home-org-eu', query: 'org=eu' },
  { headline: 'Where models run', name: 'home-org-eu-us-locked', query: 'org=eu_us&orglock=1' },
  { headline: 'Where models run', name: 'home-org-help-closed', query: 'org=eu_us&help=0' },
  // The drawer is fixed to the viewport, so a full-page capture would tear it; this one is the viewport alone.
  { headline: 'Where models run', name: 'home-org-help-open', query: 'org=eu_us&help=1', viewport: true },
  { headline: 'No model is set up for this on this Nessie', name: 'home-org-unavailable', query: 'without=eu' },
  { headline: 'Only an organisation administrator', name: 'home-org-policy-forbidden', query: 'standing=forbidden' },
  { headline: 'could not be loaded', name: 'home-org-failed', query: 'residency=failed' },
  { headline: 'Same as the organisation', name: 'home-team-first', query: 'scope=team' },
  { headline: 'Same as the organisation', name: 'home-team-own', query: 'scope=team&org=eu_us&own=eu' },
  { headline: 'for every team', name: 'home-team-locked', query: 'scope=team&org=eu_us&orglock=1' },
  { headline: 'already the narrowest choice', name: 'home-team-narrowest', query: 'scope=team&org=eu' },
  // Super users › Models and levels: the installation's plan.
  { headline: 'Models hosted in the European Union.', name: 'plan-eu', query: 'page=plan&tab=eu' },
  { headline: 'or the United States', name: 'plan-eu-us', query: 'page=plan&tab=eu_us' },
  { headline: 'Not offered', name: 'plan-anywhere', query: 'page=plan&tab=global' },
  { headline: 'Nessie’s starting models', name: 'plan-builtin-eu', query: 'page=plan&tab=eu&state=builtin' },
  { headline: 'default model', name: 'plan-builtin-anywhere', query: 'page=plan&tab=global&state=builtin' },
  { headline: 'did not answer', name: 'plan-no-catalogue', query: 'page=plan&tab=eu&state=nocatalogue' },
  { headline: 'no longer in the model list', name: 'plan-withdrawn', query: 'page=plan&tab=eu_us&state=withdrawn' },
  { headline: 'Models hosted in the European Union.', name: 'plan-help-closed', query: 'page=plan&tab=eu&help=0' },
  { headline: 'Every model this Nessie can run', name: 'plan-models', query: 'page=plan&tab=models' },
  { headline: 'works. It replied', name: 'plan-models-test-ok', query: 'page=plan&tab=models&test=ok' },
  { headline: 'didn’t reply', name: 'plan-models-test-failed', query: 'page=plan&tab=models&test=failed' },
  { headline: 'Quick discovery', name: 'profiles-some', query: 'page=profiles&state=some' },
  { headline: 'Start from an example', name: 'profiles-first', query: 'page=profiles&state=first' },
  { headline: 'New profile', name: 'profiles-new', query: 'page=profiles&state=first&editor=new', dialog: true },
  { headline: 'Edit profile', name: 'profiles-edit', query: 'page=profiles&state=some&editor=p4', dialog: true },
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
      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?${screen.query}`, { timeout: 120_000 })
      const surface = screen.dialog ? page.getByRole('dialog') : page.locator('main')
      await surface.getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(250)
      if (width === 1280 && !screen.dialog && !screen.query.includes('help=0')) {
        const [heading, rail] = await Promise.all([
          page.locator('main h1').first().boundingBox(), page.getByTestId('help-rail').boundingBox(),
        ])
        assert.ok(heading && rail && rail.y <= heading.y + heading.height + 20,
          `${screen.name}: Help starts beside the page header`)
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        `${screen.name}/${width}: the page must not overflow horizontally`)
      await page.screenshot({ animations: 'disabled', fullPage: !screen.dialog && !screen.viewport, path: resolve(output, `${screen.name}-${width}.png`) })
    }

    // The rail's button is drawn exactly while the rail is closed, and brings it back.
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?org=eu_us&help=0`, { timeout: 120_000 })
    await page.locator('main').getByText('Where models run', { exact: false }).first().waitFor({ timeout: 60_000 })
    const showHelp = page.getByRole('button', { name: 'Show help' })
    // The rail stays mounted while it slides out, so "shown" means not under an aria-hidden parent.
    const railsShown = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="help-rail"]'))
        .filter((rail) => rail.closest('[aria-hidden="true"]') === null).length)
    assert.equal(await showHelp.count(), 1, 'the title row owns one Help action')
    assert.equal(await railsShown(), 0, 'a closed rail is hidden from assistive tech')
    await showHelp.click()
    await page.waitForTimeout(400)
    assert.equal(await railsShown(), 1, 'the button opens the rail')
    assert.equal(await showHelp.count(), 1, 'the header action stays available while help is open')
    await page.getByRole('button', { name: 'Hide help' }).click()
    await page.waitForTimeout(400)
    assert.equal(await railsShown(), 0, 'Hide help closes the rail')
    assert.equal(await showHelp.count(), 1, 'closing the rail brings the button back')

    assert.deepEqual(errors, [])
    await context.close()
  }

  // Provider and Used by fold under the model's name by the table's own width, not the
  // window's: 900 px with the help rail open is wider than a phone yet leaves the table narrow.
  const tableLayout = (page) => page.evaluate(() => {
    const table = document.querySelector('main table')
    const shown = (element) => element.checkVisibility()
    const headers = [...table.querySelectorAll('thead th')].filter(shown).map((th) => th.textContent.trim())
    return { headers, tableWidth: table.closest('.admin-table-frame').getBoundingClientRect().width }
  })
  for (const { help, name, width } of [
    { help: '0', name: 'plan-models-table-wide', width: 1280 },
    { help: '1', name: 'plan-models-table-narrow', width: 900 },
    { help: '0', name: 'plan-models-table-phone', width: 390 },
  ]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=plan&tab=models&help=${help}`, { timeout: 120_000 })
    await page.locator('main').getByText('Every model this Nessie can run', { exact: false }).first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(400)
    await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${name}-${width}.png`) })
    const layout = await tableLayout(page)
    const narrow = layout.tableWidth < 768
    console.log(`${name}: table ${Math.round(layout.tableWidth)} px, ${narrow ? 'folded' : 'columns'}`)
    assert.equal(layout.headers.includes('Provider'), !narrow, `${name}: Provider is a column exactly when the table is wide`)
    assert.equal(layout.headers.includes('Used by'), !narrow, `${name}: Used by is a column exactly when the table is wide`)
    await context.close()
  }
  console.log(`AI models pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
