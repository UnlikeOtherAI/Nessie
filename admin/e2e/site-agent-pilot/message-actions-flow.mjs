import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/** Existing message/comment/reactor owners reached through their explicit SDK context gesture. */
export const verifyMessageActionsFlow = async ({ browser, directory, width, origin }) => {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width === 390 })
  const page = await context.newPage()
  const errors = []
  let stage = 'bootstrap'
  page.on('pageerror', (error) => { if (errors.length < 20) errors.push(error.message.slice(0, 500)) })
  page.on('console', (message) => {
    if (message.type() === 'error' && errors.length < 20) errors.push(message.text().slice(0, 500))
  })
  const snapshot = () => page.evaluate(() => window.__messageActionsSiteAgentFixture.inspect())
  const execute = (name, args) => page.evaluate(({ name, args }) =>
    window.__messageActionsSiteAgentFixture.execute(name, args), { name, args })
  const control = (inventory, name) => {
    const control = inventory.value.controls.find((control) => control.name === name)
    assert.ok(control, `No observed control named ${name}`)
    return control
  }
  const click = async (name, gesture) => {
    const target = control(await snapshot(), name)
    const result = await execute('page_click', { ref: target.ref, ...(gesture ? { gesture } : {}) })
    assert.equal(result.status, 'dispatched', JSON.stringify(result))
  }
  const counts = () => page.evaluate(() => window.__messageActionsSiteAgentFixture.counts())
  const screenshot = (name) => page.screenshot({ path: resolve(directory, `message-actions-${name}-${width}.png`),
    animations: 'disabled' })
  const row = () => page.getByRole('article', { name: 'Message from Taylor', exact: true })
  const comment = () => page.getByRole('group', { name: 'Comment by Morgan — actions', exact: true })
  try {
    assert.equal((await page.goto(`${origin}/e2e/site-agent-pilot/message-actions.html`))?.status(), 200)
    await row().waitFor()
    let inventory = await snapshot()
    assert.equal(inventory.status, 'observed', JSON.stringify(inventory))
    assert.equal(JSON.stringify(inventory).includes('PRIVATE_MESSAGE_SENTINEL'), false)
    assert.equal(inventory.value.controls.some((item) => item.name === 'Message from Private'), false)
    assert.deepEqual(control(inventory, 'Message from Taylor').gestures, ['context'])
    assert.deepEqual(await counts(), { edit: 0, remove: 0, reply: 0, reaction: 0, commentEdit: 0, resolve: 0 })
    const primary = await execute('page_click', { ref: control(inventory, 'Message from Taylor').ref })
    assert.notEqual(primary.status, 'dispatched', JSON.stringify(primary))
    assert.equal(await row().getAttribute('data-actions-open'), 'false')
    stage = 'message_actions'
    await click('Message from Taylor', 'context')
    await row().getByRole('button', { name: 'Edit message', exact: true }).waitFor()
    assert.equal((await counts()).edit, 0)
    await screenshot('toolbar')
    await click('Edit message')
    assert.equal((await counts()).edit, 1)
    await click('Reply in thread')
    assert.equal((await counts()).reply, 1)
    await page.getByRole('button', { name: 'Close message actions', exact: true }).click()
    stage = 'reaction_details'
    const beforeReaction = (await counts()).reaction
    inventory = await snapshot()
    assert.deepEqual(control(inventory, 'Add 👍 reaction').gestures, ['primary', 'context'])
    await snapshot()
    assert.equal((await counts()).reaction, beforeReaction)
    await click('Add 👍 reaction', 'context')
    await page.getByRole('tooltip').waitFor()
    assert.ok((await page.getByRole('tooltip').innerText()).includes('Ada and Lin'))
    assert.equal((await counts()).reaction, beforeReaction)
    assert.equal(await page.getByRole('button', { name: 'Add 👍 reaction', exact: true })
      .getAttribute('aria-pressed'), 'false')
    await screenshot('reactors')
    await click('Add 👍 reaction')
    assert.equal((await counts()).reaction, beforeReaction + 1)
    await page.getByRole('button', { name: 'Remove 👍 reaction', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    stage = 'comment_actions'
    await click('Comment by Morgan — actions', 'context')
    await comment().getByRole('button', { name: 'Edit', exact: true }).waitFor()
    await click('Edit')
    await comment().locator('textarea').waitFor()
    assert.equal(await comment().locator('.admin-msg-actions').count(), 0)
    assert.equal(await comment().getAttribute('data-nessie-site-agent-gestures'), null)
    await screenshot('comment-edit')
    stage = 'comment_fill'
    inventory = await snapshot()
    const field = inventory.value.controls.find((item) => item.role === 'textbox')
    assert.ok(field)
    const filled = await execute('page_fill', { fields: [{ ref: field.ref, value: 'Updated through the visible composer.' }] })
    assert.equal(filled.status, 'dispatched', JSON.stringify(filled))
    stage = 'comment_save'
    await click('Save')
    await comment().getByText('Updated through the visible composer.', { exact: true }).waitFor()
    assert.equal((await counts()).commentEdit, 1)
    await click('Comment by Morgan — actions', 'context')
    await click('Resolve')
    assert.equal((await counts()).resolve, 1)
    // Keyboard context keys reuse exactly the same row state, while primary touch remains a toggle.
    stage = 'keyboard_and_touch'
    for (const key of ['Shift+F10', 'ContextMenu', 'Enter', 'Space']) {
      await page.getByRole('button', { name: 'Close message actions', exact: true }).click()
      await row().focus()
      await page.keyboard.press(key)
      assert.equal(await row().getAttribute('data-actions-open'), 'true', key)
    }
    await comment().focus()
    await page.keyboard.press('Shift+F10')
    assert.equal(await comment().getAttribute('data-actions-open'), 'true')
    await click('Close message actions')
    await row().dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true })
    assert.equal(await row().getAttribute('data-actions-open'), 'true')
    stage = 'privacy_fence'
    const held = control(await snapshot(), 'Message from Taylor')
    await page.getByRole('button', { name: 'Hide feed from agent', exact: true }).click()
    const privateResult = await execute('page_click', { ref: held.ref, gesture: 'context' })
    assert.notEqual(privateResult.status, 'dispatched', JSON.stringify(privateResult))
    assert.equal((await snapshot()).value.controls.some((item) => item.name === 'Message from Taylor'), false)
    await page.getByRole('button', { name: 'Show feed', exact: true }).click()
    stage = 'dialog_fence'
    const old = control(await snapshot(), 'Message from Taylor')
    await page.getByRole('button', { name: 'Open dialog', exact: true }).click()
    const covered = await execute('page_click', { ref: old.ref, gesture: 'context' })
    assert.notEqual(covered.status, 'dispatched', JSON.stringify(covered))
    await click('Close dialog')
    await page.locator('dialog').waitFor({ state: 'hidden' })
    stage = 'readonly_fence'
    await click('Message from Taylor', 'context')
    const beforeReadOnly = await snapshot()
    const oldEdit = control(beforeReadOnly, 'Edit message')
    const oldReaction = control(beforeReadOnly, 'Remove 👍 reaction')
    await page.getByRole('button', { name: 'Make Taylor read only', exact: true }).click()
    const countOnly = row().getByText('👍 3', { exact: true })
    await countOnly.waitFor()
    assert.equal(await row().getByRole('button', { name: 'Remove 👍 reaction', exact: true }).count(), 0)
    const revoked = await execute('page_click', { ref: oldEdit.ref })
    assert.notEqual(revoked.status, 'dispatched', JSON.stringify(revoked))
    const staleReaction = await execute('page_click', { ref: oldReaction.ref })
    assert.notEqual(staleReaction.status, 'dispatched', JSON.stringify(staleReaction))
    await countOnly.click()
    assert.equal((await counts()).reaction, beforeReaction + 1)
    await click('Message from Taylor', 'context')
    inventory = await snapshot()
    assert.equal(inventory.value.controls.some((item) => item.name === 'Edit message'), false)
    assert.equal(inventory.value.controls.some((item) => item.name === 'Reply in thread'), false)
    assert.equal(inventory.value.controls.some((item) => item.name === 'Add emoji reaction'), false)
    assert.ok(control(inventory, 'Copy message'))
    await row().focus()
    await page.keyboard.press('T')
    assert.deepEqual(await counts(), { edit: 1, remove: 0, reply: 1, reaction: 1, commentEdit: 1, resolve: 1 })
    await screenshot('readonly')
    await page.getByRole('button', { name: 'Allow editing', exact: true }).click()
    await row().getByRole('button', { name: 'Remove 👍 reaction', exact: true }).click()
    await row().getByRole('button', { name: 'Add 👍 reaction', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Make Taylor read only', exact: true }).click()
    await row().getByText('👍 2', { exact: true }).waitFor()
    assert.equal(await row().getByRole('button', { name: 'Add 👍 reaction', exact: true }).count(), 0)
    assert.equal((await counts()).reaction, beforeReaction + 2)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  } catch (error) {
    await screenshot('failure').catch(() => undefined)
    const diagnostics = { width, stage, failure: error.message.slice(0, 1500), errors }
    await writeFile(resolve(directory, `message-actions-diagnostics-${width}.json`), JSON.stringify(diagnostics, null, 2))
      .catch(() => undefined)
    console.error(`Message action fixture failed: ${JSON.stringify(diagnostics)}`)
    throw error
  } finally { await context.close() }
}
