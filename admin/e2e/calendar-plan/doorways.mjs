// Where a person stands when they need the calendar: a project, a ticket, the
// bell, the menu; and the page in Czech, in German and in dark.
import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { catalog, en } from './browser.mjs'
import { call, MONDAY } from './seed.mjs'

const sidebar = catalog('en-GB', 'shell').sidebar

export const doorways = async ({ check, kit, prisma, session, world }) => {
  const { projects, people, events } = world
  {
    const { close, page } = await kit.open({ token: session.token, width: 1280 })
    // A project shows what is planned for it, and a shift planned there is for it.
    await kit.goto(page, `/projects/${projects.harbour.id}`)
    const card = page.locator('.cal-planned').first()
    await card.getByText('Install the kitchen').first().waitFor()
    await card.scrollIntoViewIfNeeded()
    await kit.shot(page, '1280-project')
    await card.getByRole('button', { name: en.new.shift }).click()
    const planning = page.getByRole('dialog', { name: en.new.shift })
    await planning.locator('#cal-event-project option', { hasText: 'Harbour Street kitchen' }).waitFor({ state: 'attached' })
    assert.equal(await planning.locator('#cal-event-project').inputValue(), projects.harbour.id)
    await page.keyboard.press('Escape')
    await planning.waitFor({ state: 'detached' })
    check('1280 px: a project shows its shifts, and a shift planned there is for that project')

    // A ticket does the same.
    await kit.goto(page, `/projects/${projects.harbour.id}/board?task=${projects.harbour.tickets[0].id}`)
    const ticket = page.locator('.cal-planned', { hasText: 'Install the kitchen' })
    await ticket.first().scrollIntoViewIfNeeded()
    await kit.shot(page, '1280-ticket')
    check('1280 px: a ticket shows the shifts planned for it')

    // The menu names the three questions the calendar answers.
    await kit.goto(page, '/calendar')
    const menu = page.locator('#sidebar-nav-calendars')
    const toggle = page.getByRole('button', { name: sidebar.calendars, exact: true })
    await toggle.waitFor()
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    await menu.getByRole('link', { name: sidebar.calendarShifts, exact: true }).click()
    await page.waitForURL(`${ADMIN_URL}/calendar?tab=shifts`)
    await menu.getByRole('link', { name: sidebar.calendarTeam, exact: true }).click()
    await page.waitForURL(`${ADMIN_URL}/calendar?tab=team`)
    await page.locator('.tcal-grid').waitFor()
    assert.equal(await menu.getByRole('link', { name: sidebar.calendarTeam, exact: true }).getAttribute('aria-current'), 'page')
    await kit.goto(page, `/calendar?tab=team&day=${MONDAY}`)
    await page.locator('.tcal-row').getByText('Install the kitchen').first().waitFor()
    await kit.shot(page, '1280-team')
    check('1280 px: the menu opens your days, the team and the shifts, and shifts take time on the Team tab')
    await close()
  }
  {
    // The bell: Tom hears of what the planner changed, and lands on the shift.
    await call(session.token, 'PATCH', `/api/v1/comms/calendars/events/${events.walk.id}`, { placeId: world.places.depot.id })
    const { close, page } = await kit.open({ token: people.tom.token, width: 1280 })
    await kit.goto(page, '/alerts')
    const alert = page.getByText('Hand over to the customer').first()
    await alert.waitFor()
    await kit.shot(page, '1280-alerts')
    await alert.click()
    await page.waitForURL(new RegExp(`/calendar/events/${events.walk.id}`, 'u'))
    await page.locator('.cal-standing-bar').waitFor()
    check('1280 px: a change is in the bell and opens the shift, which asks again')
    await close()
  }
  for (const [language, theme] of [['cs', 'daylight'], ['de', 'midnight']]) {
    const words = catalog(language, 'calendarPlan')
    const { close, page } = await kit.open({ token: session.token, width: 1280, language, theme })
    await kit.goto(page, `/calendar?tab=shifts&day=${MONDAY}`)
    await page.getByRole('tab', { name: words.tab.shifts, exact: true }).waitFor()
    await page.locator('.cal-shift').first().waitFor()
    await kit.fits(page, `the board in ${language}`)
    await kit.shot(page, `1280-shifts-${language}`)
    await kit.goto(page, `/calendar?day=${MONDAY}`)
    await page.locator('.cal-block').first().waitFor()
    await kit.shot(page, `1280-mine-${language}`)
    await close()
    const small = await kit.open({ token: session.token, width: 390, language, theme })
    await kit.goto(small.page, `/calendar?tab=shifts&day=${MONDAY}`)
    await small.page.locator('.cal-cards .cal-shift').first().waitFor()
    await kit.fits(small.page, `a phone in ${language}`)
    await kit.shot(small.page, `390-shifts-${language}`)
    await kit.goto(small.page, `/calendar/events/${events.install.id}`)
    await small.page.locator('.cal-facts').waitFor()
    await kit.fits(small.page, `a shift on a phone in ${language}`)
    await kit.shot(small.page, `390-shift-${language}`)
    await small.close()
    check(`${language}, ${theme}: the board, the week and a shift read in the reader's own words, wide and on a phone`)
  }
  assert.ok(await prisma.nessieCalendarEvent.count({ where: { teamId: session.teamId } }) > 0)
}
