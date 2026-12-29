import assert from 'node:assert/strict'

const reads = (page) => page.evaluate(() => {
  const { planReads, profileReads } = window.__modelTiersFixture
  return { planReads, profileReads }
})

/** Exercise the route, including its separate reads and real profile mutation. */
export async function checkProfileRecovery(open, viewport, writesOf) {
  const owner = await open('scenario=profiles')
  await owner.getByText('Only the people who run this Nessie manage model profiles.').waitFor()
  assert.deepEqual(await reads(owner), { planReads: 0, profileReads: 0 })
  assert.equal(await owner.getByRole('button', { name: 'New profile' }).count(), 0)
  await owner.close()

  // A successful plan response with choices: null and a failed GET both
  // leave the model list unavailable. Retry must keep the new profile draft.
  const state = viewport === 'desktop' ? 'nocatalogue' : 'offline'
  const page = await open(`scenario=profiles&superuser=1&refuse=once&state=${state}`)
  await page.getByRole('button', { name: 'New profile', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const name = dialog.getByRole('textbox', { name: /^Name\b/ })
  await name.fill('Research notes')
  await dialog.getByText('The model list could not be read', { exact: false }).waitFor()
  assert.equal(await dialog.getByRole('combobox').count(), 0)
  await dialog.getByRole('button', { name: 'Reload models', exact: true }).click()
  await dialog.getByRole('combobox', { name: /^Model\b/ }).waitFor()
  assert.equal(await name.inputValue(), 'Research notes')
  assert.deepEqual(await reads(page), { planReads: 2, profileReads: 1 })
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.deepEqual(await writesOf(page), [])

  // A refused toggle reverts. The retry must change the switch as well
  // as the table and the next edit must not silently offer the profile again.
  const edit = page.getByRole('button', { name: 'Edit Quick discovery', exact: true })
  await edit.click()
  const offer = dialog.getByRole('switch')
  assert.equal(await offer.isChecked(), true)
  await offer.click()
  const retry = dialog.getByRole('alert').getByRole('button', { name: 'Retry' })
  await retry.waitFor()
  assert.equal(await offer.isChecked(), true)
  await retry.click()
  await dialog.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  assert.equal(await offer.isChecked(), false)
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await name.fill('Discovery revised')
  // The table is behind a modal, so it is outside the accessibility tree.
  await page.locator('button[aria-label="Edit Discovery revised"]').waitFor({ state: 'attached' })
  assert.equal(await name.evaluate((field) => field === document.activeElement), true)
  await name.press('Enter')
  await dialog.locator('form').getByRole('button', { name: 'Close', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const revised = page.getByRole('button', { name: 'Edit Discovery revised', exact: true })
  await page.getByRole('row').filter({ has: revised, hasText: 'Hidden' }).waitFor()
  await revised.click()
  assert.equal(await offer.isChecked(), false)
  assert.equal(await name.inputValue(), 'Discovery revised')
  const writes = await writesOf(page)
  assert.equal(writes.length, 3)
  assert.deepEqual(writes[0], writes[1])
  assert.ok(writes.every(({ path, body }) =>
    path === '/api/v1/inference/routing-profiles/70000000-0000-4000-8000-000000000007' && body.enabled === false))
  assert.equal(writes[2].body.label, 'Discovery revised')
  await page.close()

  await checkIndependentFailures(open, state, viewport, writesOf)
}

/** Reading the list must never resubmit an edit. A save retry must not depend on that list. */
async function checkIndependentFailures(open, state, viewport, writesOf) {
  const page = await open(`scenario=profiles&superuser=1&refuse=once&state=${state}`)
  await page.getByRole('button', { name: 'Edit Quick discovery', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const note = dialog.getByRole('textbox', { name: /^When to use it/ })
  const reload = dialog.getByRole('button', { name: 'Reload models', exact: true })
  const retry = dialog.getByRole('button', { name: 'Retry', exact: true })
  await reload.waitFor()
  assert.equal(await retry.count(), 0)
  await note.fill('For a short survey')
  await note.blur()
  await retry.waitFor()
  assert.equal(await note.inputValue(), '')
  assert.equal(await reload.isVisible(), true)
  const refused = await writesOf(page)
  assert.equal(refused.length, 1)
  assert.equal(refused[0].body.guidance, 'For a short survey')

  const reloadModels = async () => {
    const before = await writesOf(page)
    await reload.click()
    await dialog.getByRole('combobox', { name: /^Model\b/ }).waitFor()
    assert.deepEqual(await writesOf(page), before)
  }
  const retrySave = async () => {
    const before = await reads(page)
    await retry.click()
    await dialog.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert.equal((await reads(page)).planReads, before.planReads)
    assert.deepEqual(await writesOf(page), [refused[0], refused[0]])
  }
  if (viewport === 'desktop') {
    await reloadModels()
    assert.equal(await note.inputValue(), '')
    await retrySave()
  } else {
    await retrySave()
    await reloadModels()
  }
  assert.equal(await note.inputValue(), 'For a short survey')
  assert.equal(await retry.count(), 0)
  assert.equal(await reload.count(), 0)
  await page.close()
}
