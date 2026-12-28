import assert from 'node:assert/strict'
import { join } from 'node:path'

async function checkCompositionKey(field, key) {
  const accepted = await field.evaluate((node, key) => {
    // Some input methods report only the legacy composing key code on confirmation.
    return [{ isComposing: true }, { keyCode: 229 }].map(init =>
      node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init })))
  }, key)
  assert.deepEqual(accepted, [true, true], `the input method owns ${key}`)
}

export const checkRecipientSearch = async (browser, fixtureUrl, screenshots) => {
  await checkBackgroundRecipientSearch(browser, fixtureUrl)
  for (const [width, source] of [[1280, 'people'], [390, 'agents']]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height: 844 } })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const field = page.getByRole('textbox', { name: 'To', exact: true })
    const editor = page.locator('form.admin-compose [contenteditable="true"]').last()
    const status = page.getByRole('status').filter({ hasText: 'No matches' })
    const miss = 'not-a-real-person-qa1227'
    const checkNoWrites = async () => {
      const state = await page.evaluate(() => window.__composerRecoveryFixture.readState())
      assert.deepEqual(state.channelCreates, [])
      assert.deepEqual(state.messageRequests, [])
    }
    try {
      await page.clock.install()
      await page.goto(`${fixtureUrl}?directory=hold-${source}`)
      await field.fill(miss)
      assert.equal(await status.count(), 0, 'one directory read is outstanding')
      await page.evaluate(() => window.__composerRecoveryFixture.releaseDirectory())
      await status.waitFor()
      await page.screenshot({ path: join(screenshots, `new-chat-no-matches-${width}.png`) })
      await field.press('Enter')
      await status.waitFor()
      await field.fill('   ')
      await status.waitFor({ state: 'detached' })
      const self = page.getByRole('button', { name: /Alex Example \(you\)/ })
      await self.click()
      const removeSelf = page.getByRole('button', { name: 'Remove Alex Example', exact: true })
      await removeSelf.click()
      await field.focus()
      await self.waitFor()
      await field.fill(miss)
      await status.waitFor()
      await editor.focus()
      assert.equal(await status.count(), 0, 'leaving To dismisses the status immediately')
      await field.focus()
      await status.waitFor()
      await field.fill('Taylor')
      await status.waitFor({ state: 'detached' })
      const removeTaylor = page.getByRole('button', { name: 'Remove Taylor Example', exact: true })
      await page.getByRole('button', { name: /Taylor Example/ }).waitFor()
      await checkCompositionKey(field, 'ArrowDown')
      await checkCompositionKey(field, 'ArrowUp')
      await checkCompositionKey(field, 'Enter')
      assert.equal(await field.inputValue(), 'Taylor')
      assert.equal(await removeTaylor.count(), 0)
      await field.press('Enter')
      await removeTaylor.waitFor()
      await field.press('Tab')
      // A reader can take time to choose a focused suggestion.
      await page.clock.fastForward(500)
      assert.equal(await self.evaluate(node => node === document.activeElement), true)
      await page.keyboard.press('Enter')
      await removeSelf.waitFor()
      assert.equal(await field.evaluate(node => node === document.activeElement), true)
      assert.equal(await field.inputValue(), '')
      assert.equal(await status.count(), 0, 'every option was selected')
      await checkCompositionKey(field, 'Backspace')
      assert.equal(await removeSelf.count(), 1)
      assert.equal(await removeTaylor.count(), 1)
      await field.press('Backspace')
      await removeSelf.waitFor({ state: 'detached' })
      await self.waitFor()
      await removeTaylor.click()
      await checkNoWrites()

      await page.goto(`${fixtureUrl}?directory=${source}`)
      const failure = page.getByText(source === 'people' ? 'People could not be loaded.' : 'Agents could not be loaded.')
      await failure.waitFor()
      await field.fill(miss)
      assert.equal(await status.count(), 0, 'a failed directory is not an empty result')
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await failure.waitFor({ state: 'hidden' })
      await field.focus()
      await status.waitFor()
      await editor.click()
      await editor.fill('Příjemce doplním později')
      assert.equal(await status.count(), 0)
      await field.click()
      assert.equal(await field.inputValue(), miss)
      await status.waitFor()
      await editor.click()
      await page.getByRole('button', { name: 'Insert emoji', exact: true }).click()
      const picker = page.getByRole('dialog', { name: 'Insert emoji', exact: true })
      await picker.getByPlaceholder('Search emojis').fill('leaf')
      assert.equal(await status.count(), 0, 'the recipient search stays closed while editing')
      await checkNoWrites()
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
}

// Reproduce background WebKit activation with Chromium's document focus
// emulation off. A control can receive a semantic press without :focus.
async function checkBackgroundRecipientSearch(browser, fixtureUrl) {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 844 } })
  try {
    const page = await context.newPage()
    await page.goto(fixtureUrl, { timeout: 120_000, waitUntil: 'domcontentloaded' })
    const field = page.getByRole('textbox', { name: 'To', exact: true })
    const editor = page.locator('form.admin-compose [contenteditable="true"]').last()
    const suggestion = page.getByRole('button', { name: /Taylor Example/ })
    const status = page.getByRole('status').filter({ hasText: 'No matches' })
    await field.waitFor({ timeout: 120_000 })
    await editor.focus()
    await suggestion.waitFor({ state: 'detached' })
    const front = await context.newPage()
    for (const tab of [page, front]) {
      const session = await context.newCDPSession(tab)
      await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    }
    await front.bringToFront()
    assert.equal(await page.evaluate(() => document.hasFocus()), false)
    await field.dispatchEvent('click')
    await suggestion.waitFor()
    // Activation asks the input to focus. Reset it before testing edits alone.
    // Playwright's fill focuses the field too, even in a background tab.
    await editor.focus()
    await editor.dispatchEvent('click')
    await suggestion.waitFor({ state: 'detached' })
    await front.bringToFront()
    const assertInactive = async () => {
      assert.deepEqual(await field.evaluate(node => ({
        documentFocused: document.hasFocus(),
        active: document.activeElement === node,
        focused: node.matches(':focus'),
      })), { documentFocused: false, active: false, focused: false })
    }
    const editInBackground = async value => {
      await assertInactive()
      await field.evaluate((node, text) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, text)
        node.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
      }, value)
      await assertInactive()
      assert.equal(await field.inputValue(), value)
    }
    await editInBackground('Tay')
    await suggestion.waitFor()
    assert.equal(await page.getByRole('button', { name: /Alex Example/ }).count(), 0)
    await editInBackground('zzqaunlisted324')
    await status.waitFor()
    assert.equal(await suggestion.count(), 0)
    await assertInactive()
    // Keep this edit in the inactive document too. Chromium can activate
    // the target for fill's keyboard input even with focus emulation off.
    const draft = 'Background draft'
    await editor.evaluate((node, text) => {
      const paragraph = node.querySelector('p') ?? node
      paragraph.textContent = text
      node.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
    }, draft)
    await status.waitFor({ state: 'detached' })
    assert.equal(await editor.textContent(), draft)
    await assertInactive()
    await field.dispatchEvent('click')
    await status.waitFor()
    await editor.dispatchEvent('click')
    await status.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), 'zzqaunlisted324')
    const state = await page.evaluate(() => window.__composerRecoveryFixture.readState())
    assert.deepEqual(state.channelCreates, [])
    assert.deepEqual(state.messageRequests, [])
  } finally {
    await context.close()
  }
}
