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
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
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
}
