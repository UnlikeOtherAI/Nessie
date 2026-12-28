import assert from 'node:assert/strict'
import { en } from './browser.mjs'
import { dayAfter, MONDAY } from './seed.mjs'

/** The fixture's shifts start next week. Start from an empty Thursday well before that plan. */
export const checkEmptyShifts = async (page, kit, views) => {
  const monday = dayAfter(MONDAY, -70)
  const chosen = dayAfter(monday, 3)
  for (const view of views) {
    await kit.goto(page, `/calendar?tab=shifts&view=${view}&day=${chosen}`)
    const empty = page.locator('.admin-empty-state').filter({ hasText: en.shifts.none })
    await empty.getByRole('button', { name: en.new.shift, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: en.new.shift, exact: true })
    const dates = dialog.locator('.cal-form-when input[type="date"]')
    const expected = view === 'week' ? monday : chosen
    assert.equal(await dates.first().inputValue(), expected, view + ' starts in the displayed range')
    assert.equal(await dates.last().inputValue(), expected)
    assert.equal(await dialog.locator('#cal-event-start-time').inputValue(), '08:00')
    assert.equal(await dialog.locator('#cal-event-end-time').inputValue(), '16:00')
    await dialog.getByRole('button', { name: en.cancel, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.equal(new URL(page.url()).searchParams.get('day'), chosen)
  }
}
