import assert from 'node:assert/strict'

/** The footer describes all unsaved ticket edits, even after a different field saves. */
export async function checkEditRecovery({ calls, context, open }) {
  const page = await open(context, 'scenario=details&editFailOnce=1')
  const dialog = page.getByRole('dialog', { name: 'Task details' })
  const title = dialog.getByRole('textbox', { name: 'Title' })
  const excerpt = dialog.getByRole('textbox', { name: 'Excerpt' })
  const retry = dialog.getByRole('alert').getByRole('button', { name: 'Retry', exact: true })
  const saved = dialog.getByText('Saved', { exact: true })
  const writes = async () => (await calls(page)).filter(row => row.method !== 'GET').map(row => row.body)
  const purpose = 'Keep this excerpt after another field saves.'
  const renamed = 'Measure the checkout delay'

  await excerpt.fill(purpose)
  await title.focus()
  await retry.waitFor()
  await title.blur()
  assert.equal(await retry.isVisible(), true, 'leaving an untouched title preserves Retry')
  assert.equal(await saved.count(), 0)
  assert.deepEqual(await writes(), [{ purpose }])

  await title.fill(renamed)
  await title.press('Enter')
  await page.waitForFunction(() => window.taskDialogCalls.some(row => row.method === 'PATCH' && row.body.title))
  await retry.waitFor()
  assert.deepEqual(await writes(), [{ purpose }, { title: renamed }])
  assert.equal(await excerpt.inputValue(), purpose)
  assert.equal(await saved.count(), 0, 'the title was saved but the excerpt is still outstanding')

  await retry.click()
  await saved.waitFor()
  assert.equal(await retry.count(), 0)
  assert.deepEqual(await writes(), [{ purpose }, { title: renamed }, { purpose }])
  await page.close()
}
