import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { call } from '../navigation/lib/seed.mjs'

const settleCapture = async (page) => {
  // ToastProvider dismisses after seven seconds; clicking a leaving toast races its removal.
  await page.waitForFunction(() => document.querySelectorAll('.notification-toast').length === 0,
    undefined, { timeout: 10_000 })
  // Let the existing source sheet and navigation transitions finish before capturing.
  await page.waitForTimeout(400)
}

/** Overflow may be clipped by the shell while a nested page still scrolls sideways. */
const readerGeometry = async (reader) => reader.evaluate((root) => {
  const measure = (element) => {
    const box = element.getBoundingClientRect()
    return { tag: element.tagName, className: element.className, x: box.x, width: box.width,
      clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, scrollLeft: element.scrollLeft }
  }
  const ancestors = []
  for (let element = root; element; element = element.parentElement) ancestors.push(measure(element))
  const pre = root.querySelector('pre')
  const citation = root.querySelector('[data-source-number="18"]')
  return { ancestors, coarsePointer: matchMedia('(pointer: coarse)').matches,
    citation: { ...measure(citation), height: citation.getBoundingClientRect().height },
    pre: { ...measure(pre), overflowX: getComputedStyle(pre).overflowX, tabIndex: pre.tabIndex } }
})

const assertReaderFits = (geometry) => {
  for (const element of geometry.ancestors.filter((element) => element.clientWidth > 0)) {
    assert.ok(element.scrollWidth <= element.clientWidth + 1, `${element.className} overflows horizontally`)
    assert.equal(element.scrollLeft, 0, `${element.className} must not shift the report sideways`)
  }
  assert.equal(geometry.pre.overflowX, 'auto')
  assert.equal(geometry.pre.tabIndex, 0)
  if (geometry.coarsePointer) {
    assert.ok(geometry.citation.width >= 44 && geometry.citation.height >= 44, 'touch citation stays at least 44px')
  } else assert.ok(geometry.citation.width < 24, 'mouse citation keeps compact inline spacing')
}

/** The saved page, not an artifact preview: citations and edits survive a reload. */
export const walkSavedResearchReader = async ({ page, current, pageId, token, width, shots }) => {
  const path = `/api/knowledge-base/pages/${pageId}`
  const original = await call(path, { token })
  assert.ok(original.latestVersion.body.startsWith('<'), 'the real importer persisted editable HTML')
  assert.equal(original.researchReader.versionId, original.latestVersion.id)
  const reader = current.getByTestId('research-report-reader')
  await reader.waitFor()
  const beforePin = await readerGeometry(reader)
  assertReaderFits(beforePin)
  let afterKeyboard = null
  if (width === 390) {
    const codeViewport = reader.locator('pre')
    assert.ok(beforePin.pre.scrollWidth > beforePin.pre.clientWidth, 'phone fixture exercises horizontal code')
    await codeViewport.focus()
    await codeViewport.press('ArrowRight')
    await page.waitForFunction(() =>
      document.querySelector('[data-phone-navigation-layer="current"] [data-testid="research-report-reader"] pre')
        ?.scrollLeft > 0)
    afterKeyboard = await readerGeometry(reader)
    assertReaderFits(afterKeyboard)
    await codeViewport.press('ArrowLeft')
    await page.waitForFunction(() =>
      document.querySelector('[data-phone-navigation-layer="current"] [data-testid="research-report-reader"] pre')
        ?.scrollLeft === 0)
  }
  await reader.locator('[data-source-number="18"]').first().click()
  const sources = page.getByTestId('report-sources').filter({ visible: true })
  await sources.getByText('[18] Second field trial', { exact: true }).waitFor()
  assert.equal(await sources.getByRole('link').getAttribute('href'), 'https://example.org/second')
  assert.equal(await sources.getByText('[7] First field trial', { exact: true }).count(), 0)
  const afterPin = await readerGeometry(reader)
  assertReaderFits(afterPin)
  if (width === 390) await page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true }).click()
  else await sources.getByRole('button', { name: 'Unpin sources', exact: true }).click()

  const afterClose = await readerGeometry(reader)
  assertReaderFits(afterClose)
  await writeFile(resolve(shots, `reader-geometry-${width}.json`),
    JSON.stringify({ beforePin, afterKeyboard, afterPin, afterClose }, null, 2))

  // Base admin consumes exactly the same authorised document bytes and metadata.
  // The final API's additive reader projection is ignored by that base renderer.
  if (process.env.RESEARCH_BASE_ADMIN_URL) {
    const base = await page.context().newPage()
    const baseErrors = []
    base.on('pageerror', (error) => baseErrors.push(error.message))
    await base.clock.setFixedTime(new Date('2026-09-23T10:00:00.000Z'))
    const address = new URL(page.url())
    const baseAddress = new URL(process.env.RESEARCH_BASE_ADMIN_URL)
    baseAddress.pathname = address.pathname
    baseAddress.search = address.search
    await base.route('**/api/**', route => route.continue({
      headers: { ...route.request().headers(), origin: address.origin },
    }))
    await base.goto(baseAddress.href, { waitUntil: 'domcontentloaded' })
    await base.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
    assert.equal(await base.getByTestId('research-report-reader').count(), 0)
    assert.deepEqual((await call(path, { token })).latestVersion, original.latestVersion)
    await settleCapture(base)
    assert.deepEqual(baseErrors, [])
    assert.equal(await base.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await base.screenshot({ path: resolve(shots, `base-admin-final-api-document-${width}.png`) })
    await base.close()
  }
  await settleCapture(page)
  await reader.locator('[data-source-number="18"]').first().click()
  await sources.getByText('[18] Second field trial', { exact: true }).waitFor()
  await page.waitForTimeout(400)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.screenshot({ path: resolve(shots, `final-imported-document-${width}.png`) })
  if (width === 390) await page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true }).click()
  else await sources.getByRole('button', { name: 'Unpin sources', exact: true }).click()

  await current.getByRole('button', { name: 'Edit document', exact: true }).click()
  const editor = current.locator('[contenteditable="true"]').filter({ visible: true }).first()
  await editor.waitFor()
  assert.match(await editor.innerText(), /Check insulation first/)
  assert.equal(await editor.locator('table').count(), 1)
  assert.equal(await editor.locator('[data-source-number]').count(), 0, 'the editor keeps the canonical source body')
  await page.getByRole('button', { name: 'Done', exact: true }).filter({ visible: true }).click()
  await reader.waitFor()

  const edited = await call(path, { method: 'PATCH', token, body: {
    body: '<h1>تصحيح بشري — Human correction</h1><p>دليل مصحح with English context [23].</p>'
      + '<p>[23] تجربة مصححة — https://example.org/corrected</p>',
    version: true, changeComment: 'Reader current-version verification',
  } })
  assert.notEqual(edited.latestVersion.id, original.latestVersion.id)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await reader.getByRole('heading', { name: 'تصحيح بشري — Human correction', exact: true }).waitFor()
  assert.doesNotMatch(await reader.innerText(), /Check insulation first/)
  assert.equal(await reader.locator('.admin-message-markdown').getAttribute('dir'), 'auto')
  assert.equal(await reader.locator('.admin-message-markdown').evaluate(e => getComputedStyle(e).direction), 'rtl')
  // Notifications must be dismissed before the modal source drawer covers them.
  await settleCapture(page)
  await reader.locator('[data-source-number="23"]').first().click()
  const editedSources = page.getByTestId('report-sources').filter({ visible: true })
  assert.equal(await editedSources.getByRole('link').getAttribute('href'), 'https://example.org/corrected')
  const editedTitle = editedSources.locator('p').filter({ hasText: 'تجربة مصححة' })
  assert.equal(await editedTitle.getAttribute('dir'), 'auto')
  assert.equal(await editedTitle.evaluate(e => getComputedStyle(e).direction), 'rtl')
  await page.waitForTimeout(400)
  await editedTitle.scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(shots, `review-current-version-arabic-${width}.png`) })
  if (width === 390) await page.getByRole('button', { name: 'Close', exact: true }).filter({ visible: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
}
