import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Admin › AI models, Simple choices and Model profiles over mock
 * data, in both states a person can be in (nothing decided yet; some
 * decisions made), at the organisation and at the team they work in, at 1280
 * and 390 px. A design-approval suite: it asserts only that each screen
 * rendered without a page error and that its headline is on screen, plus the
 * one thing a picture cannot show — the help rail's button appears exactly
 * when the rail is closed, and the rail comes back from it.
 */
const output = resolve(REPO_ROOT, 'e2e/screenshots/models-home')
const SCREENS = [
  { headline: 'Nessie’s defaults', name: 'home-org-first', query: 'state=first' },
  { headline: 'Deep work', name: 'home-org-some', query: 'state=some' },
  { headline: 'Deep work', name: 'home-org-help-closed', query: 'state=some&help=0' },
  // The drawer is fixed to the viewport, so a full-page capture would tear it; this one is the viewport alone.
  { headline: 'Deep work', name: 'home-org-help-open', query: 'state=some&help=1', viewport: true },
  { headline: 'works. It replied', name: 'home-org-test-ok', query: 'state=some&test=ok' },
  { headline: 'didn’t reply', name: 'home-org-test-failed', query: 'state=some&test=failed' },
  { headline: 'Only an organisation administrator', name: 'home-org-policy-forbidden', query: 'state=some&standing=forbidden' },
  // "Not allowed here" is written twice per row (one copy for each width), so the strip's own label is waited for.
  { headline: 'Hosted in', name: 'home-org-regions', query: 'state=some&regions=eu,us' },
  { headline: 'the organisation allows', name: 'home-team-some', query: 'scope=team&state=some' },
  { headline: 'the organisation allows', name: 'home-team-first', query: 'scope=team&state=first' },
  { headline: 'Show only these choices', name: 'choices-org-own', query: 'page=choices&state=some' },
  { headline: 'Nessie’s', name: 'choices-org-inherit', query: 'page=choices&state=some&source=inherit' },
  { headline: 'Nessie’s', name: 'choices-org-first', query: 'page=choices&state=first' },
  { headline: 'has locked these choices', name: 'choices-org-locked', query: 'page=choices&state=some&source=locked' },
  { headline: 'uses the organisation’s', name: 'choices-team-inherit', query: 'page=choices&scope=team&state=some' },
  { headline: 'Show only these choices', name: 'choices-team-own', query: 'page=choices&scope=team&state=some&source=own' },
  { headline: 'has locked these choices', name: 'choices-team-locked', query: 'page=choices&scope=team&state=some&source=locked' },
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
      await page.screenshot({ animations: 'disabled', fullPage: !screen.dialog && !screen.viewport, path: resolve(output, `${screen.name}-${width}.png`) })
    }

    // The rail's button is drawn exactly while the rail is closed, and brings it back.
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?state=some&help=0`, { timeout: 120_000 })
    await page.locator('main').getByText('Deep work', { exact: false }).first().waitFor({ timeout: 60_000 })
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

  // Provider and In use fold under the model's name by the table's own width, not the
  // window's: 900 px with the help rail open is wider than a phone yet leaves the table
  // narrow — the case that wrapped "Deepseek" a syllable a line beside the admin sidebar.
  const tableLayout = (page) => page.evaluate(() => {
    const table = document.querySelector('main table')
    const shown = (element) => element.checkVisibility()
    const headers = [...table.querySelectorAll('thead th')].filter(shown).map((th) => th.textContent.trim())
    const row = [...table.querySelectorAll('tbody tr')].find((tr) => tr.querySelector('td:first-child button'))
    const [nameCell, providerCell] = row.querySelectorAll('td')
    const provider = providerCell.querySelector('span').textContent.trim()
    const providerLine = [...nameCell.querySelectorAll('span')].find((span) => span.textContent.startsWith(provider))
    const inUse = nameCell.querySelector('button')
    const below = (lower, upper) => lower.getBoundingClientRect().top >= upper.getBoundingClientRect().bottom - 1
    return {
      folded: shown(inUse) && providerLine !== undefined && nameCell.innerText.includes(provider),
      headers,
      linesApart: providerLine ? below(inUse, providerLine) : false,
      tableWidth: table.closest('.admin-table-frame').getBoundingClientRect().width,
    }
  })
  for (const { help, name, width } of [
    { help: '0', name: 'home-org-table-wide', width: 1280 },
    { help: '1', name: 'home-org-table-narrow', width: 900 },
    { help: '0', name: 'home-org-table-phone', width: 390 },
  ]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?state=some&help=${help}`, { timeout: 120_000 })
    await page.locator('main').getByText('Deep work', { exact: false }).first().waitFor({ timeout: 60_000 })
    await page.waitForTimeout(400)
    await page.screenshot({ animations: 'disabled', fullPage: true, path: resolve(output, `${name}-${width}.png`) })
    const layout = await tableLayout(page)
    const narrow = layout.tableWidth < 768
    console.log(`${name}: table ${Math.round(layout.tableWidth)} px, ${narrow ? 'folded' : 'columns'}`)
    assert.equal(layout.headers.includes('Provider'), !narrow, `${name}: Provider is a column exactly when the table is wide`)
    assert.equal(layout.headers.includes('In use'), !narrow, `${name}: In use is a column exactly when the table is wide`)
    assert.equal(layout.folded, narrow, `${name}: provider and in use read under the name exactly when the table is narrow`)
    if (narrow) assert.ok(layout.linesApart, `${name}: the folded provider and in use sit on separate lines`)
    await context.close()
  }
  console.log(`AI models pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
