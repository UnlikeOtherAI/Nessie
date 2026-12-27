import assert from 'node:assert/strict'

/** A saved "new-1" step and the editor's next row used to share a React key. */
export const checkRepeatedStep = async (page, template, copy) => {
  assert.equal(template.steps[0].key, 'new-1')
  await page.getByRole('button', { name: copy('templates.edit') }).click()
  const dialog = page.getByRole('dialog', { name: copy('editor.editTitle') })
  const row = number => dialog.getByRole('group', { name: copy('editor.step', { number }), exact: true })
  const original = await row(1).getByRole('textbox').first().elementHandle()
  await dialog.getByRole('button', { name: copy('editor.addStep') }).click()
  await row(2).getByRole('button', { name: copy('editor.moveStepUp', { number: 2 }) }).click()
  assert.ok(await row(2).getByRole('textbox').first().evaluate((field, before) => field === before, original),
    'moving the blank step preserves the original input and its editing state')
  await original.dispose()
  const first = row(1).getByRole('textbox')
  await first.nth(0).fill(template.steps[0].title)
  await first.nth(1).fill(template.steps[0].instructions)
  await first.nth(1).blur()
  await page.waitForFunction(({ id, version }) =>
    window.__todoFixture.snapshot().templates.find(t => t.id === id)?.version === version + 1, template)
  await dialog.getByRole('button', { name: copy('editor.close') }).click()
  const saved = await page.evaluate(id => window.__todoFixture.snapshot().templates.find(t => t.id === id), template.id)
  assert.deepEqual(saved.steps, [{ ...template.steps[0], key: 'new-1-2' }, template.steps[0]])
}
