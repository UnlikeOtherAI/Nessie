// Visual check for the shared page header's action buttons: one board per
// theme, each with the five action shapes a real screen produces.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const outDir = resolve(REPO_ROOT, 'e2e/screenshots/page-header')

const verifyConversationRenames = async (page) => {
  const url = `${ADMIN_URL}/e2e/page-header/index.html?rename=`
  const header = page.getByTestId('channel-header-real')
  const action = header.getByRole('button', { name: 'Rename this conversation', exact: true })
  const field = header.getByRole('textbox', { name: 'Rename this conversation', exact: true })
  const heading = name => header.getByRole('heading', { name, exact: true })
  const writes = () => page.evaluate(() => window.__conversationRename.writes)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto(url + 'retry')
  await action.click()
  assert.equal(await field.inputValue(), 'Channel with agent')
  await field.fill('Cancelled')
  await field.press('Escape')
  await heading('Channel with agent').waitFor()
  assert.deepEqual(await writes(), [])
  await action.click()
  await field.fill('  Plán  ')
  await field.press('Tab')
  await header.getByRole('alert').waitFor()
  assert.equal(await field.inputValue(), '  Plán  ')
  assert.deepEqual(await writes(), ['Plán'])
  await field.press('Enter')
  await heading('Plán').waitFor()
  assert.deepEqual(await writes(), ['Plán', 'Plán'])

  // A semantic press on another action may never move DOM focus.
  await page.goto(url + 'retry')
  const search = header.getByRole('button', { name: 'Search messages', exact: true })
  await action.click()
  await field.fill('Kontrola')
  await field.dispatchEvent('click')
  assert.deepEqual(await writes(), [])
  await search.dispatchEvent('click')
  await header.getByRole('alert').waitFor()
  assert.equal(await field.evaluate(node => document.activeElement === node), true)
  await search.dispatchEvent('click')
  await field.press('Tab')
  assert.deepEqual(await writes(), ['Kontrola'], 'leaving once never retries a refused name')
  await field.dispatchEvent('click')
  await search.dispatchEvent('click')
  await heading('Kontrola').waitFor()
  assert.deepEqual(await writes(), ['Kontrola', 'Kontrola'])

  await page.goto(url + 'hold')
  await action.click()
  await field.fill('計画')
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await field.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  assert.equal(await field.inputValue(), '計画')
  assert.deepEqual(await writes(), [])
  await field.press('Enter')
  await page.waitForFunction(() => window.__conversationRename.writes.length === 1)
  await field.fill('Final plan')
  await field.press('Enter')
  await field.press('Tab')
  assert.equal(await field.inputValue(), 'Final plan')
  assert.deepEqual(await writes(), ['計画'])
  await page.evaluate(() => window.__conversationRename.release())
  await heading('Final plan').waitFor()
  assert.deepEqual(await writes(), ['計画', 'Final plan'])
}

// The geometry the tokens promise, per pointer kind. The compact geometry is
// the fine-pointer case; a coarse pointer restores the touch geometry so a
// finger keeps its 48px target (docs/standards/design-system.md).
const pinGeometry = async (page, { actionHeight, barHeight, label, toggleHeight }) => {
  const header = page.locator('[data-theme-board="sandstone"] header').first()
  const barBox = await header.locator('> div').first().boundingBox()
  assert.ok(barBox, `${label}: the bar row renders`)
  assert.ok(
    Math.abs(barBox.height - barHeight) < 1,
    `${label}: the bar is ${barHeight}px high (was ${barBox.height}px)`,
  )
  const action = page.getByRole('button', { name: 'New task' }).first()
  const actionBox = await action.boundingBox()
  assert.ok(actionBox, `${label}: an action renders`)
  assert.ok(
    Math.abs(actionBox.height - actionHeight) < 1,
    `${label}: an action is ${actionHeight}px high (was ${actionBox.height}px)`,
  )
  // The unlayered button reset beats a text-* utility, so the size must come
  // from the .admin-page-action rule — measure it, never assume it applied.
  const fontSize = await action.evaluate((element) => getComputedStyle(element).fontSize)
  assert.equal(fontSize, '14px', `${label}: the action label renders at the token size (was ${fontSize})`)
  const toggle = page.locator('.admin-page-toggle').first()
  const toggleBox = await toggle.boundingBox()
  assert.ok(toggleBox, `${label}: a toggle renders`)
  assert.ok(
    Math.abs(toggleBox.height - toggleHeight) < 1,
    `${label}: a toggle is ${toggleHeight}px high (was ${toggleBox.height}px)`,
  )
  // A `custom` action draws its own control, so nothing makes it match the
  // action box — it has to be measured. The board's assignee filter hung over
  // the bar's rule at both ends because it carried `.admin-input`'s 44px
  // padding box inside a shorter bar, and no case here looked at it.
  const custom = page.locator('[data-page-header-action="assignee"] button').first()
  const customBox = await custom.boundingBox()
  assert.ok(customBox, `${label}: a custom action renders`)
  assert.ok(
    Math.abs(customBox.height - actionHeight) < 1,
    `${label}: a custom action matches the action height ${actionHeight}px (was ${customBox.height}px)`,
  )
  // The gutter the bar promises above and below the action row, which is the
  // whole reason the bar is derived from the action height rather than set.
  const gutter = (barBox.height - actionBox.height) / 2
  assert.ok(
    Math.abs(gutter - 6) < 1,
    `${label}: the action row keeps a 6px gutter (was ${gutter}px)`,
  )
  console.log(
    `${label}: bar=${barBox.height}px action=${actionBox.height}px custom=${customBox.height}px gutter=${gutter}px toggle=${toggleBox.height}px font=${fontSize}`,
  )
}

const admin = await startAdmin()
const browser = await launchBrowser()
let page
try {
  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { height: 1000, width: 1280 } })
  page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  // The fixture mounts the header alone: the app shell's own API calls are
  // not part of what it proves, and no API runs beside it.
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().includes('/api/')) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  await page.goto(`${ADMIN_URL}/e2e/page-header/index.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.getByRole('button', { name: 'New task' }).first().waitFor().catch((error) => {
    throw new Error(`Page header did not render: ${errors.join(' | ') || error.message}`)
  })
  await page.waitForTimeout(600)
  if (errors.length > 0) throw new Error(`Page header fixture errors: ${errors.join(' | ')}`)

  await mkdir(outDir, { recursive: true })
  await pinGeometry(page, { actionHeight: 36, barHeight: 48, label: 'fine pointer', toggleHeight: 22 })
  const realChannelHeader = page.getByTestId('channel-header-real')
  await realChannelHeader.getByRole('heading', { name: 'Channel with agent' }).waitFor()
  await realChannelHeader.getByRole('button', { name: 'Rename this conversation', exact: true }).waitFor()
  await page.evaluate(() => import('/src/i18n/i18n.ts').then(module => module.default.changeLanguage('cs')))
  await realChannelHeader.getByRole('button', { name: 'Přejmenovat tuto konverzaci', exact: true }).waitFor()
  await realChannelHeader.screenshot({ path: resolve(outDir, 'conversation-rename-cs.png') })
  await page.evaluate(() => import('/src/i18n/i18n.ts').then(module => module.default.changeLanguage('en-GB')))
  await realChannelHeader.getByRole('button', { name: 'Rename this conversation', exact: true }).waitFor()
  assert.equal(
    await realChannelHeader.locator('[data-page-header-action="record-routine"]').count(),
    0,
    'the actual channel header has no recording action when an agent is bound',
  )
  await realChannelHeader.screenshot({ path: resolve(outDir, 'channel-with-agent.png') })
  const editorHeader = page.getByRole('heading', { name: 'Edit document' }).locator('xpath=ancestor::header')
  const location = editorHeader.getByRole('navigation', { name: 'Document location' })
  const headingBox = await editorHeader.getByRole('heading', { name: 'Edit document' }).boundingBox()
  const locationBox = await location.boundingBox()
  assert.ok(locationBox && headingBox && headingBox.x + headingBox.width <= locationBox.x,
    'desktop: the non-interactive document location follows Edit document')
  assert.ok(locationBox.x - headingBox.x - headingBox.width <= 32,
    'desktop: the document location starts beside Edit document')
  assert.equal(await location.locator('a, button').count(), 0, 'the location has no interactive crumbs')
  await editorHeader.screenshot({ path: resolve(outDir, 'document-editor.png') })
  for (const theme of ['sandstone', 'nebula', 'daylight', 'midnight', 'ocean', 'graphite']) {
    const board = page.locator(`[data-theme-board="${theme}"]`)
    await board.screenshot({ path: resolve(outDir, `${theme}.png`) })
  }
  await page.screenshot({ fullPage: true, path: resolve(outDir, 'all-themes.png') })

  // Hover and open states: the two the role classes have to survive.
  const sandstone = page.locator('[data-theme-board="sandstone"]')
  await sandstone.getByRole('button', { name: 'Members (1)' }).first().hover()
  await sandstone.locator('header').first().screenshot({ path: resolve(outDir, 'hover-secondary.png') })
  // A disabled action must not repaint under the pointer: the dimming is the
  // only cue saying it cannot be pressed.
  const disabledEdit = sandstone.getByRole('button', { name: 'Edit', exact: true })
  await disabledEdit.hover({ force: true })
  await sandstone.locator('header').nth(2).screenshot({ path: resolve(outDir, 'hover-disabled.png') })
  await sandstone.getByRole('button', { name: 'Configure' }).click()
  await page.waitForTimeout(200)
  // The Configure menu pins the new row kinds: a `detail` sub-line under the
  // Sync row, separators between groups, and a non-interactive footnote.
  const syncRow = page.getByRole('menuitem', { name: /Sync/ })
  await syncRow.waitFor()
  const syncBox = await syncRow.boundingBox()
  if (!syncBox || syncBox.height < 44) {
    throw new Error(`the sync row keeps its 44px target (was ${syncBox?.height}px)`)
  }
  // A separator is aria-hidden by design, so count the DOM role rather than
  // the accessibility tree.
  if ((await page.locator('[role="separator"]').count()) !== 2) {
    throw new Error('the menu draws its two separators')
  }
  if ((await page.getByRole('menuitem', { name: /500 most recently/ }).count()) !== 0) {
    throw new Error('the footnote is not a menuitem')
  }
  await page.getByText('Showing the 500 most recently updated cards.').waitFor()
  await page.locator('body').screenshot({ path: resolve(outDir, 'menu-open.png') })
  await sandstone.getByRole('button', { name: 'Configure' }).click()

  // A narrow header must still offer every action through More: the overflow
  // controller measures the same boxes the bar renders, so the tokenised
  // geometry has to hold at the widths where actions collapse.
  await page.setViewportSize({ height: 1000, width: 400 })
  const moreButton = sandstone.getByRole('button', { name: 'More page actions' }).first()
  await moreButton.waitFor()
  await moreButton.click()
  await page.waitForTimeout(200)
  await page.locator('body').screenshot({ path: resolve(outDir, 'narrow-more-open.png') })
  await moreButton.click()
  const realChannelMore = realChannelHeader.getByRole('button', { name: 'More page actions' })
  if (await realChannelMore.count()) {
    await realChannelMore.click()
    assert.equal(
      await page.getByRole('menuitem', { name: /record/i }).count(),
      0,
      'the narrow channel header overflow has no recording action',
    )
    await realChannelMore.click()
  }
  await realChannelHeader.screenshot({ path: resolve(outDir, 'channel-with-agent-narrow.png') })
  await verifyConversationRenames(page)
  assert.deepEqual(errors, [])
  console.log(`Page header visuals written to ${outDir}`)
  await context.close()

  // A coarse pointer keeps the touch geometry: the bar and its actions stay
  // at the sizes that give a finger its 48px target.
  const touchContext = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: true,
    viewport: { height: 1024, width: 768 },
  })
  const touchPage = await touchContext.newPage()
  await touchPage.goto(`${ADMIN_URL}/e2e/page-header/index.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await touchPage.getByRole('button', { name: 'New task' }).first().waitFor()
  await touchPage.waitForTimeout(600)
  await pinGeometry(touchPage, { actionHeight: 48, barHeight: 60, label: 'coarse pointer', toggleHeight: 32 })
  const touchSandstone = touchPage.locator('[data-theme-board="sandstone"]')
  await touchSandstone.locator('header').first().screenshot({ path: resolve(outDir, 'coarse-pointer.png') })
  await touchContext.close()

  // At phone width the actions collapse into More, and the trigger that
  // remains is still a 44px target for a finger.
  const phoneContext = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: true,
    locale: 'en-GB',
    viewport: { height: 844, width: 390 },
  })
  const phonePage = await phoneContext.newPage()
  await phonePage.goto(`${ADMIN_URL}/e2e/page-header/index.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  const phoneConversation = phonePage.getByTestId('channel-header-real')
  const phoneRename = phoneConversation.getByRole('button', { name: 'Rename this conversation', exact: true })
  const conversationMore = phoneConversation.getByRole('button', { name: 'More page actions', exact: true })
  // DOMContentLoaded precedes localisation and the measured action row.
  // More can be present for another action while Rename still fits inline.
  const phoneHeading = phoneConversation.getByRole('heading', { name: 'Channel with agent', exact: true })
  await phoneHeading.waitFor()
  await phonePage.evaluate(async () => { await document.fonts.ready })
  await phoneRename.or(conversationMore).first().waitFor()
  if (await phoneRename.isVisible()) {
    await phoneConversation.screenshot({ path: resolve(outDir, 'conversation-rename-phone.png') })
    await phoneRename.tap()
  } else {
    await conversationMore.tap()
    const menu = phonePage.getByRole('menu', { name: 'More page actions', exact: true })
    const renameItem = menu.getByRole('menuitem', { name: 'Rename', exact: true })
    await renameItem.waitFor()
    await phonePage.screenshot({ path: resolve(outDir, 'conversation-rename-phone.png') })
    await renameItem.tap()
  }
  const phoneField = phoneConversation.getByRole('textbox', { name: 'Rename this conversation', exact: true })
  assert.equal(await phoneField.inputValue(), 'Channel with agent')
  await phoneField.press('Escape')
  await phoneHeading.waitFor()
  assert.deepEqual(await phonePage.evaluate(() => window.__conversationRename.writes), [])
  const phoneEditorHeader = phonePage.getByRole('heading', { name: 'Edit document' }).locator('xpath=ancestor::header')
  const phoneHeadingBox = await phoneEditorHeader.getByRole('heading', { name: 'Edit document' }).boundingBox()
  const phoneLocationBox = await phoneEditorHeader.getByRole('navigation', { name: 'Document location' }).boundingBox()
  assert.ok(phoneLocationBox && phoneHeadingBox && phoneHeadingBox.y + phoneHeadingBox.height <= phoneLocationBox.y,
    'phone: the document location sits below Edit document')
  await phoneEditorHeader.screenshot({ path: resolve(outDir, 'document-editor-phone.png') })
  const phoneMore = phonePage.getByRole('button', { name: 'More page actions' }).first()
  await phoneMore.waitFor()
  const phoneMoreBox = await phoneMore.boundingBox()
  assert.ok(phoneMoreBox && phoneMoreBox.height >= 44, `phone: the More trigger keeps a 44px target (was ${phoneMoreBox?.height}px)`)
  console.log(`phone coarse pointer: more=${phoneMoreBox.height}px`)
  await phonePage.locator('[data-theme-board="sandstone"] header').first().screenshot({ path: resolve(outDir, 'phone-coarse.png') })
  await phoneContext.close()
} finally {
  await browser.close()
  await stopProcess(admin)
}
