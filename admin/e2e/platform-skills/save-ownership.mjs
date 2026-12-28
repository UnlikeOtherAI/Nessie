import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'

/** Delayed real-route writes never retire newer text or a replacement editor. */
export const verifySkillSaveOwnership = async ({ page, state, action, shoot }) => {
  const current = page.locator('[data-phone-navigation-layer="current"]')
  const title = current.getByLabel('Document title', { exact: true })
  const save = current.getByRole('button', { name: 'Save version', exact: true })
  const waitFor = async (condition) => {
    const deadline = Date.now() + 20_000
    while (!await condition()) {
      assert(Date.now() < deadline, 'Delayed skill write settles')
      await setTimeout(25)
    }
  }
  const hold = () => { state.holdPageWrite = true; state.heldPageWrite = false }
  const release = () => { state.holdPageWrite = false; state.releasePageWrite?.() }
  try {
    await action('New document')
    await title.fill('Submitted skill')
    await page.getByLabel('Markdown source', { exact: true }).fill('# Skill\n\nOriginal words.')
    hold()
    await action('Save version')
    await waitFor(() => state.heldPageWrite)
    await title.fill('Newer skill words')
    release()
    await waitFor(() => save.isEnabled())
    assert.equal(await title.inputValue(), 'Newer skill words')
    await shoot('late-create-newer-words')
    const created = state.pages.find((item) => item.title === 'Submitted skill.md')
    assert(created)
    const creates = () => state.calls.filter((call) => call.method === 'POST' && /\/pages$/.test(call.path)).length
    const createCount = creates()
    await action('Save version')
    await title.waitFor({ state: 'hidden' })
    await action('Edit')
    assert.equal(await title.inputValue(), 'Newer skill words.md')
    assert.equal(creates(), createCount, 'Explicit newer save updates the known creation')
    const patch = state.calls.filter((call) => call.method === 'PATCH').at(-1)
    assert.equal(patch.path.endsWith(`/pages/${created.id}`), true)
    assert.equal(patch.body.revision, 1, 'Acknowledged revision is used for CAS')

    await title.fill('Submitted existing skill')
    hold()
    await action('Save version')
    await waitFor(() => state.heldPageWrite)
    await title.fill('Newer existing skill words')
    release()
    await waitFor(() => save.isEnabled())
    assert.equal(await title.inputValue(), 'Newer existing skill words')
    await shoot('late-edit-newer-words')
    await action('Save version')
    await title.waitFor({ state: 'hidden' })
    await action('Edit')
    await title.fill('Submitted before cancel')
    hold()
    await action('Save version')
    await waitFor(() => state.heldPageWrite)
    await action('Cancel')
    await title.waitFor({ state: 'hidden' })
    await action('Edit')
    await title.fill('Replacement skill editor words')
    release()
    // The late write belongs to the cancelled editor. Its successor must
    // review the new server revision before replacing it.
    const reload = current.getByRole('button', { name: 'Reload latest', exact: true })
    await reload.waitFor()
    assert.equal(await save.count(), 0)
    assert.equal(await title.inputValue(), 'Replacement skill editor words')
    await action('Cancel')
    await title.waitFor({ state: 'hidden' })
    await action('Edit')
    assert.equal(await title.inputValue(), 'Replacement skill editor words', 'Replacement draft stays durable')
    await reload.waitFor()
    await shoot('late-edit-reopened-editor')
    await action('Reload latest')
    assert.equal(await title.inputValue(), 'Submitted before cancel.md')
    await current.getByText('Your edits before reloading', { exact: true }).click()
    await current.locator('pre').filter({ hasText: 'Replacement skill editor words' }).waitFor()
    await title.fill('Replacement skill editor words')
    await action('Save version')
    await title.waitFor({ state: 'hidden' })
    await action('Edit')
    assert.equal(await title.inputValue(), 'Replacement skill editor words.md', 'Ordinary success retires the saved draft')
    await action('Cancel')
  } finally { release() }
}
