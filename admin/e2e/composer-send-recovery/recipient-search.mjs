import assert from 'node:assert/strict'
import { join } from 'node:path'

export const checkRecipientSearch = async (browser, fixtureUrl, screenshots) => {
  for (const [width, source] of [[1280, 'people'], [390, 'agents']]) {
    const page = await browser.newPage({ locale: 'en-GB', viewport: { width, height: 844 } })
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const field = page.getByRole('textbox', { name: 'To', exact: true })
    const status = page.getByRole('status').filter({ hasText: 'No matches' })
    const miss = 'not-a-real-person-qa1227'
    const checkNoWrites = async () => {
      const state = await page.evaluate(() => window.__composerRecoveryFixture.readState())
      assert.deepEqual(state.channelCreates, [])
      assert.deepEqual(state.messageRequests, [])
    }
    try {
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
      await page.locator('form.admin-compose [contenteditable="true"]').last().focus()
      await status.waitFor({ state: 'detached' })
      await field.focus()
      await status.waitFor()
      await field.fill('Taylor')
      await status.waitFor({ state: 'detached' })
      await field.press('Enter')
      const removeTaylor = page.getByRole('button', { name: 'Remove Taylor Example', exact: true })
      await removeTaylor.waitFor()
      await self.click()
      await removeSelf.waitFor()
      assert.equal(await field.inputValue(), '')
      assert.equal(await status.count(), 0, 'every option was selected')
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
      await checkNoWrites()
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
}
