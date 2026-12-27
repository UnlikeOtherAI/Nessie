import assert from 'node:assert/strict'
import { en } from './browser.mjs'
import { at, DAY } from './seed.mjs'

/** A shift's journeys have one editable end. No edit here may publish the shift. */
export const checkLinkedJourneys = async (page, kit, world) => {
  const pattern = '**/api/v1/comms/calendars/events/**'
  const patches = []
  const intercept = async route => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    patches.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Refused edit' } } })
  }
  const edit = async name => {
    const action = page.getByRole('button', { name: en.edit.edit, exact: true })
    if (!await action.isVisible()) await page.getByRole('button', { name: /more/iu }).last().click()
    await action.or(page.getByRole('menuitem', { name: en.edit.edit, exact: true })).first().click()
    const dialog = page.getByRole('dialog', { name })
    await dialog.waitFor()
    return dialog
  }
  const cancel = async dialog => {
    await dialog.getByRole('button', { name: en.cancel, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  const shiftPath = `/calendar/events/${world.events.worktop.id}`
  const facts = page.locator('.cal-facts')
  await page.route(pattern, intercept)
  try {
    await kit.goto(page, shiftPath)
    await facts.waitFor()
    for (const leg of ['there', 'back']) {
      const there = leg === 'there'
      await facts.getByRole('link').filter({ hasText: en.travel[leg] }).click()
      await page.getByText(en.draftJourneyNote, { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: en.publish.publish_one, exact: true }).count(), 0)
      const dialog = await edit(en.edit.journey)
      assert.equal(await dialog.locator('#cal-event-title, #cal-event-notes, #cal-event-calendar').count(), 0)
      assert.equal(await dialog.getByRole('button', { name: en.extra.notes }).count(), 0)
      assert.equal(await dialog.getByLabel(there ? en.field.endTime : en.field.startTime).count(), 0)
      assert.equal(await dialog.locator(there ? '#cal-event-to' : '#cal-event-from').count(), 0)
      await dialog.locator(there ? '#cal-event-from' : '#cal-event-to').waitFor()
      const time = dialog.getByLabel(there ? en.field.startTime : en.field.endTime)
      const save = dialog.getByRole('button', { name: en.save.save, exact: true })
      await time.fill(there ? '08:15' : '11:45')
      await save.click()
      await dialog.getByText(en.problem.time, { exact: true }).waitFor()
      assert.equal(patches.length, there ? 0 : 1)
      await time.fill(there ? '07:15' : '12:45')
      await dialog.locator('#cal-event-lead').selectOption(world.people.tom.id)
      await dialog.locator('#cal-event-km').fill('28')
      await save.click()
      await dialog.getByText(en.problem.failed, { exact: true }).waitFor()
      assert.deepEqual(patches.at(-1), {
        start: at(DAY.thu, there ? '07:15' : '12:00'), end: at(DAY.thu, there ? '08:00' : '12:45'),
        distanceKm: 28, leadUserId: world.people.tom.id, scope: 'one',
      })
      await cancel(dialog)
      await facts.locator(`a[href="${shiftPath}"]`).click()
      await page.getByText(en.draftNote, { exact: true }).waitFor()
    }
    const dialog = await edit(en.edit.shift)
    await dialog.getByRole('button', { name: en.save.publish, exact: true }).waitFor()
    const title = dialog.locator('#cal-event-title')
    await title.fill('Revised worktop')
    await title.press('Enter')
    await dialog.getByText(en.problem.failed, { exact: true }).waitFor()
    assert.equal(patches.length, 3)
    assert.deepEqual(patches[2], { title: 'Revised worktop', scope: 'one' })
    await cancel(dialog)
  } finally {
    await page.unroute(pattern, intercept)
  }
}
