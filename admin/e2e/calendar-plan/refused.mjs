// What a planner sees when the server refuses to save: every control says so
// beside itself, once, and keeps what was typed. A refused drag puts the thing
// back and a message in the corner names it.
import assert from 'node:assert/strict'
import { centre, drag, en, say } from './browser.mjs'
import { DAY, MONDAY } from './seed.mjs'

const WRITES = /\/api\/v1\/comms\/calendars?\//u

export const refused = async ({ check, kit, prisma, session, world }) => {
  const { close, context, page } = await kit.open({ token: session.token, width: 1280 })
  let refusing = true
  await context.route(WRITES, (route) => (refusing && route.request().method() !== 'GET'
    ? route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'refused by the journey' } } }) : route.fallback()))
  const toasts = page.locator('.card-viewport')
  /** Said beside what was pressed, and not in the corner as well. */
  const beside = async (scope, what) => {
    await scope.getByRole('alert').getByText(en.problem.failed).waitFor()
    await page.waitForTimeout(100)
    assert.equal(await toasts.getByText(en.problem.failed).count(), 0, `${what}: said once`)
  }
  /** In the corner, naming what went back. */
  const corner = async (title) => {
    const toast = toasts.getByRole('status').filter({ hasText: title })
    await toast.getByText(en.problem.failed).waitFor()
    assert.equal(await toasts.getByText(en.problem.failed).count(), 1, `${title}: said once`)
  }
  const press = (scope, name) => scope.getByRole('button', { name, exact: true }).click()

  // Her own days: an answer, and an event dragged two hours down.
  await kit.goto(page, `/calendar?day=${MONDAY}`)
  const ask = page.locator('.cal-todo[data-ask]', { hasText: 'Hand over to the customer' })
  await press(ask, en.answer.accept)
  await beside(ask, 'an answer in the list')
  const supplier = page.locator('.cal-block', { hasText: 'Worktop supplier' })
  const { box } = await centre(supplier)
  const across = box.x + box.width / 2
  await drag(page, { x: across, y: box.y + 10 }, { x: across, y: box.y + 10 + box.height * 2 })
  await corner('Worktop supplier')
  await page.waitForFunction(([title, top]) => [...document.querySelectorAll('.cal-block')]
    .some((block) => block.textContent.includes(title) && Math.abs(block.getBoundingClientRect().top - top) < 2), ['Worktop supplier', box.y])
  await kit.shot(page, '1280-refused-mine')
  check('1280 px: an answer that did not save says so in its row, and a dragged event is back and named')

  // The team's shifts: publishing, and a shift dragged to somebody else.
  await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
  await page.locator('.cal-board .cal-shift').first().waitFor()
  await press(page, say(en.publish.publish_other, { count: 3 }))
  await beside(page.locator('.cal-planbar'), 'publishing')
  await kit.shot(page, '1280-refused-publish')
  const row = (name) => page.locator('.cal-board-row', { has: page.locator('.cal-who-name', { hasText: name }) })
  const card = row('Priya Nair').locator('.cal-shift', { hasText: 'Take the delivery' })
  // Both ends of a drag have to be in sight before either is measured.
  await card.scrollIntoViewIfNeeded()
  const target = await centre(row('Jack Reid').locator('.cal-board-cell').nth(2))
  const { x, y, width, height } = target.box
  await drag(page, await centre(card), { x: x + width / 2, y: y + height / 2 })
  await corner('Take the delivery')
  assert.ok(await card.isVisible(), 'the shift is still Priya’s')
  check('1280 px: publishing that did not save says so in the plan’s bar, and a dragged shift is back and named')

  // One shift: published, answered, declined and removed on its own page.
  await kit.goto(page, `/calendar/events/${world.events.worktop.id}`)
  await page.locator('.cal-facts').waitFor()
  await press(page, say(en.publish.publish_one, { count: 1 }))
  await beside(page.locator('.cal-event'), 'publishing one shift')
  await press(page, en.edit.remove)
  const removing = page.getByRole('dialog', { name: say(en.edit.removeAsk, { title: 'Fit the worktop' }) })
  await press(removing, en.edit.remove)
  await removing.getByRole('alert').getByText(en.problem.failed).waitFor()
  await kit.shot(page, '1280-refused-remove')
  await kit.goto(page, `/calendar/events/${world.events.walk.id}`)
  const bar = page.locator('.cal-standing-bar')
  await press(bar, en.answer.accept)
  await beside(bar, 'an answer on the shift')
  await kit.shot(page, '1280-refused-answer')
  await press(bar, en.answer.cannot)
  const why = page.getByRole('dialog', { name: en.answer.whyTitle })
  await why.getByLabel(en.answer.why).fill('At the dentist')
  assert.equal(await why.getByRole('alert').count(), 0, 'the dialog opens without the last refusal')
  await press(why, en.answer.cannot)
  await beside(why, 'declining')
  assert.equal(await why.getByLabel(en.answer.why).inputValue(), 'At the dentist', 'the reason is kept')
  check('1280 px: on a shift’s page publishing, answering, declining and removing each say they did not save')

  // Set up: a new place, who may plan, and a crew that is changed and removed.
  await kit.goto(page, '/calendar?tab=setup&part=places')
  await page.getByRole('button', { name: en.resource.new.places }).first().click()
  const adding = page.getByRole('dialog', { name: en.resource.new.places })
  await adding.getByLabel(en.resource.name).fill('Riverside flats')
  await press(adding, en.resource.add.places)
  await beside(adding, 'a new place')
  assert.equal(await adding.getByLabel(en.resource.name).inputValue(), 'Riverside flats', 'the name is kept')
  await kit.shot(page, '1280-refused-place')
  await kit.goto(page, '/calendar?tab=setup&part=calendars')
  const planners = page.locator('.cal-planners', { hasText: en.calendar.schedule })
  await planners.getByRole('radio', { name: en.planners.only }).click()
  await beside(planners, 'who may plan')
  await kit.shot(page, '1280-refused-planners')
  await kit.goto(page, `/calendar/places/${world.places.millSite.id}`)
  await page.getByLabel(en.field.notes).fill('Ring twice.')
  await page.getByLabel(en.field.notes).blur()
  const status = page.locator('.cal-resource-about').getByRole('alert')
  await status.waitFor()
  assert.equal(await toasts.getByRole('status').count(), 0, 'what saves as it is typed says so in its own line')
  await press(page, en.resource.remove.places)
  const asking = page.getByRole('dialog', { name: say(en.resource.removeAsk, { name: 'Mill Lane 3' }) })
  await press(asking, en.remove)
  await asking.getByRole('alert').getByText(en.problem.failed).waitFor()
  check('1280 px: under Set up adding, changing and removing each say they did not save, and keep what was typed')

  // Nothing got through; once the server takes it, the same press works and the message goes.
  assert.equal((await prisma.nessieCalendarEvent.findUnique({ where: { id: world.events.worktop.id } })).draft, true)
  await kit.goto(page, `/calendar?tab=shifts&day=${DAY.thu}`)
  const publish = page.getByRole('button', { name: say(en.publish.publish_other, { count: 3 }), exact: true })
  await publish.waitFor()
  const nextWeek = page.getByRole('button', { name: en.step.week.on, exact: true })
  const { promise: resumed, resolve: release } = Promise.withResolvers()
  await page.route('**/api/v1/comms/calendar/schedule?*', async route => {
    await resumed
    await route.fallback()
  }, { times: 1 })
  try {
    const held = page.waitForRequest('**/api/v1/comms/calendar/schedule?*')
    await nextWeek.click()
    await held
    assert.equal(await publish.count(), 0, 'the previous week cannot be published while the next one loads')
  } finally { release() }
  await press(page, en.step.week.back)
  await publish.click()
  await beside(page.locator('.cal-planbar'), 'publishing again')
  refusing = false
  await publish.click()
  await page.locator('.cal-planbar-drafts').waitFor({ state: 'detached' })
  assert.equal(await page.getByText(en.problem.failed).count(), 0, 'the message is gone')
  check('1280 px: pressed again when the server answers, it saves and the message goes')

  // Keep the place successfully, then refuse only the shift. A retry must reuse that place.
  await page.route('**/api/v1/comms/calendars/*/events', route => route.fulfill({
    status: 409, json: { error: { code: 'CONFLICT', message: 'refused by the journey' } },
  }), { times: 1 })
  await press(page, en.new.shift)
  const shift = page.getByRole('dialog', { name: en.new.shift })
  const title = 'Measure the workshop'
  const name = 'East workshop'
  await shift.locator('#cal-event-title').fill(title)
  await shift.locator('#cal-event-place-written').fill(name)
  await shift.getByRole('checkbox', { name: en.place.keep }).check()
  await press(shift, en.save.draft)
  await shift.getByRole('alert').filter({ hasText: en.problem.failed }).waitFor()
  assert.equal(await shift.locator('#cal-event-place option:checked').textContent(), name)
  const placeId = await shift.locator('#cal-event-place').inputValue()
  await press(shift, en.save.draft)
  await shift.waitFor({ state: 'detached' })
  const teamId = session.teamId
  assert.equal(await prisma.nessieCalendarPlace.count({ where: { teamId, name } }), 1)
  const saved = await prisma.nessieCalendarEvent.findFirstOrThrow({ where: { teamId, title } })
  assert.equal(saved.placeId, placeId)
  check('1280 px: a shift refused after its place was saved uses that same place on retry')
  await close()
}
