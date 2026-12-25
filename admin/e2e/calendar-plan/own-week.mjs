// The planner's own days: every view of them, a shift answered, a ticket given
// its time, a block moved by hand, and a connected day read by an assistant.
import assert from 'node:assert/strict'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { centre, drag, en, pageTools, say, until } from './browser.mjs'
import { at, call, DAY, dayAfter, MONDAY, TODAY } from './seed.mjs'

export const ownWeek = async ({ check, kit, prisma, session, world }) => {
  const { close, page } = await kit.open({ token: session.token, width: 1280 })
  const view = (name) => page.getByRole('radiogroup', { name: en.view.label }).getByRole('radio', { name, exact: true }).click()
  const block = (title) => page.locator('.cal-block', { hasText: title })

  await kit.goto(page, `/calendar?day=${MONDAY}`)
  await page.locator('.cal-days .cal-block').first().waitFor()
  assert.equal(await page.getByRole('tab').count(), 4, 'four parts')
  assert.equal(await page.getByRole('tab', { name: en.tab.mine }).getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('.cal-column').count(), 7, 'the week, a column for each day')
  for (const title of ['Worktop supplier', 'Plan next week', 'Drive to Hillside School', 'Write the quote', 'Hand over to the customer', 'Safety briefing']) {
    assert.ok(await block(title).first().isVisible(), `${title} is on the week`)
  }
  assert.ok(await page.locator('.cal-days-whole').getByText('Trade fair').isVisible(), 'a whole day sits above the hours')
  assert.equal(await page.getByText('Install the kitchen').count(), 0, "other people's shifts are not on her own week")
  await kit.fits(page, 'the week')
  await kit.shot(page, '1280-mine-week')
  check('1280 px: her week draws her events, blocks, journeys, shifts and whole days in one grid')

  // To plan: the shift waiting for an answer, then her tickets, late first. One due in three weeks waits.
  const plan = page.locator('.cal-plan')
  await plan.getByText('Hand over to the customer').waitFor()
  assert.ok(await plan.getByText('Order the worktops').isVisible(), 'the late ticket')
  assert.ok(await plan.getByText('Agree the new layout with the owners').isVisible())
  assert.equal(await plan.getByText('Write the quote for the second lab').count(), 0, 'a ticket with its time set aside is not waiting for one')
  const ask = plan.locator('.cal-todo[data-ask]', { hasText: 'Hand over to the customer' })
  await ask.getByRole('button', { name: en.answer.accept, exact: true }).click()
  await until('her answer', () => prisma.nessieCalendarEventAnswer.findFirst({ where: { eventId: world.events.walk.id, userId: world.planner } }),
    (row) => row?.answer === 'accepted')
  await ask.waitFor({ state: 'detached' })
  check('1280 px: a shift is answered where it is asked, and leaves the list')

  // A ticket gets its time: the next free hour is suggested, and the dialog says what it is for.
  await plan.getByRole('button', { name: say(en.plan.planTicket, { title: 'Order the worktops' }) }).click()
  const dialog = page.getByRole('dialog', { name: en.new.block })
  await dialog.waitFor()
  assert.equal(await dialog.locator('#cal-event-title').inputValue(), 'Order the worktops')
  assert.equal(await dialog.locator('#cal-event-project').inputValue(), world.projects.harbour.id, 'its project is filled in')
  await kit.shot(page, '1280-plan-ticket')
  await dialog.locator('#cal-event-form input[type="time"]').first().waitFor()
  await dialog.getByRole('button', { name: en.save.add, exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  const planned = await until('the ticket’s time', () => prisma.nessieCalendarEvent.findFirst({
    where: { taskId: world.projects.harbour.tickets[1].id } }))
  assert.equal(planned.kind, 'block')
  assert.ok(planned.startsAt >= new Date(at(TODAY, '00:00')), 'time ahead, not behind')
  await plan.getByText('Order the worktops').waitFor({ state: 'detached' })
  check('1280 px: a late ticket gets the next free hour and stops waiting')

  // Moved by hand: two hours later on the same day, kept by the server.
  const supplier = block('Worktop supplier')
  const { box } = await centre(supplier)
  const across = box.x + box.width / 2
  await drag(page, { x: across, y: box.y + 10 }, { x: across, y: box.y + 10 + box.height * 2 })
  await until('the move', () => prisma.nessieCalendarEvent.findUnique({ where: { id: world.events.supplier.id } }),
    (row) => row.startsAt.toISOString() === at(DAY.mon, '12:00') && row.endsAt.toISOString() === at(DAY.mon, '13:00'))
  check('1280 px: an event dragged two hours down is two hours later')

  // Every other view of the same days.
  await view(en.view.day)
  await page.waitForFunction(() => document.querySelectorAll('.cal-column').length === 1)
  await kit.shot(page, '1280-mine-day')
  await view(en.view.month)
  await page.locator('.cal-month').waitFor()
  await kit.fits(page, 'the month')
  await kit.shot(page, '1280-mine-month')
  assert.ok(await page.locator('.cal-month').getByText('Trade fair').first().isVisible())
  await view(en.view.list)
  await page.locator('.cal-list').waitFor()
  await kit.shot(page, '1280-mine-list')
  await page.waitForURL((url) => url.searchParams.get('view') === 'list')
  await view(en.view.week)
  await page.getByRole('button', { name: en.step.week.on, exact: true }).click()
  await page.waitForURL((url) => url.searchParams.get('day') === dayAfter(MONDAY, 7))
  await page.getByRole('button', { name: en.today, exact: true }).click()
  await page.locator('.cal-column[data-today] .cal-now').waitFor()
  await kit.shot(page, '1280-mine-this-week')
  check('1280 px: day, week, month and list show the same days, and Today comes back to now')

  // One press opens it in full, and Back returns to the same days.
  await kit.goto(page, `/calendar?day=${MONDAY}`)
  await block('Drive to Hillside School').click()
  await page.waitForURL(/\/calendar\/events\//u)
  await page.locator('.cal-facts').getByText('Depot').first().waitFor()
  assert.ok(await page.locator('.cal-facts').getByText('31 km').isVisible())
  await page.goBack()
  await page.locator('.cal-column').first().waitFor()
  assert.equal(new URL(page.url()).searchParams.get('day'), MONDAY)
  check('1280 px: an entry opens in full and Back returns to the same week')

  // An assistant reads what is drawn, and opens the same dialog; it saves nothing itself.
  await page.locator('.cal-block').first().waitFor()
  await kit.still(page)
  const tools = await pageTools(page, REPO_ROOT)
  assert.deepEqual(tools.names, ['calendar_inspect', 'calendar_new', 'calendar_open', 'calendar_show'])
  const seen = await tools.run('calendar_inspect')
  assert.deepEqual([seen.status, seen.part, seen.view], ['observed', 'mine', 'week'], JSON.stringify(seen))
  assert.ok(seen.items.some((item) => item.title === 'Worktop supplier' && item.start === at(DAY.mon, '12:00')))
  const layout = seen.toPlan.find((ticket) => ticket.title === 'Agree the new layout with the owners')
  assert.ok(layout, 'tickets waiting for time are read too')
  assert.ok(!JSON.stringify(seen).includes(world.people.tom.id), 'people are named, never by user id')
  assert.equal((await tools.run('calendar_show', { view: 'day', day: DAY.wed })).status, 'dispatched')
  await page.waitForFunction(() => document.querySelectorAll('.cal-column').length === 1)
  const events = await prisma.nessieCalendarEvent.count({ where: { teamId: session.teamId } })
  await tools.run('calendar_inspect')
  const begun = await tools.run('calendar_new', { kind: 'event', start: at(DAY.wed, '16:00'), end: at(DAY.wed, '16:30'), title: 'Call the school' })
  assert.equal(begun.status, 'dispatched', JSON.stringify(begun))
  const filled = page.getByRole('dialog', { name: en.new.event })
  await filled.waitFor()
  assert.equal(await filled.locator('#cal-event-title').inputValue(), 'Call the school')
  await page.keyboard.press('Escape')
  await filled.waitFor({ state: 'detached' })
  assert.equal(await prisma.nessieCalendarEvent.count({ where: { teamId: session.teamId } }), events, 'an assistant adds nothing by itself')
  check("1280 px: an assistant's tools read the week, change what is shown and open the dialog, filled in")

  // Repeating events of her own, made in the dialog.
  await page.getByRole('button', { name: en.new.any, exact: true }).click()
  await filled.waitFor()
  await filled.locator('#cal-event-title').fill('Weekly review')
  await filled.getByRole('button', { name: en.extra.repeat }).click()
  await kit.shot(page, '1280-new-event-repeat')
  await page.keyboard.press('Escape')
  await close()

  const read = await call(session.token, 'GET', `/api/v1/comms/calendar/linked?task=${world.projects.harbour.tickets[1].id}`)
  assert.equal(read.data.events.length, 1, 'the ticket knows its time')
}
