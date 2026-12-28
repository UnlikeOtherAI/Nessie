// On a phone: the planner's days and the team's shifts a day at a time, a
// shift added; then Tom, an installer who may not plan, with his day, his
// answer, starting and finishing. And the same pages on a tablet.
import assert from 'node:assert/strict'
import { catalog, en, until } from './browser.mjs'
import { checkRemovalScope } from './removal.mjs'
import { checkPartialCopy } from './copy-week.mjs'
import { checkEmptyShifts } from './empty-shifts.mjs'
import { checkLinkedJourneys } from './linked-journeys.mjs'
import { at, DAY, MONDAY, TODAY } from './seed.mjs'

const calendar = catalog('en-GB', 'teamCalendar')

export const phone = async ({ check, kit, prisma, session, world }) => {
  const { events, people } = world
  {
    const { close, page } = await kit.open({ token: session.token, width: 390 })
    const view = (name) => page.getByRole('radiogroup', { name: en.view.label }).getByRole('radio', { name, exact: true }).tap()
    await kit.goto(page, `/calendar?day=${MONDAY}`)
    await page.locator('.cal-block').first().waitFor()
    assert.equal(await page.locator('.cal-column').count(), 1, 'one day fits a phone')
    assert.equal(await page.locator('.cal-strip-day').count(), 7, 'and its week is a strip above it')
    await kit.fits(page, 'a day on a phone')
    await kit.pressable(page, '.cal-toolbar, .cal-strip, .cal-plan', 'the day on a phone')
    await kit.shot(page, '390-mine-day')
    await page.locator('.cal-strip-day').nth(2).tap()
    await page.locator('.cal-block', { hasText: 'Drive to Hillside School' }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('day'), DAY.wed)
    for (const [name, wanted] of [['week', '.cal-column'], ['month', '.cal-month'], ['list', '.cal-list']]) {
      await view(en.view[name])
      await page.locator(wanted).first().waitFor()
      await kit.fits(page, `the ${name} on a phone`)
      await kit.shot(page, `390-mine-${name}`)
      if (name !== 'week') continue
      // Seven days keep room for a title: they scroll sideways beside their hours, from the day that was chosen.
      await kit.pressable(page, '.cal-days-top', 'the headings of a week on a phone')
      const week = await page.locator('.cal-days').evaluate((days) => {
        const box = (item) => item.getBoundingClientRect()
        const hours = box(days.querySelector('.cal-hours'))
        const heads = [...days.querySelectorAll('.cal-day-head')].map(box)
        return {
          hours: hours.left - box(days).left,
          firstShown: heads.findIndex((head) => head.left >= hours.right - 2),
          narrowest: Math.min(...heads.map((head) => head.width)),
        }
      })
      assert.ok(week.narrowest >= 87 && Math.abs(week.hours) <= 2, `room for a title, and the hours stay: ${JSON.stringify(week)}`)
      assert.equal(week.firstShown, 2, 'it opens on Wednesday, the day that was pressed')
    }
    check('390 px: her day, week, month and list fit a phone, with a strip of days to press')

    await checkEmptyShifts(page, kit, ['day', 'month', 'list'])
    check('390 px: an empty day, month and list start a shift on the selected date')
    await checkLinkedJourneys(page, kit, world)
    await kit.goto(page, `/calendar?tab=shifts&view=week&day=${MONDAY}`)
    await page.locator('.cal-cards .cal-shift').first().waitFor()
    assert.equal(await page.locator('.cal-planbar-drafts').count(), 0, 'Monday cannot publish Thursday’s drafts')
    await page.getByRole('button', { name: en.step.day.on, exact: true }).tap()
    await page.waitForURL(url => url.searchParams.get('day') === DAY.tue)
    await page.getByRole('button', { name: en.step.day.back, exact: true }).tap()
    await page.waitForURL(url => url.searchParams.get('day') === MONDAY)
    check('390 px: a weekly Shifts link opens a day and the arrows move one day at a time')
    await kit.fits(page, 'shifts on a phone')
    await kit.pressable(page, '.cal-toolbar, .cal-planbar, .cal-cards', 'shifts on a phone')
    await kit.shot(page, '390-shifts-day')
    await checkPartialCopy(page)
    await view(en.view.list)
    await page.locator('.cal-list').waitFor()
    await kit.shot(page, '390-shifts-list')
    await view(en.view.month)
    await page.locator('.cal-month').waitFor()
    await kit.fits(page, 'the month of shifts on a phone')
    await kit.shot(page, '390-shifts-month')
    check('390 px: the shifts of a day are cards under each person; a list and a month fit too')

    await kit.goto(page, `/calendar?tab=shifts&day=${DAY.fri}`)
    await page.locator('.cal-cards .cal-shift').first().waitFor()
    await page.getByRole('button', { name: en.new.shift, exact: true }).first().tap()
    const dialog = page.getByRole('dialog', { name: en.new.shift })
    await dialog.waitFor()
    await dialog.locator('#cal-event-title').fill('Sweep the depot')
    await dialog.locator('input[type="date"]').first().fill(DAY.fri)
    await dialog.locator('#cal-event-place').selectOption({ label: 'Depot' })
    await kit.fits(page, 'a new shift on a phone')
    await kit.shot(page, '390-new-shift')
    await dialog.getByRole('button', { name: en.save.publish, exact: true }).tap()
    await dialog.waitFor({ state: 'detached' })
    await until('the shift from the phone', () => prisma.nessieCalendarEvent.findFirst({ where: { teamId: session.teamId, title: 'Sweep the depot' } }),
      (event) => event !== null && !event.draft)
    for (const part of ['own', 'calendars', 'crews', 'places', 'bookables']) {
      await kit.goto(page, `/calendar?tab=setup&part=${part}`)
      // Where the parts do not fit side by side, one button opens them as a list.
      await page.getByRole('radiogroup', { name: en.setup.label })
        .or(page.getByRole('button', { name: en.setup.label })).first().waitFor()
      await page.waitForTimeout(600)
      await kit.fits(page, `Set up, ${part}, on a phone`)
      const bar = await page.getByRole('heading', { level: 1, name: calendar.title }).evaluate((heading) => {
        const title = heading.getBoundingClientRect()
        const buttons = [...heading.closest('header').querySelectorAll('button')]
          .filter((button) => !button.closest('[aria-hidden="true"], [inert]')).map((button) => button.getBoundingClientRect())
        return { cut: heading.scrollWidth > heading.clientWidth + 1,
          covered: buttons.some((box) => box.width > 0 && box.left < title.right - 1 && box.right > title.left + 1) }
      })
      assert.deepEqual(bar, { covered: false, cut: false }, `Set up, ${part}: its title is whole, beside the buttons`)
      await kit.shot(page, `390-setup-${part}`)
    }
    await kit.goto(page, `/calendar/crews/${world.crews.north.id}`)
    await page.locator('.cal-planned').getByText('Install the kitchen').first().waitFor()
    await kit.fits(page, 'a crew on a phone')
    await kit.shot(page, '390-crew')
    check('390 px: a shift is planned and published from a phone, and Set up fits one')
    await kit.goto(page, `/calendar/events/${events.install.id}`)
    await page.locator('.cal-facts').waitFor()
    await checkRemovalScope(page, events.install.id)
    check('390 px: a cancelled series removal starts again with just one date selected')
    await close()
  }
  {
    // Only the planner plans from here on: Tom reads the week, and cannot change it.
    const calendar = await prisma.nessieCalendar.findFirst({ where: { teamId: session.teamId, schedule: true } })
    await prisma.nessieCalendar.update({ where: { id: calendar.id },
      data: { plannersOnly: true, plannerUserIds: [world.planner] } })
    const { close, page } = await kit.open({ token: people.tom.token, width: 390 })
    await kit.goto(page, `/calendar?day=${DAY.thu}`)
    await page.locator('.cal-block', { hasText: 'Hand over to the customer' }).waitFor()
    assert.equal(await page.getByText('Fit the worktop').count(), 0, 'a draft is not there for him')
    await page.locator('.cal-plan').scrollIntoViewIfNeeded()
    await kit.shot(page, '390-installer-day')
    await kit.goto(page, `/calendar?tab=shifts&day=${DAY.mon}`)
    await page.locator('.cal-cards .cal-shift').first().waitFor()
    assert.equal(await page.getByRole('button', { name: en.new.shift, exact: true }).count(), 0, 'who may not plan is not offered a new shift')
    assert.equal(await page.locator('.cal-planbar').count(), 0, 'nor drafts and warnings')
    await kit.shot(page, '390-installer-shifts')
    check('390 px: an installer sees the published week, and nothing that is not theirs to change')

    // Cannot do Tuesday, and says why. The planner sees it on the plan and in the bell.
    const tuesday = await prisma.nessieCalendarEvent.findFirst({ where: {
      seriesId: { not: null }, teamId: session.teamId,
      title: 'Install the kitchen', startsAt: new Date(at(DAY.tue, '08:00')) } })
    await kit.goto(page, `/calendar/events/${tuesday.id}`)
    const bar = page.locator('.cal-standing-bar')
    await bar.getByRole('button', { name: en.answer.cannot, exact: true }).waitFor()
    await kit.pressable(page, '.cal-standing-bar', 'the answer on a phone')
    await kit.fits(page, 'a shift on a phone')
    await kit.shot(page, '390-shift-ask')
    await bar.getByRole('button', { name: en.answer.cannot, exact: true }).tap()
    const why = page.getByRole('dialog', { name: en.answer.whyTitle })
    await why.getByLabel(en.answer.why).fill('School play')
    await kit.shot(page, '390-shift-decline')
    await why.getByRole('button', { name: en.answer.cannot }).tap()
    await until('the decline', () => prisma.nessieCalendarEventAnswer.findFirst({ where: { eventId: tuesday.id, userId: people.tom.id } }),
      (answer) => answer?.answer === 'declined' && answer.note === 'School play')
    await until('the planner’s bell', () => prisma.userAlert.findFirst({ where: { userId: world.planner, kind: 'calendar_shift', nessieCalendarEventId: tuesday.id } }))
    check('390 px: a shift is declined with a reason, and the planner is told')
    await close()
  }
  {
    // Today's shift is started and finished where it is read.
    const { close, page } = await kit.open({ token: session.token, width: 390 })
    await kit.goto(page, `/calendar/events/${events.today.id}`)
    const bar = page.locator('.cal-standing-bar')
    const press = (name) => bar.getByRole('button', { name, exact: true }).tap()
    await press(en.answer.accept)
    await press(en.answer.start)
    await bar.getByText(en.answer.is.started).waitFor()
    await kit.shot(page, '390-shift-started')
    await press(en.answer.finish)
    await bar.getByText(en.answer.is.finished).waitFor()
    const kept = await prisma.nessieCalendarEventAnswer.findFirst({ where: { eventId: events.today.id } })
    assert.ok(kept.startedAt && kept.finishedAt, 'when it started and finished is kept')
    await kit.goto(page, `/calendar?day=${TODAY}`)
    await page.locator('.cal-now').waitFor()
    await kit.shot(page, '390-today')
    check('390 px: a shift is accepted, started and finished, each kept with its time')
    await close()
  }
  {
    const { close, page } = await kit.open({ token: session.token, width: 820 })
    for (const [name, path, wanted] of [
      ['mine', `/calendar?day=${MONDAY}`, '.cal-block'], ['shifts', `/calendar?tab=shifts&day=${MONDAY}`, '.cal-shift'],
      ['shift', `/calendar/events/${events.install.id}`, '.cal-facts'], ['team', `/calendar?tab=team&day=${MONDAY}`, '.tcal-grid'],
    ]) {
      await kit.goto(page, path)
      await page.locator(wanted).first().waitFor()
      await kit.fits(page, `${name} on a tablet`)
      await kit.shot(page, `820-${name}`)
    }
    check('820 px: the same pages fit a tablet')
    await close()
  }
}
