// The team's shifts: a week of rows by person, crew, project, place and
// vehicle, what the plan warns about, drafts published, a shift added from the
// board and moved by hand, a week copied, and one shift opened in full.
import assert from 'node:assert/strict'
import { centre, drag, en, say, until } from './browser.mjs'
import { checkPartialCopy } from './copy-week.mjs'
import { checkEmptyShifts } from './empty-shifts.mjs'
import { checkLinkedJourneys } from './linked-journeys.mjs'
import { checkRemovalScope, openRemoval } from './removal.mjs'
import { at, call, DAY, dayAfter, MONDAY } from './seed.mjs'

export const shifts = async ({ check, kit, prisma, session, world }) => {
  const { people, events, crews } = world
  const { close, page } = await kit.open({ token: session.token, width: 1280 })
  const row = (name) => page.locator('.cal-board-row', { has: page.locator('.cal-who-name', { hasText: name }) })
  const cell = (name, day) => row(name).locator('.cal-board-cell').nth(day)
  const by = (name) => page.getByRole('radiogroup', { name: en.rows.label }).getByRole('radio', { name, exact: true }).click()
  const view = (name) => page.getByRole('radiogroup', { name: en.view.label }).getByRole('radio', { name, exact: true }).click()
  const stored = (id) => prisma.nessieCalendarEvent.findUnique({ where: { id } })
  const bells = (userId) => prisma.userAlert.findMany({ where: { userId, kind: 'calendar_shift' }, orderBy: { createdAt: 'desc' } })

  await checkEmptyShifts(page, kit, ['day', 'week', 'month', 'list'])
  check('1280 px: an empty plan starts a shift on the chosen day or the first day of the displayed week')
  await checkLinkedJourneys(page, kit, world)
  await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
  await page.locator('.cal-board .cal-shift').first().waitFor()
  assert.equal(await page.locator('.cal-board-row').count(), 1 + 1 + 7, 'the days, what needs people, and a row for each person')
  assert.ok(await row(en.rows.open).getByText('Unload the oven').isVisible(), 'a shift with nobody on it is in the first row')
  assert.ok(await cell('Tom Barker', 0).getByText('Install the kitchen').isVisible())
  assert.ok(await cell('Nina Shaw', 2).getByText('Install the kitchen').isVisible(), 'the repeat reaches Wednesday')
  assert.equal(await cell('Tom Barker', 3).locator('.cal-shift[data-draft]').count(), 1, 'a draft is drawn as one')
  await kit.fits(page, 'the board')
  // Each row is a grid of its own, and still every day is one straight column down the board.
  const lefts = await page.locator('.cal-board-row:not(.cal-board-head)').evaluateAll((rows) => rows.map((each) =>
    [...each.querySelectorAll('.cal-board-cell')].map((item) => Math.round(item.getBoundingClientRect().left)).join()))
  assert.equal(new Set(lefts).size, 1, 'the days line up from row to row')
  await kit.shot(page, '1280-shifts-people')
  check('1280 px: the week of shifts has a row for each person and one for what still needs people')

  // What the plan warns about, each as a sentence that opens its shift.
  const checksButton = page.locator('.cal-planbar-checks')
  await checksButton.click()
  const list = page.locator('.cal-checks')
  await list.first().waitFor()
  const said = await list.locator('.cal-check').allTextContents()
  for (const [what, words] of [
    ['a double booking', 'Nina Shaw: also on'], ['somebody who said no', "Lena Fischer: said they can't."],
    ['too little rest', 'Priya Nair: only 7 h of rest'], ['a place short', '1 more person needed.'],
  ]) assert.ok(said.some((line) => line.includes(words)), `${what} is said: ${JSON.stringify(said)}`)
  await kit.shot(page, '1280-shifts-checks')
  check('1280 px: double bookings, declines, short rest and open places are listed')

  // Each is a way to its shift, whose own page names what it clashes with, a day earlier here, and leads there.
  const tired = page.locator('.cal-checks').getByRole('link', { name: 'Priya Nair: only 7 h of rest since “Seal the floor” at 23:00.' })
  await tired.click()
  await page.waitForURL(new RegExp(`/calendar/events/${events.early.id}`, 'u'))
  await page.locator('.cal-facts').waitFor()
  await tired.click()
  await page.waitForURL(new RegExp(`/calendar/events/${events.late.id}`, 'u'))
  await page.getByRole('heading', { name: 'Seal the floor' }).first().waitFor()
  check('1280 px: a warning opens its shift, and there the shift it clashes with')
  await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
  await page.locator('.cal-board .cal-shift').first().waitFor()

  // The same week by crew, project, place and vehicle.
  await by(en.rows.by.crew)
  await row('Installers north').waitFor()
  assert.ok(await cell('Installers south', 1).getByText('Remove the old kitchen').isVisible())
  await kit.shot(page, '1280-shifts-crews')
  await by(en.rows.by.project)
  await row('Hillside School labs').waitFor()
  await kit.shot(page, '1280-shifts-projects')
  await by(en.rows.by.place)
  await row('Harbour Street 14').waitFor()
  await by(en.rows.by.bookable)
  await cell('White van', 0).getByText('Install the kitchen').waitFor()
  await kit.shot(page, '1280-shifts-vehicles')
  await page.waitForURL((url) => url.searchParams.get('by') === 'bookable')
  await by(en.rows.by.person)
  check('1280 px: the same week by crew, project, place and vehicle, kept in the address')

  // Publishing: until now nobody was told of the drafts; afterwards each person hears once.
  assert.equal((await bells(people.jack.id)).length, 0)
  await page.getByRole('button', { name: say(en.publish.publish_other, { count: 3 }), exact: true }).click()
  await until('publishing', () => stored(events.worktop.id), (event) => event.draft === false)
  await page.locator('.cal-planbar-drafts').waitFor({ state: 'detached' })
  assert.equal((await until('Jack’s bell', () => bells(people.jack.id), (rows) => rows.length > 0)).length, 1)
  assert.equal((await bells(people.nina.id)).filter((bell) => bell.readAt === null).length >= 1, true)
  check('1280 px: three drafts are published together, and each person on them is told')

  // A shift from an empty cell knows its person and its day; the crew fills in the rest.
  await cell('Jack Reid', 4).hover()
  await cell('Jack Reid', 4).locator('.cal-board-add').click()
  const dialog = page.getByRole('dialog', { name: en.new.shift })
  await dialog.waitFor()
  assert.equal(await dialog.locator('input[type="date"]').first().inputValue(), DAY.fri)
  await dialog.locator('#cal-event-title').fill('Paint the hall')
  assert.ok(await dialog.getByText('Jack Reid').first().isVisible(), 'the person of the row is on it')
  await dialog.locator('#cal-event-crew').selectOption({ label: 'Installers south' })
  await dialog.getByText('Omar Haddad').first().waitFor()
  await dialog.locator('.cal-check').first().waitFor()
  assert.ok((await dialog.locator('.cal-check').allTextContents()).some((line) => line.includes('Omar Haddad: also on')), 'a clash is said while planning')
  await dialog.getByRole('button', { name: en.extra.travel }).click()
  await kit.shot(page, '1280-new-shift')
  await dialog.locator('#cal-event-crew').selectOption('')
  // Enter in the title takes the draft action. Publishing needs a deliberate choice.
  await dialog.locator('#cal-event-title').press('Enter')
  await dialog.waitFor({ state: 'detached' })
  const paint = await until('the new shift', () => prisma.nessieCalendarEvent.findFirst({ where: { teamId: session.teamId, title: 'Paint the hall' } }))
  assert.deepEqual([paint.kind, paint.draft, paint.startsAt.toISOString()], ['shift', true, at(DAY.fri, '08:00')])
  assert.deepEqual([paint.attendeeUserIds, paint.leadUserId, paint.bookableIds], [[people.jack.id], null, []],
    'without a crew only the person of the row is left')
  check('1280 px: a shift added from a cell knows its person and day, and says what it clashes with before it is saved')

  // Moved by hand: from one person and day to another. It leaves the first and joins the second.
  const card = cell('Priya Nair', 2).locator('.cal-shift', { hasText: 'Take the delivery' })
  await card.scrollIntoViewIfNeeded()
  const target = await centre(cell('Jack Reid', 2))
  const source = await centre(card)
  await drag(page, source, { x: target.box.x + target.box.width / 2, y: target.box.y + target.box.height / 2 })
  await until('the move to Jack', () => stored(events.early.id), (event) =>
    event.attendeeUserIds.includes(people.jack.id) && !event.attendeeUserIds.includes(people.priya.id))
  await cell('Jack Reid', 2).getByText('Take the delivery').waitFor()
  check('1280 px: a shift dragged to another row changes hands')

  // Work nobody was named on, with no number of people asked for, has a row until somebody is.
  const { data: yard } = await call(session.token, 'POST', '/api/v1/comms/calendars/schedule/events', {
    kind: 'shift', title: 'Sweep the yard', start: at(DAY.thu, '13:00'), end: at(DAY.thu, '15:00'),
  })
  await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
  const left = cell(en.rows.none.person, 3).locator('.cal-shift', { hasText: 'Sweep the yard' })
  await left.waitFor()
  await kit.shot(page, '1280-shifts-nobody')
  // Onto the row below it, the planner's own: the board scrolls, and both ends of a drag have to be in sight.
  const free = await centre(cell('You', 1))
  await drag(page, await centre(left), { x: free.x, y: free.y })
  await until('somebody for the yard', () => stored(yard.id), (event) => event.attendeeUserIds.length === 1
    && event.startsAt.toISOString() === at(DAY.tue, '13:00'))
  await row(en.rows.none.person).waitFor({ state: 'detached' })
  await call(session.token, 'DELETE', `/api/v1/comms/calendars/events/${yard.id}`)
  await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
  await page.locator('.cal-board .cal-shift').first().waitFor()
  check('1280 px: a shift with nobody on it is on the board until somebody is given it')

  // One day of it, by the hour; the month; the list.
  await view(en.view.day)
  await page.locator('.cal-daytime').waitFor()
  await kit.fits(page, 'the day of shifts')
  await kit.shot(page, '1280-shifts-day')
  await view(en.view.month)
  await page.locator('.cal-month').waitFor()
  await kit.shot(page, '1280-shifts-month')
  await view(en.view.list)
  await page.locator('.cal-list').waitFor()
  await kit.shot(page, '1280-shifts-list')
  await view(en.view.week)
  check('1280 px: one day by the hour, the month and the list show the same shifts')

  // The week again, in the two weeks after it, as drafts.
  await checkPartialCopy(page)
  await page.getByRole('button', { name: en.moreActions, exact: true }).last().click()
  await page.getByRole('menuitem', { name: en.copy.open }).click()
  const copying = page.getByRole('dialog')
  await copying.getByRole('checkbox').nth(1).check()
  await kit.shot(page, '1280-copy-week')
  await copying.getByRole('button', { name: say(en.copy.copy_other, { count: 2 }) }).click()
  await copying.waitFor({ state: 'detached' })
  const next = await prisma.nessieCalendarEvent.findMany({ where: { teamId: session.teamId, kind: 'shift',
    startsAt: { gte: new Date(at(dayAfter(MONDAY, 7), '00:00')), lt: new Date(at(dayAfter(MONDAY, 21), '00:00')) } } })
  assert.ok(next.length >= 20 && next.every((event) => event.draft), 'the copies are drafts')
  await page.waitForFunction((day) => new URL(location.href).searchParams.get('day') === day, dayAfter(MONDAY, 7))
  await page.locator('.cal-shift[data-draft]').first().waitFor()
  check('1280 px: a week is copied to the two after it as drafts, and the first of them is on screen')

  // One shift, whole: people and their answers, place and the way in, project, ticket, van, travel, repeat.
  await kit.goto(page, `/calendar/events/${events.install.id}`)
  const facts = page.locator('.cal-facts')
  await facts.waitFor()
  for (const words of ['Tom Barker', 'Nina Shaw', en.standing.accepted, 'Harbour Street 14', 'Gate code 4471', 'Installers north',
    'Harbour Street kitchen', 'Install the base units', 'White van', 'LN26 KXA', 'Core drill', '35 min', '24 km', 'Base units first', '1 of 3']) {
    assert.ok(await facts.getByText(words).first().isVisible(), `${words} is on the shift's page`)
  }
  await kit.shot(page, '1280-shift')
  await kit.shot(page, '1280-shift-whole', true)
  const links = await facts.locator('a[href^="/"]').evaluateAll((all) => all.map((link) => link.getAttribute('href')))
  for (const start of ['/projects/', '/calendar/places/', '/calendar/crews/', '/calendar/bookables/', '/calendar/events/', '/calendar?tab=team']) {
    assert.ok(links.some((href) => href.startsWith(start)), `a way on to ${start}`)
  }
  check('1280 px: a shift says everything it is linked to, and each is a way on')
  await checkRemovalScope(page, events.install.id)
  check('1280 px: cancelling a wider removal resets the next confirmation to one shift')

  // Changing it: the whole repeat moves, its journeys with it, and the people on it are told.
  const change = page.getByRole('button', { name: en.edit.edit, exact: true })
  await change.click()
  const editing = page.getByRole('dialog', { name: en.edit.shift })
  await editing.waitFor()
  await editing.getByRole('radio', { name: en.scope.all }).click()
  await editing.getByLabel(en.field.startTime).fill('09:00')
  await kit.shot(page, '1280-change-shift')
  await editing.getByRole('button', { name: en.save.save, exact: true }).click()
  await editing.waitFor({ state: 'detached' })
  const moved = await prisma.nessieCalendarEvent.findMany({ where: { seriesId: (await stored(events.install.id)).seriesId, kind: 'shift' }, orderBy: { startsAt: 'asc' } })
  assert.deepEqual(moved.map((event) => event.startsAt.toISOString()), [DAY.mon, DAY.tue, DAY.wed].map((day) => at(day, '09:00')))
  const there = await prisma.nessieCalendarEvent.findFirst({ where: { shiftId: events.install.id, leg: 'there' } })
  assert.equal(there.endsAt.toISOString(), at(DAY.mon, '09:00'), 'the way there still ends when the shift starts')
  assert.equal((await bells(people.tom.id))[0].metadata.reason, 'changed')
  check('1280 px: a whole repeat is moved at once, its journeys with it, and its people are told')

  // Removing asks first, and says who is told.
  await kit.goto(page, `/calendar/events/${events.late.id}`)
  await page.locator('.cal-facts').waitFor()
  const asking = await openRemoval(page)
  await asking.getByRole('heading', { name: say(en.edit.removeAsk, { title: 'Seal the floor' }) }).waitFor()
  await asking.getByText(en.edit.removeTold).waitFor()
  await asking.getByRole('button', { name: en.edit.remove, exact: true }).click()
  await until('the removal', () => stored(events.late.id), (event) => event === null)
  await page.waitForURL(/\/calendar\?tab=shifts/u)
  assert.equal((await bells(people.priya.id))[0].metadata.reason, 'removed')
  check('1280 px: a shift is removed after a question, and the person on it is told')
  await close()

  assert.equal((await call(people.tom.token, 'GET', `/api/v1/comms/calendar/linked?crew=${crews.north.id}`)).status, 200)
}
