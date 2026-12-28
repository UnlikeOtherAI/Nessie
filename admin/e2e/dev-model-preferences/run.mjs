import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkPendingPreferences } from './pending.mjs'

const output = process.env.NESSIE_DEV_MODEL_PREFS_ARTIFACTS_DIR
  ? resolve(process.env.NESSIE_DEV_MODEL_PREFS_ARTIFACTS_DIR)
  : resolve(homedir(), '.nessie/testing/dev-model-preferences')

const STATES = [
  { name: 'normal', query: 'state=normal&theme=nessie', expectText: 'Opus 5.5' },
  { name: 'normal-dark', query: 'state=normal&theme=midnight', expectText: 'Opus 5.5', widths: [1280] },
  { name: 'nocomputers', query: 'state=nocomputers&theme=nessie', expectText: 'No computer is connected', widths: [1280] },
  { name: 'stale', query: 'state=stale&theme=nessie', expectText: 'no longer offers', widths: [1280] },
  { name: 'review', query: 'state=review&theme=nessie', expectText: 'Both review seats are OpenAI models', widths: [1280] },
  { name: 'quoted', query: 'state=quoted&theme=nessie', expectText: 'Drafts \\| outlines', widths: [1280] },
  { name: 'readonly', query: 'state=readonly&theme=nessie', expectText: 'Only people who manage this team can change the table', widths: [1280] },
  { name: 'partial-report', query: 'state=partial-report&theme=nessie', expectText: 'Nessie default — not reported by a connected computer', widths: [1280] },
  { name: 'empty-incomplete', query: 'state=empty-incomplete&theme=nessie', expectText: 'Some computers or T3 Code environments did not respond in time', widths: [1280] },
]

const urlFor = (query) => `${ADMIN_URL}/e2e/dev-model-preferences/index.html?${query}`

const admin = await startAdmin({ env: { NESSIE_DEV_MODEL_PREFS_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  const screenshots = []

  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      hasTouch: width === 390,
      locale: 'en-GB',
      viewport: { height: 900, width },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))

    await page.goto(urlFor('state=retry'), { timeout: 120_000 })
    const failure = page.getByRole('alert').filter({ hasText: 'Model preferences could not be loaded.' })
    await failure.waitFor({ timeout: 90_000 })
    for (const id of ['empty-computers', 'table-section', 'preview']) {
      assert.equal(await page.getByTestId('dev-model-prefs-' + id).count(), 0)
    }
    const readOnly = page.getByText('Only people who manage this team can change the table', { exact: false })
    assert.equal(await readOnly.count(), 0)
    const retry = failure.getByRole('button', { name: 'Retry' })
    await retry.click()
    const row = page.getByTestId('model-pref-row-1')
    await row.waitFor()
    await readOnly.waitFor()
    await page.getByTestId('dev-model-prefs-available').waitFor()
    assert.equal(await failure.count(), 0)
    assert.equal(await page.evaluate(() => window.preferenceReads.count), 2)
    await page.evaluate(() => window.preferenceReads.failRefresh())
    await failure.waitFor()
    assert.ok(await row.isVisible(), 'keep the last loaded table during a failed refresh')
    await retry.click()
    await failure.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => window.preferenceReads.count), 4)
    await checkPendingPreferences(page, ADMIN_URL)

    for (const item of STATES) {
      if (item.widths && !item.widths.includes(width)) continue
      await page.goto(urlFor(item.query), { timeout: 120_000 })
      await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
      await page.getByText(item.expectText, { exact: false }).first().waitFor({ timeout: 30_000 })
      await page.waitForTimeout(250)
      if (item.name === 'partial-report') {
        // T3: Preset rows not reported by a computer must NEVER show the custom-slug spelling warning.
        const row1Text = await page.getByTestId('model-pref-row-1').innerText()
        assert.match(row1Text, /NOT REPORTED/i)
        assert.equal(/check the spelling/i.test(row1Text), false)
        // R16: Singular computer count uses "1 connected computer", never "1 connected computers".
        const available = page.getByTestId('dev-model-prefs-available')
        const availText = await available.innerText()
        assert.match(availText, /found on 1 connected computer\b/)
        assert.equal(/1 connected computers/.test(availText), false)
        const cards = await available.getByRole('listitem').allInnerTexts()
        assert.equal(cards.length, 3)
        for (const card of cards) assert.match(card, /\b1 computer\b/)
      }
      const shotPath = resolve(output, `${item.name}-${width}.png`)
      await page.screenshot({ animations: 'disabled', fullPage: true, path: shotPath })
      screenshots.push(shotPath)
    }

    assert.deepEqual(errors, [], `no page errors at width ${width}`)
    await context.close()
  }

  // T2: Realistic shell width (with 320px sidebars) at 1280, 1440, 1920 — "Good for" textarea >= 220px & unclipped.
  for (const width of [1280, 1440, 1920]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.goto(urlFor('state=long-notes&theme=nessie&shell=1'), { timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
    await page.waitForTimeout(250)
    const metrics = await page.locator('textarea[aria-label="What row 1 is good for"]').evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return { width: rect.width, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }
    })
    assert.ok(metrics.width >= 220, `Good for textarea too narrow at ${width}px with shell: ${metrics.width}px`)
    assert.ok(
      metrics.scrollHeight <= metrics.clientHeight + 4,
      `Good for textarea clipped at ${width}px: scroll=${metrics.scrollHeight} client=${metrics.clientHeight}`,
    )
    if (width === 1440 || width === 1920) {
      // Item 7: No default work-type label may be truncated (scrollWidth <= clientWidth) with real 320px shell width.
      const workLabels = await page.locator('[data-row-focus^="work:"] > span:first-child').evaluateAll((els) =>
        els.map((el) => ({
          text: el.textContent?.trim() ?? '',
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        })),
      )
      assert.ok(workLabels.length >= 10, `expected default work-type labels at ${width}px`)
      for (const lbl of workLabels) {
        assert.ok(
          lbl.scrollWidth <= lbl.clientWidth + 1,
          `Work-type label "${lbl.text}" truncated at ${width}px: scroll=${lbl.scrollWidth} client=${lbl.clientWidth}`,
        )
      }
      // Round 4 Item 3: No model name (including long custom slugs) may be truncated at 1440/1920 with 320px shell.
      const modelLabels = await page.locator('[data-model-name]').evaluateAll((els) =>
        els.map((el) => ({
          text: el.textContent?.trim() ?? '',
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        })),
      )
      assert.ok(modelLabels.length >= 11, `expected model name labels including custom slug at ${width}px`)
      for (const lbl of modelLabels) {
        assert.ok(
          lbl.scrollWidth <= lbl.clientWidth + 1,
          `Model label "${lbl.text}" truncated at ${width}px: scroll=${lbl.scrollWidth} client=${lbl.clientWidth}`,
        )
      }
      // Effort dropdowns must stay wide enough for "medium" / "xhigh" without clipping at 1440/1920.
      const effortSelects = await page.locator('tbody[data-row-id] select').evaluateAll((els) =>
        els.map((el) => ({
          label: el.getAttribute('aria-label') ?? '',
          width: el.getBoundingClientRect().width,
        })),
      )
      assert.ok(effortSelects.length >= 4, `expected effort dropdowns at ${width}px`)
      for (const sel of effortSelects) {
        assert.ok(
          sel.width >= 94,
          `Effort select "${sel.label}" too narrow at ${width}px: ${sel.width}px`,
        )
      }
    }
    if (width === 1280) {
      const shellShot = resolve(output, 'shell-1280.png')
      await page.screenshot({ animations: 'disabled', fullPage: true, path: shellShot })
      screenshots.push(shellShot)
    }
    assert.deepEqual(errors, [], `no shell layout errors at ${width}`)
    await context.close()
  }

  // T1: Add custom row ("my-local-llm" + "Writing articles"), fill notes, verify persistence across reload!
  {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    const persistUrl = urlFor('state=normal&theme=nessie&persist=t1-add-row')
    await page.goto(persistUrl, { timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
    const initialCount = await page.locator('tbody[data-row-id]').count()

    await page.getByRole('button', { name: 'Add row' }).click()
    await page.waitForTimeout(150)
    assert.equal(await page.locator('tbody[data-row-id]').count(), initialCount + 1)

    // Enter custom slug "my-local-llm" and pick it — draft row must stay visible!
    const customInput = page.getByPlaceholder('Search, or type a model ID')
    await customInput.waitFor({ timeout: 10_000 })
    await customInput.fill('my-local-llm')
    await customInput.press('Enter')
    await page.waitForTimeout(200)
    assert.equal(await page.locator('tbody[data-row-id]').count(), initialCount + 1)

    // Pick custom work type "Writing articles"
    const customWorkInput = page.getByPlaceholder('Search, or type your own')
    await customWorkInput.waitFor({ timeout: 10_000 })
    const newRowIdx = initialCount + 1
    const newRowId = await page.getByTestId(`model-pref-row-${newRowIdx}`).getAttribute('data-row-id')
    await customWorkInput.fill('Writing articles')
    await customWorkInput.press('Enter')
    await page.waitForTimeout(250)

    // R14: Focus must return to the row's work-type trigger, never drop to <body>!
    const workFocusNew = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      focusKey: document.activeElement?.getAttribute('data-row-focus'),
    }))
    assert.equal(workFocusNew.tag, 'BUTTON', 'focus must return to work-type button after Enter on new row')
    assert.equal(workFocusNew.focusKey, `work:${newRowId}`)

    // Also test clicking a work type on an existing row returns focus to its work-type button (R14).
    const row1Id = await page.getByTestId('model-pref-row-1').getAttribute('data-row-id')
    await page.locator(`[data-row-focus="work:${row1Id}"]`).click()
    await page.getByRole('option', { name: 'Daily driver' }).click()
    await page.waitForTimeout(200)
    const workFocusExisting = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      focusKey: document.activeElement?.getAttribute('data-row-focus'),
    }))
    assert.equal(workFocusExisting.tag, 'BUTTON', 'focus must return to work-type button after click on existing row')
    assert.equal(workFocusExisting.focusKey, `work:${row1Id}`)

    // Fill notes and blur so autosave flushes
    const notesBox = page.locator(`textarea[aria-label="What row ${newRowIdx} is good for"]`)
    await notesBox.fill('Local drafts on studio Mac')
    await notesBox.blur()
    await page.waitForTimeout(400)

    // Reload page and confirm custom row persisted!
    await page.reload({ timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
    await page.waitForTimeout(250)
    assert.equal(await page.locator('tbody[data-row-id]').count(), initialCount + 1)
    const persistedRowText = await page.getByTestId(`model-pref-row-${newRowIdx}`).innerText()
    assert.match(persistedRowText, /my-local-llm/)
    assert.match(persistedRowText, /Writing articles/)
    assert.equal(
      await page.locator(`textarea[aria-label="What row ${newRowIdx} is good for"]`).inputValue(),
      'Local drafts on studio Mac',
    )
    assert.deepEqual(errors, [], 'no T1 add-row errors')
    await context.close()
  }

  // T4: Mobile 390px reorder row 2 to top -> focus stays on that row's remaining enabled button (not document.body).
  {
    const context = await browser.newContext({ hasTouch: true, locale: 'en-GB', viewport: { height: 900, width: 390 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.goto(urlFor('state=normal&theme=nessie'), { timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
    const movedRowId = await page.getByTestId('model-pref-row-2').getAttribute('data-row-id')
    await page.getByRole('button', { name: 'Move row 2 up' }).click()
    await page.waitForTimeout(200)
    const activeFocus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      focusKey: document.activeElement?.getAttribute('data-row-focus'),
    }))
    assert.equal(activeFocus.tag, 'BUTTON', 'focus must stay on an interactive button, never drop to body')
    assert.equal(activeFocus.focusKey, `down:${movedRowId}`, 'focus should land on the enabled down button of row 1')
    assert.deepEqual(errors, [], 'no T4 mobile focus errors')
    await context.close()
  }

  // Reorder + Reset interactive flow
  {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.goto(urlFor('state=normal&theme=nessie'), { timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })

    await page.getByRole('button', { name: 'Move row 1 down' }).click()
    await page.waitForTimeout(200)
    assert.match(await page.getByTestId('model-pref-row-1').innerText(), /Sol 6\.2/)

    await page.getByTestId('dev-model-prefs-reset-btn').click()
    await page.getByTestId('dev-model-prefs-confirm-reset').waitFor({ timeout: 10_000 })
    await page.getByTestId('dev-model-prefs-confirm-reset').click()
    await page.waitForTimeout(200)
    assert.match(await page.getByTestId('model-pref-row-1').innerText(), /Opus 5\.5/)
    assert.deepEqual(errors, [], 'no interactive page errors')
    await context.close()
  }

  // R2: Corrupt stored preferences recovery flow (notice + Reset to Nessie defaults button -> healthy table)
  {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.goto(urlFor('state=corrupt&theme=nessie'), { timeout: 120_000 })
    await page.getByTestId('dev-model-prefs-corrupt-notice').waitFor({ timeout: 90_000 })
    const corruptShot = resolve(output, 'corrupt-1280.png')
    await page.screenshot({ animations: 'disabled', fullPage: true, path: corruptShot })
    screenshots.push(corruptShot)
    await page.getByTestId('dev-model-prefs-corrupt-reset-btn').click()
    await page.getByTestId('model-pref-row-1').waitFor({ timeout: 15_000 })
    assert.match(await page.getByTestId('model-pref-row-1').innerText(), /Opus 5\.5/)
    assert.equal(await page.getByTestId('dev-model-prefs-corrupt-notice').count(), 0)
    assert.deepEqual(errors, [], 'no R2 corrupt recovery errors')
    await context.close()
  }

  // Round 4 Item 2: Reset keeping custom rows shows dropped-rows Notice with IDs & reasons and dismisses cleanly.
  {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.goto(urlFor('state=reset-dropped&theme=nessie'), { timeout: 120_000 })
    await page.getByTestId('dev-model-preferences-page').waitFor({ timeout: 90_000 })
    await page.getByTestId('dev-model-prefs-reset-btn').click()
    await page.getByTestId('dev-model-prefs-confirm-reset').waitFor({ timeout: 10_000 })
    await page.getByTestId('dev-model-prefs-confirm-reset').click()
    const droppedNotice = page.getByTestId('dev-model-prefs-dropped-rows-notice')
    await droppedNotice.waitFor({ timeout: 15_000 })
    const noticeText = await droppedNotice.innerText()
    assert.match(noticeText, /2 invalid custom rows were removed during reset/)
    assert.match(noticeText, /Unnamed model \(Research\) — Model name is missing or invalid\./)
    assert.match(noticeText, /Opus 5\.5 \(Standard coding\) — Maximum effort must be higher than the starting effort\./)
    assert.doesNotMatch(noticeText, /custom:invisible-slug/)
    assert.doesNotMatch(noticeText, /custom:inverted-range/)
    await page.getByTestId('dev-model-prefs-dismiss-dropped-rows').click()
    assert.equal(await droppedNotice.count(), 0)
    assert.deepEqual(errors, [], 'no reset-dropped notice errors')
    await context.close()
  }

  console.log(`dev-model-preferences: PASS (${screenshots.length} screenshots in ${output})`)
  for (const p of screenshots) console.log(`  ${p}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
