import assert from 'node:assert/strict'
import { en, say } from './browser.mjs'

/** No real copies. A lost second answer must not repeat the confirmed first week. */
export const checkPartialCopy = async page => {
  const pattern = '**/api/v1/comms/calendar/schedule/copy'
  const attempts = []
  const release = Promise.withResolvers()
  const intercept = async route => {
    attempts.push(route.request().postDataJSON().onto)
    if (attempts.length === 1) return route.fulfill({ json: { data: { copied: 4 } } })
    if (attempts.length === 2) await release.promise
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Copy refused' } } })
  }
  await page.route(pattern, intercept)
  const dialog = page.getByRole('dialog').filter({ has: page.locator('.cal-weeks') })
  const week = index => dialog.getByRole('checkbox').nth(index)
  const open = async () => {
    await page.getByRole('button', { name: en.moreActions, exact: true }).last().click()
    await page.getByRole('menuitem', { name: en.copy.open }).click()
    await dialog.waitFor()
  }
  const close = async () => {
    await dialog.getByRole('button', { name: en.cancel, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  const warning = async index => {
    const label = await week(index).evaluate(input => input.labels[0].textContent)
    await dialog.getByRole('alert').filter({ hasText: say(en.copy.unconfirmed, { week: label }) }).waitFor()
  }
  try {
    await open()
    await week(1).check()
    await week(2).check()
    await dialog.getByRole('button', { name: say(en.copy.copy_other, { count: 3 }) }).click()
    await dialog.getByText(say(en.copy.done_other, { count: 4 }), { exact: true }).waitFor()
    assert.ok(await week(2).isDisabled())
    assert.ok(await dialog.getByRole('button', { name: en.cancel, exact: true }).isDisabled())
    release.resolve()
    await warning(1)
    assert.equal(await week(0).isChecked(), false)
    assert.ok(await week(0).isDisabled())
    await dialog.getByText(say(en.copy.done_other, { count: 4 }), { exact: true }).waitFor()
    assert.equal(await week(1).isChecked(), false)
    assert.ok(await week(1).isEnabled())
    assert.ok(await week(2).isChecked())
    await dialog.getByRole('button', { name: say(en.copy.copy_one, { count: 1 }) }).click()
    await warning(2)
    assert.equal(attempts.length, 3)
    assert.equal(new Set(attempts).size, 3)
    assert.ok(await dialog.getByRole('button', { name: say(en.copy.copy_other, { count: 0 }) }).isDisabled())
    await close()
    await open()
    assert.ok(await week(0).isChecked() && await week(0).isEnabled())
    assert.equal(await week(1).isChecked(), false)
    assert.equal(await dialog.getByRole('alert').count(), 0)
    await close()
  } finally {
    release.resolve()
    await page.unroute(pattern, intercept)
  }
}
