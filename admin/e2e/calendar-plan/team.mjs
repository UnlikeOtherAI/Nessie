// The team's month: one square a day for each person, full as the day is,
// hatched while somebody is away, opened as a day; and the same month under a
// finger on a tablet and on a phone. A holiday is on the same days for a reader
// an ocean away.
import assert from 'node:assert/strict'
import { catalog, pageTools } from './browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { DAY, MONDAY } from './seed.mjs'

const words = catalog('en-GB', 'teamCalendar')
const daysIn = (day) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate()

export const team = async ({ check, kit, prisma, session, world }) => {
  const { people } = world
  const month = `/calendar?tab=team&view=month&day=${MONDAY}`
  const row = (page, name) => page.locator('.tcal-row', { has: page.getByRole('button', { name, exact: true }) })
  const square = (page, name, day) => row(page, name).locator(`[data-day="${day}"]`)
  {
    const { close, page } = await kit.open({ token: session.token, width: 1280 })
    await kit.goto(page, month)
    await row(page, 'Omar Haddad').waitFor()
    assert.equal(await page.locator('.tcal-month-date').count(), daysIn(MONDAY), 'every day of the month')
    assert.equal(await row(page, 'Omar Haddad').locator('.tcal-month-day').count(), daysIn(MONDAY))
    assert.match(await square(page, 'Omar Haddad', DAY.mon).getAttribute('aria-label'), /Omar Haddad, Monday.*Busy for.*Remove the old kitchen/u)
    assert.ok(await square(page, 'Omar Haddad', DAY.mon).locator('.tcal-month-fill').isVisible(), 'a taken day fills')
    assert.equal(await square(page, 'Jack Reid', DAY.mon).getAttribute('data-kind'), 'away', 'a holiday is hatched')
    assert.match(await square(page, 'Jack Reid', DAY.mon).getAttribute('aria-label'), new RegExp(words.away, 'u'))
    const calendar = page.locator('.tcal-calendar-row', { hasText: 'Team days' })
    assert.equal(await calendar.locator(`[data-day="${DAY.mon}"] .tcal-month-count`).innerText(), '2', 'two events that Monday')
    await kit.fits(page, 'the team\'s month')
    await kit.shot(page, '1280-team-month')
    const tools = await pageTools(page, REPO_ROOT)
    assert.equal((await tools.run('calendar_inspect')).view, 'month', 'an assistant reads the month on screen')
    // A square is a door: the day, with every hour and event of it.
    await square(page, 'Omar Haddad', DAY.mon).click()
    await page.locator('.tcal-grid[data-view="day"]').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('day'), DAY.mon)
    await page.locator('.tcal-block', { hasText: 'Remove the old kitchen' }).first().waitFor()
    await page.getByRole('radiogroup', { name: words.view.label }).getByRole('radio', { name: words.view.month }).click()
    await row(page, 'Omar Haddad').waitFor()
    // The arrows go a month at a time, and a name opens that person's week.
    await page.getByRole('button', { name: words.nextMonth }).click()
    await page.waitForFunction((day) => !document.querySelector(`[data-day="${day}"]`), MONDAY)
    await page.getByRole('button', { name: words.previousMonth }).click()
    await row(page, 'Omar Haddad').getByRole('button', { name: 'Omar Haddad', exact: true }).click()
    await page.locator('.tcal-grid[data-view="week"]').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('people'), people.omar.id)
    await close()
    check('1280 px: a month shows how full each day is and who is away; a day opens it, a name that person\'s week')
  }
  {
    const holiday = await prisma.nessieCalendarEvent.findFirst({ where: { teamId: session.teamId, title: 'Jack on holiday' } })
    for (const zone of ['Europe/Prague', 'Europe/London', 'America/New_York']) {
      const { close, page } = await kit.open({ token: session.token, width: 1280, zone })
      await kit.goto(page, `/calendar/events/${holiday.id}`)
      const when = page.locator('.cal-facts a').first()
      await when.waitFor()
      assert.match(await when.innerText(), /28 Dec.*29 Dec/u, `a holiday read in ${zone}`)
      assert.match(await when.getAttribute('href'), new RegExp(`day=${DAY.mon}`, 'u'))
      await close()
    }
    check('1280 px: a holiday planned in Prague is on the same days in London and in New York')
  }
  for (const width of [820, 390]) {
    const { close, page } = await kit.open({ token: session.token, width })
    await kit.goto(page, month)
    await row(page, 'Omar Haddad').waitFor()
    await kit.fits(page, `the team's month at ${width} px`)
    await kit.pressable(page, '.tcal-month-days.tcal-lane', `a day of the month at ${width} px`)
    const views = page.getByRole('radiogroup', { name: words.view.label })
    assert.ok(await views.evaluate((bar) => bar.scrollWidth <= bar.clientWidth + 1), `every view is in sight at ${width} px`)
    const box = await square(page, 'Omar Haddad', MONDAY).boundingBox()
    assert.ok(box.width >= 43.5, `a day is ${box.width}px wide under a finger`)
    const grid = page.locator('.tcal-grid[data-view="month"]')
    await grid.evaluate((element) => { element.scrollLeft = element.scrollWidth })
    assert.ok(await row(page, 'Omar Haddad').getByRole('button', { name: 'Omar Haddad', exact: true }).isVisible())
    const name = await row(page, 'Omar Haddad').getByRole('button', { name: 'Omar Haddad', exact: true }).boundingBox()
    assert.ok(name.x >= 0 && name.x < width / 2, 'the names stay while the days scroll')
    await kit.shot(page, `${width}-team-month`)
    await square(page, 'Omar Haddad', MONDAY).tap()
    await page.locator('.tcal-grid[data-view="day"]').waitFor()
    await close()
    check(`${width} px: the month scrolls sideways under names that stay, with days wide enough to press`)
  }
}
