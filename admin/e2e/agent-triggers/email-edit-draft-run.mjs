import assert from 'node:assert/strict'
import { assertNoSidewaysScroll, chooseEngineeringChannel, openPage, posted, settled, shot, triggerChannel } from './helpers.mjs'

const snapshot = async (page, name, width) => {
  await settled(page)
  await assertNoSidewaysScroll(page, name)
  await page.screenshot({ path: shot(name, width), fullPage: true })
}

const TRIGGER_PATH = '/api/v1/workflows/triggers/60000000-0000-4000-8000-000000000086'
const saves = async (page) => (await posted(page)).filter((entry) => entry.path === TRIGGER_PATH)
const waitForSaves = async (page, count) => {
  await page.waitForFunction(({ path, count: expected }) => window.__agentTriggersFixture.posted
    .filter((entry) => entry.path === path).length >= expected, { path: TRIGGER_PATH, count })
  assert.equal((await saves(page)).length, count, 'one save per committed change')
}

/**
 * A saved trigger's editor saves as it changes: a select at once, a typed field
 * once when it is left, never per keystroke. There is no Save or Cancel; Close
 * sends what was just typed, and reopening reads what was saved.
 */
export const emailEditDraftJourneys = async (browser, { name, options }) => {
  const width = options.viewport.width
  const { context, page, errors } = await openPage(browser, options, 'email-review-edit')
  try {
    const dialog = page.getByRole('dialog', { name: 'Edit trigger', exact: true })
    const title = dialog.locator('input#trigger-name[required]').and(dialog.getByLabel(/^Trigger name\s*\*$/u))
    const instructions = dialog.getByLabel('Instructions', { exact: true })
    const channel = triggerChannel(dialog)
    await title.waitFor()
    for (const gone of ['Save changes', 'Cancel']) {
      assert.equal(await dialog.getByRole('button', { name: gone, exact: true }).count(), 0, `${gone} is gone`)
    }
    await title.fill('')
    await title.pressSequentially('Dočasná změna')
    assert.equal((await saves(page)).length, 0, 'typing alone saves nothing yet')
    await title.press('Tab')
    await waitForSaves(page, 1)
    assert.equal((await saves(page))[0].body.name, 'Dočasná změna')
    await snapshot(page, 'email-edit-saved-name', width)
    await instructions.fill('Jen nová rozhodnutí, pls 🙂')
    await instructions.blur()
    await waitForSaves(page, 2)
    assert.equal((await saves(page))[1].body.config.prompt, 'Jen nová rozhodnutí, pls 🙂')
    await chooseEngineeringChannel(dialog)
    await waitForSaves(page, 3)
    const last = (await saves(page))[2]
    assert.equal(last.body.targetChannelId, '60000000-0000-4000-8000-000000000002', 'a select saves at once')
    assert.equal(last.body.name, 'Dočasná změna', 'every save sends the trigger as it stands')
    await snapshot(page, 'email-edit-saved-channel', width)
    // Typed and closed straight away: Close sends it.
    await title.fill('Intentional later save')
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await dialog.waitFor({ state: 'detached' })
    await waitForSaves(page, 4)
    assert.equal((await saves(page))[3].body.name, 'Intentional later save')
    const readback = await page.evaluate(() => window.__emailTriggerReadback)
    assert.equal(readback.name, 'Intentional later save')
    assert.equal(readback.targetChannelId, '60000000-0000-4000-8000-000000000002')
    assert.equal(readback.config.prompt, 'Jen nová rozhodnutí, pls 🙂')
    await page.getByRole('button', { name: 'Edit trigger', exact: true }).click()
    await dialog.waitFor()
    assert.equal(await title.inputValue(), 'Intentional later save', 'reopening reads what was saved')
    assert.equal(await instructions.inputValue(), 'Jen nová rozhodnutí, pls 🙂')
    assert.equal(await channel.inputValue(), '60000000-0000-4000-8000-000000000002')
    await snapshot(page, 'email-edit-reopened', width)
    assert.deepEqual(errors, [], name)
  } finally { await context.close() }
}
