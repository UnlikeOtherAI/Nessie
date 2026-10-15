import assert from 'node:assert/strict'
import { assertNoSidewaysScroll, openPage, posted, settled, shot } from './helpers.mjs'

const snapshot = async (page, name, width) => {
  await settled(page)
  await assertNoSidewaysScroll(page, name)
  await page.screenshot({ path: shot(name, width), fullPage: true })
}

/** A saved edit's Cancel discards; passive dismissal retains its local draft without a server write. */
export const emailEditDraftJourneys = async (browser, { name, options }) => {
  for (const action of ['cancel', 'dismiss']) {
    const { context, page, errors } = await openPage(browser, options, 'email-review-edit')
    try {
      const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
      const title = dialog.getByLabel('Trigger name', { exact: true })
      const instructions = dialog.getByLabel('Instructions', { exact: true })
      const channel = dialog.getByLabel('Channel', { exact: true })
      const baseline = { name: await title.inputValue(), prompt: await instructions.inputValue(),
        channel: await channel.inputValue() }
      const changed = { name: 'Dočasná změna', prompt: 'Jen nová rozhodnutí, pls 🙂',
        channel: '60000000-0000-4000-8000-000000000002' }
      await title.fill(changed.name)
      await instructions.fill(changed.prompt)
      await channel.selectOption(changed.channel)
      if (action === 'cancel') {
        await page.waitForFunction(expected => Object.values(localStorage).some(value => {
          try { return JSON.parse(value).name === expected } catch { return false }
        }), changed.name)
        await snapshot(page, 'email-edit-cancel-draft', options.viewport.width)
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      } else await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.deepEqual(await posted(page), [], 'closing never changes the saved trigger')
      await page.getByRole('button', { name: 'Edit trigger', exact: true }).click()
      await dialog.waitFor()
      const expected = action === 'cancel' ? baseline : changed
      assert.equal(await title.inputValue(), expected.name)
      assert.equal(await instructions.inputValue(), expected.prompt)
      assert.equal(await channel.inputValue(), expected.channel)
      await snapshot(page, 'email-edit-' + action + '-reopened', options.viewport.width)
      await title.fill('Intentional later save')
      await dialog.getByRole('button', { name: 'Save changes', exact: true }).scrollIntoViewIfNeeded()
      await snapshot(page, 'email-edit-' + action + '-ready-to-save', options.viewport.width)
      await dialog.getByRole('button', { name: 'Save changes', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      const [saved] = await posted(page)
      assert.equal(saved.path, '/api/triggers/60000000-0000-4000-8000-000000000086')
      assert.equal(saved.body.name, 'Intentional later save')
      assert.equal(saved.body.targetChannelId, expected.channel)
      assert.equal(saved.body.config.prompt, expected.prompt)
      const readback = await page.evaluate(() => window.__emailTriggerReadback)
      assert.equal(readback.name, saved.body.name)
      assert.equal(readback.targetChannelId, expected.channel)
      assert.equal(readback.config.prompt, expected.prompt)
      await snapshot(page, 'email-edit-' + action + '-saved', options.viewport.width)
      assert.deepEqual(errors, [], name)
    } finally { await context.close() }
  }
}
