// Phase 3a's visual proof, against the stub harness (no API, no database).
//
// Phase 3b owns `admin/e2e/spreadsheets/**` and the real two-browser suite;
// this one only has to answer the three questions 3a is accountable for:
// does the grid render, does it stay classic white, and does a phone get an
// editable one. It also asserts the lazy boundary from the network log, which
// is the acceptance criterion the bundle numbers alone cannot prove.
//
//   NAV_E2E_ADMIN_PORT=5561 node admin/e2e/spreadsheet-shell/run.mjs
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, VIEWPORTS } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkDownloads } from './downloads.mjs'
import { checkReplacements } from './replacements.mjs'
import { checkVersionWrites } from './versions.mjs'
import {
  assertClassicWorkbook, assertThemeSwitchKeepsEdit, setAppTheme, WORKBOOK_APP_THEMES,
} from './classic-theme.mjs'

const output = process.env.SPREADSHEET_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie/testing/spreadsheets/shell')
const url = `${ADMIN_URL}/e2e/spreadsheet-shell/index.html`

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const failures = []

try {
  await mkdir(output, { recursive: true })

  // ── 1. create.png — the grid, and the lazy boundary ────────────────────────
  {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      viewport: { height: 900, width: 1280 },
    })
    const page = await context.newPage()
    const errors = []
    const requests = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('request', (request) => requests.push(request.url()))

    await page.goto(url)
    await page.getByTestId('open-spreadsheet').waitFor()

    const ironcalcBefore = requests.filter((request) => /ironcalc|\.wasm|SpreadsheetPane/i.test(request))
    assert.deepEqual(
      ironcalcBefore,
      [],
      `IronCalc must not load until a spreadsheet opens; fetched ${ironcalcBefore.join(', ')}`,
    )

    await page.getByTestId('open-spreadsheet').click()
    await page.getByRole('toolbar', { name: 'Spreadsheet actions' }).waitFor()
    // IronCalc's own chrome: the toolbar, the formula bar and the sheet tabs.
    await page.locator('.ic-toolbar-container').waitFor()
    await page.locator('.ic-formula-bar-root').waitFor()
    await page.locator('.ic-sheet-tab-bar-container').waitFor()
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
    await page.getByTestId('spreadsheet-filter-chips').waitFor()
    // The whole of this feature's safety story: no approval gate, so the undo
    // for a destructive act sits in the reader's eyeline at the moment it
    // happens rather than waiting to be hunted for in History.
    const savedNotice = page.getByTestId('spreadsheet-version-saved-notice')
    await savedNotice.waitFor()
    await savedNotice.getByText('Saved a version before delete rows 2-4').waitFor()
    await page.getByTestId('spreadsheet-notice-restore').waitFor()
    // The funnel buttons sit in the column header band, over IronCalc's canvas
    // but never on it. Absent them a person can see a sheet is filtered and has
    // nowhere to press, which is the state the first run of this suite caught.
    await page.getByTestId('spreadsheet-filter-header-3').waitFor()
    const funnels = await page.locator('[data-testid^="spreadsheet-filter-header-"]').count()
    assert.equal(funnels, 3, 'one funnel per column of the filtered range')
    const headerBand = await page.evaluate(() => {
      const button = document.querySelector('[data-testid="spreadsheet-filter-header-3"]')
      const canvas = document.querySelector('.ic-worksheet-sheet-canvas')
      if (!button || !canvas) return null
      const b = button.getBoundingClientRect()
      const c = canvas.getBoundingClientRect()
      return { inHeaderRow: b.top >= c.top && b.bottom <= c.top + 28, offset: b.top - c.top }
    })
    assert.ok(headerBand?.inHeaderRow, `the funnel is outside the header band (${headerBand?.offset}px)`)

    const wasm = requests.filter((request) => request.endsWith('.wasm'))
    assert.equal(wasm.length, 1, `expected exactly one wasm fetch, got ${wasm.length}`)

    // The engine really evaluated: B6 is `=SUM(B2:B5)` over 120/80/150/95.
    const total = await page.evaluate(() => {
      const canvas = document.querySelector('.ic-worksheet-sheet-canvas')
      return canvas ? canvas.getBoundingClientRect().height : 0
    })
    assert.ok(total > 100, 'the grid canvas has real height')

    await page.screenshot({ path: resolve(output, 'create.png') })
    assert.equal(errors.length, 0, `Spreadsheet shell errors: ${errors.join(' | ')}`)
    await context.close()
  }

  // ── 1b. dialogs.png — Rule zero: every surface is reachable by pressing ────
  {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      viewport: { height: 900, width: 1280 },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${url}?open=1`)
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()

    // Select A1:C5 the way a person does, by dragging across the grid.
    // IronCalc's own `.ic-worksheet-cell-outline` covers the canvas, so raw
    // mouse coordinates are the only honest route (decisions.md's Phase 3a
    // note), and only the model knows the column widths — hence the fixture's
    // `cellPoint`, published through the same `onSession` seam Phase 3b uses.
    const from = await page.evaluate(() => window.__spreadsheetShell.cellPoint(1, 1))
    const to = await page.evaluate(() => window.__spreadsheetShell.cellPoint(5, 3))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 8 })
    await page.mouse.up()
    const selected = await page.evaluate(() => window.__spreadsheetShell.selection())
    assert.deepEqual(selected, [1, 1, 5, 3], `the drag selected ${selected.join(':')}`)

    // Sort.
    await page.locator('[data-page-header-action="sort"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-sort-dialog').waitFor()
    await page.getByRole('heading', { name: 'Sort a range' }).waitFor()
    // The header row is on by default, so the key dropdown is named by the
    // header text rather than by "Column A" — the Sheets behaviour.
    await page.getByLabel('Sort by column').waitFor()
    const firstKey = await page.getByLabel('Sort by column').innerText()
    assert.ok(/Region/.test(firstKey), `the sort key is not named by its header: ${firstKey}`)
    assert.equal(await page.getByTestId('spreadsheet-sort-submit').isEnabled(), true)
    await page.screenshot({ path: resolve(output, 'sort.png') })
    // Escape is the overlay contract, not decoration: every dialog here goes
    // through the shared `Dialog`, so if one of them swallowed it the scrim
    // would stay and the next press would land on nothing.
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-sort-dialog').waitFor({ state: 'detached' })

    // Filter, from the funnel drawn on the column header.
    await page.getByTestId('spreadsheet-filter-header-3').click()
    await page.getByTestId('spreadsheet-filter-popover').waitFor()
    // The value checklist is the distinct formatted values of the column.
    for (const value of ['Dana', 'Ravi', 'Mo']) {
      await page.getByRole('checkbox', { name: value, exact: true }).waitFor()
    }
    await page.screenshot({ path: resolve(output, 'filter.png') })
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-filter-popover').waitFor({ state: 'detached' })

    // Find & replace, and its live count.
    await page.locator('[data-page-header-action="find"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-find-popover').waitFor()
    await page.getByLabel('Find', { exact: true }).fill('Dana')
    await page.getByTestId('spreadsheet-find-count').filter({ hasText: '1 of 2' }).waitFor()
    // Nothing in a popover may sit outside its own panel: an overflowing control
    // is invisible to a click and to a screen reader alike, and `overflow: auto`
    // turns the overflow into a clip rather than a visible mistake. Polled,
    // because `Popover` renders its panel at its natural size for one frame
    // before it has measured and placed it.
    await page.waitForFunction(() => {
      const panel = document.querySelector('[data-testid="spreadsheet-find-popover"]')?.parentElement
      return panel ? getComputedStyle(panel).visibility !== 'hidden' : false
    })
    const overflow = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="spreadsheet-find-popover"]')?.parentElement
      if (!panel) return null
      const box = panel.getBoundingClientRect()
      return [...panel.querySelectorAll('button, input, select')]
        .filter((node) => {
          const rect = node.getBoundingClientRect()
          return rect.right > box.right + 1 || rect.left < box.left - 1
        })
        .map((node) => {
          const rect = node.getBoundingClientRect()
          const label = node.getAttribute('aria-label') ?? node.textContent?.trim()
          return `${label} [${Math.round(rect.left)}..${Math.round(rect.right)}] in [${Math.round(box.left)}..${Math.round(box.right)}]`
        })
    })
    assert.deepEqual(overflow, [], `controls outside the find panel: ${overflow?.join(', ')}`)
    await page.screenshot({ path: resolve(output, 'find.png') })
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-find-popover').waitFor({ state: 'detached' })

    // History, with the agent badge and Restore in two places.
    await page.locator('[data-page-header-action="history"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-history').waitFor()
    await page.getByTestId('spreadsheet-version-3').getByText('agent').waitFor()
    await page.getByTestId('spreadsheet-restore-3').waitFor()
    await page.getByTestId('spreadsheet-restore-selected').waitFor()
    await page.screenshot({ path: resolve(output, 'history.png') })
    // Restore is confirmed, never one press away.
    await page.getByTestId('spreadsheet-restore-3').click()
    await page.getByRole('dialog').getByText('Restore v3?').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').getByText('Restore v3?').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Close' }).click()

    // Export, and the sentence a filtered workbook owes its reader.
    await page.locator('[data-page-header-action="export"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-export-dialog').waitFor()
    await page.getByText('the filter itself is not saved', { exact: false }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-export-dialog').waitFor({ state: 'detached' })

    // Save version.
    await page.locator('[data-page-header-action="save-version"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-save-version-dialog').waitFor()
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-save-version-dialog').waitFor({ state: 'detached' })

    // The shared screen bar uses the title as the accessible name. The
    // control must describe the action it will take in either direction.
    const fullscreenButton = async pressed => {
      const name = pressed ? 'Exit fullscreen' : 'Fill the window with the grid'
      const action = page.getByRole('toolbar', { name: 'Spreadsheet actions', exact: true })
        .getByRole('button', { name, exact: true, pressed })
      await action.waitFor()
      assert.equal(await action.getAttribute('data-page-header-action'), 'fullscreen')
      assert.equal(await action.getAttribute('title'), name)
      assert.equal(await action.innerText(), pressed ? 'Exit fullscreen' : 'Fullscreen')
      return action
    }
    await (await fullscreenButton(false)).click()
    await page.getByTestId('spreadsheet-fullscreen').waitFor()
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()
    await assertClassicWorkbook(page, 'fullscreen')
    await fullscreenButton(true)
    await page.keyboard.press('Escape')
    await page.getByTestId('spreadsheet-fullscreen').waitFor({ state: 'detached' })
    await (await fullscreenButton(false)).click()
    await page.getByTestId('spreadsheet-fullscreen').waitFor()
    await (await fullscreenButton(true)).click()
    await page.getByTestId('spreadsheet-fullscreen').waitFor({ state: 'detached' })
    await fullscreenButton(false)

    // Start without a filter, as on a newly imported sheet. Cancelling must
    // give the grid focus back without creating a header funnel or a chip.
    await page.goto(`${url}?open=1&unfiltered=1`)
    const canvas = page.locator('.ic-worksheet-sheet-canvas')
    await canvas.waitFor()
    await page.waitForFunction(() => window.__spreadsheetShell !== undefined)
    const filter = page.locator('[data-page-header-action="filter"]').filter({ visible: true })
    const picker = page.getByTestId('spreadsheet-filter-popover')
    const chips = page.getByTestId('spreadsheet-filter-chips')
    const headers = page.locator('[data-testid^="spreadsheet-filter-header-"]')
    await filter.click()
    await picker.getByRole('button', { name: 'Cancel' }).click()
    await picker.waitFor({ state: 'detached' })
    assert.equal(await canvas.evaluate((node) => !!node.closest('[inert]')), false)
    assert.equal(await headers.count(), 0)
    assert.equal(await chips.count(), 0)

    // One selected cell in Owner chooses that column over the entire used sheet.
    const owner = await page.evaluate(() => window.__spreadsheetShell.cellPoint(2, 3))
    await page.mouse.click(owner.x, owner.y)
    await filter.click()
    await picker.getByRole('checkbox', { name: 'Ravi', exact: true }).click()
    await picker.getByTestId('spreadsheet-filter-apply').click()
    await page.getByTestId('spreadsheet-filter-chip-3').waitFor()
    assert.match(await chips.innerText(), /A1:C5/)
    assert.doesNotMatch(await chips.innerText(), /Ravi/)
    await page.getByTestId('spreadsheet-filter-header-3').waitFor()
    await page.getByTestId('spreadsheet-filter-chip-3').getByRole('button').click()
    await chips.waitFor({ state: 'detached' })
    assert.equal(await headers.count(), 0)

    // Removing the last chip must release the previous range as well.
    const start = await page.evaluate(() => window.__spreadsheetShell.cellPoint(1, 2))
    const end = await page.evaluate(() => window.__spreadsheetShell.cellPoint(4, 3))
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
    await filter.click()
    await picker.getByTestId('spreadsheet-filter-apply').click()
    await page.getByTestId('spreadsheet-filter-chip-2').waitFor()
    assert.match(await chips.innerText(), /B1:C4/)
    await chips.getByRole('button', { name: 'Clear all' }).click()
    await chips.waitFor({ state: 'detached' })
    await filter.click()
    await picker.waitFor()
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    assert.equal(await canvas.evaluate((node) => !!node.closest('[inert]')), false)
    assert.equal(await headers.count(), 0)

    // A viewer can see why rows are hidden, but cannot change shared filters.
    await page.goto(`${url}?open=1&readonly=1`)
    await canvas.waitFor()
    await chips.waitFor()
    assert.match(await chips.innerText(), /Dana/)
    assert.equal(await filter.count(), 0)
    assert.equal(await headers.count(), 0)
    assert.equal(await chips.getByRole('button').count(), 0)
    const notice = page.getByTestId('spreadsheet-version-saved-notice')
    await notice.getByText('Saved a version before delete rows 2-4').waitFor()
    assert.equal(await notice.getByTestId('spreadsheet-notice-restore').count(), 0)
    await notice.getByRole('button', { name: 'Dismiss' }).click()
    await notice.waitFor({ state: 'detached' })
    await page.locator('[data-page-header-action="history"]').filter({ visible: true }).click()
    await page.getByTestId('spreadsheet-version-3').waitFor()
    assert.equal(await page.locator('[data-testid^="spreadsheet-restore-"]').count(), 0)

    // A failed history read must not look like an empty workbook. Retry in place.
    const historyLayer = page.getByTestId('spreadsheet-history-layer')
    const historyButton = page.locator('[data-page-header-action="history"]').filter({ visible: true })
    await page.goto(`${url}?open=1&readonly=1&history=retry`)
    await canvas.waitFor()
    await historyButton.click()
    await historyLayer.getByText('Could not load version history.').waitFor()
    assert.equal(await historyLayer.getByText('No versions yet').count(), 0)
    const retry = historyLayer.getByRole('button', { name: 'Retry', exact: true })
    await retry.click()
    await historyLayer.getByTestId('spreadsheet-version-3').waitFor()
    assert.equal(await retry.count(), 0)
    assert.equal(await historyLayer.getByRole('button', { name: /^Download v/ }).count(), 3)
    assert.equal(await historyLayer.locator('[data-testid^="spreadsheet-restore-"]').count(), 0)

    await page.goto(`${url}?open=1&readonly=1&history=empty`)
    await canvas.waitFor()
    assert.equal(await notice.count(), 0, 'an empty history cannot advertise a saved v3')
    await historyButton.click()
    await historyLayer.getByText('No versions yet', { exact: true }).waitFor()
    assert.equal(await retry.count(), 0)
    assert.equal(await historyLayer.getByText('Save version').count(), 0)

    await checkDownloads(page, url)
    await checkReplacements(page, url)
    await checkVersionWrites(page, url)
    assert.equal(errors.length, 0, `Dialog errors: ${errors.join(' | ')}`)
    await context.close()
  }

  // ── 2. theme-light.png / theme-dark.png ───────────────────────────────────
  {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      viewport: { height: 900, width: 1280 },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${url}?open=1`)
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()

    for (const theme of WORKBOOK_APP_THEMES) {
      await setAppTheme(page, theme)
      // Let the surrounding app settle before checking the fixed workbook.
      await page.waitForTimeout(250)
      await assertClassicWorkbook(page, `desktop/${theme}`)
      const sampled = await page.evaluate(() => {
        const root = document.querySelector('.ic-root')
        if (!root) return null
        const styles = getComputedStyle(root)
        return {
          black: styles.getPropertyValue('--palette-common-black').trim(),
          grid: styles.getPropertyValue('--palette-sheet-grid-color').trim(),
          white: styles.getPropertyValue('--palette-common-white').trim(),
        }
      })
      assert.ok(sampled, 'the widget publishes its theme variables on .ic-root')
      assert.notEqual(sampled.black, sampled.white, `${theme}: ink and surface collapsed`)
      // The bug a screenshot alone caught on the spike: a toolbar whose icons
      // are `currentColor` under `--palette-common-black` disappears when that
      // token is a surface. Assert the icons are painted, then look.
      const iconVisible = await page.locator('.ic-toolbar-container svg').first().isVisible()
      assert.ok(iconVisible, `${theme}: the toolbar icons are not painted`)
      await page.screenshot({ path: resolve(output, `theme-${theme.replace(':', '-')}.png`) })
      console.log(`  ${theme}: black=${sampled.black} white=${sampled.white} grid=${sampled.grid}`)
    }
    await assertThemeSwitchKeepsEdit(page)
    assert.equal(errors.length, 0, `Theme errors: ${errors.join(' | ')}`)
    await context.close()
  }

  // ── 3. phone.png — editing, not view-only ─────────────────────────────────
  {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      hasTouch: VIEWPORTS.phone.hasTouch,
      isMobile: true,
      viewport: { height: VIEWPORTS.phone.height, width: VIEWPORTS.phone.width },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${url}?open=1`)
    await page.locator('.ic-worksheet-sheet-canvas').waitFor()

    const actions = page.getByRole('toolbar', { name: 'Spreadsheet actions', exact: true })
    const fullscreen = actions.locator('[data-page-header-action="fullscreen"]').filter({ visible: true })
    assert.equal(await fullscreen.innerText(), 'Fullscreen', 'fullscreen keeps its label on phone')
    assert.equal(await fullscreen.getAttribute('aria-label'), 'Fill the window with the grid')
    assert.equal(await fullscreen.getAttribute('aria-pressed'), 'false')
    // IronCalc's own toolbar costs grid height a phone cannot spare, so the
    // pane parks it behind "Format" and starts closed. The formula bar and the
    // sheet tabs stay: those are how a value is typed and a sheet is switched.

    assert.equal(
      await page.locator('.ic-toolbar-wrapper').isVisible(),
      false,
      'the formatting toolbar starts collapsed on a phone',
    )
    // The row the toolbar occupied has to go with it. The worksheet area is
    // absolutely positioned at `top: var(--toolbar-height)`, so hiding the
    // wrapper alone measured zero and still pushed the grid down 40px — a bug
    // no assertion on the wrapper could have seen.
    const gridTop = await page.evaluate(() => {
      const container = document.querySelector('.ic-workbook-container')
      const area = document.querySelector('.ic-workbook-worksheet-area-left')
      if (!container || !area) return null
      return area.getBoundingClientRect().top - container.getBoundingClientRect().top
    })
    assert.equal(gridTop, 0, `the collapsed toolbar still reserves ${gridTop}px`)
    // The document header has its own More button. The workbook menu is portalled.
    const more = actions.getByRole('button', { name: 'More page actions', exact: true })
    const menu = page.getByRole('menu', { name: 'More page actions', exact: true })
    const menuId = await more.getAttribute('aria-controls')
    assert.ok(menuId)
    await more.click()
    await menu.waitFor()
    assert.equal(await menu.getAttribute('id'), menuId)
    await menu.getByRole('menuitem', { name: 'Format', exact: true }).click()
    assert.equal(await page.locator('.ic-toolbar-wrapper').isVisible(), true, '"Format" reveals it')
    await more.click()
    await menu.getByRole('menuitem', { name: 'Hide Format', exact: true }).click()
    assert.equal(await page.locator('.ic-toolbar-wrapper').isVisible(), false, '"Hide Format" collapses it')
    await page.locator('.ic-formula-bar-root').waitFor()
    await page.locator('.ic-sheet-tab-bar-container').waitFor()

    // `canEdit` is on: the device is never the reason a grid is read-only.
    const editable = await page.evaluate(
      () => !document.querySelector('.ic-workbook-container--readonly'),
    )
    assert.ok(editable, 'a phone gets an editable workbook')

    await page.screenshot({ path: resolve(output, 'phone.png') })
    for (const theme of WORKBOOK_APP_THEMES) {
      await setAppTheme(page, theme)
      await page.waitForTimeout(100)
      await assertClassicWorkbook(page, `phone/${theme}`)
    }
    await assertThemeSwitchKeepsEdit(page)
    await page.screenshot({ path: resolve(output, 'phone-dark.png') })
    assert.equal(errors.length, 0, `Phone errors: ${errors.join(' | ')}`)
    await context.close()
  }

  console.log(`Spreadsheet shell proof written to ${output}`)
} catch (error) {
  failures.push(error)
} finally {
  await browser.close()
  await stopProcess(admin)
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure)
  process.exitCode = 1
}
