// What shifts are planned with: crews, places, vehicles and rooms kept under
// Set up, each on a page of its own with what is planned for it, and who may
// change a team calendar.
import assert from 'node:assert/strict'
import { en, say, until } from './browser.mjs'
import { checkCustomerSearch } from './customer-search.mjs'
import { checkCalendarProviders } from './calendar-providers.mjs'

export const setUp = async ({ check, kit, prisma, session, world }) => {
  const { close, page } = await kit.open({ token: session.token, width: 1280 })
  const part = (name) => page.getByRole('radiogroup', { name: en.setup.label }).getByRole('radio', { name: new RegExp(`^${name}`, 'u') }).click()
  const row = (name) => page.locator('table tbody tr, [role="row"]', { hasText: name }).first()

  await kit.goto(page, '/calendar?tab=setup')
  await page.getByRole('radiogroup', { name: en.setup.label }).waitFor()
  await page.locator('[data-time-off]').waitFor()
  await kit.shot(page, '1280-setup-own')
  await part(en.setup.crews)
  await row('Installers north').waitFor()
  assert.ok(await row('Installers north').getByText('Depot').first().isVisible(), 'where a crew sets out from')
  await kit.shot(page, '1280-setup-crews')
  await part(en.setup.places)
  await row('Hillside School').waitFor()
  await kit.shot(page, '1280-setup-places')
  await part(en.setup.bookables)
  await row('Core drill').waitFor()
  await kit.shot(page, '1280-setup-vehicles')
  check('1280 px: crews, places, vehicles and rooms are lists under Set up')

  // A place from its name and address, and then its own page, which saves as it is typed.
  await part(en.setup.places)
  await page.getByRole('button', { name: en.resource.new.places }).first().click()
  const adding = page.getByRole('dialog', { name: en.resource.new.places })
  await adding.getByLabel(en.resource.name).fill('Riverside flats')
  await adding.getByLabel(en.place.address).fill('8 Quay Street')
  await adding.getByRole('button', { name: en.resource.add.places }).click()
  await page.waitForURL(/\/calendar\/places\//u)
  const made = await until('the new place', () => prisma.nessieCalendarPlace.findFirst({ where: { teamId: session.teamId, name: 'Riverside flats' } }))
  await page.getByLabel(en.field.notes).fill('Key box by the bins, code 2210.')
  await page.getByLabel(en.field.notes).blur()
  await until('its notes', () => prisma.nessieCalendarPlace.findUnique({ where: { id: made.id } }), (place) => place.notes.includes('2210'))
  assert.ok(await page.getByText(en.planned.none.ahead).isVisible())
  check('1280 px: a new place opens on its own page and keeps what is typed without a Save')

  // A place says who is there when; a shift planned from here already knows where it is.
  await kit.goto(page, `/calendar/places/${world.places.harbourSite.id}`)
  await page.locator('.cal-planned').getByText('Install the kitchen').first().waitFor()
  await kit.shot(page, '1280-place')
  await page.locator('.cal-planned').getByRole('button', { name: en.new.shift }).click()
  const planning = page.getByRole('dialog', { name: en.new.shift })
  await planning.waitFor()
  assert.equal(await planning.locator('#cal-event-place option:checked').textContent(), 'Harbour Street 14')
  await checkCustomerSearch(page, planning, session.teamId)
  check('Customer search drops old matches, retries an unavailable CRM and opens the chosen record')
  await page.keyboard.press('Escape')
  await planning.waitFor({ state: 'detached' })
  await page.locator('.cal-planned').getByText('Install the kitchen').first().click()
  await page.waitForURL(/\/calendar\/events\//u)
  check("1280 px: a place lists what is planned there, and a shift planned from it is at that place")

  // A crew's page: its people change, and the shifts it has ahead change with them.
  await kit.goto(page, `/calendar/crews/${world.crews.south.id}`)
  await page.locator('.cal-planned').getByText('Remove the old kitchen').first().waitFor()
  await kit.shot(page, '1280-crew')
  await page.getByLabel(en.field.who, { exact: true }).fill('Jack')
  await page.locator('button', { hasText: 'Jack Reid' }).first().waitFor()
  await page.getByLabel(en.field.who, { exact: true }).press('Enter')
  await until('Jack on the crew', () => prisma.nessieCalendarCrew.findUnique({ where: { id: world.crews.south.id } }),
    (crew) => crew.memberUserIds.includes(world.people.jack.id))
  await until('Jack on its shifts', () => prisma.nessieCalendarEvent.findUnique({ where: { id: world.events.strip.id } }),
    (event) => event.attendeeUserIds.includes(world.people.jack.id))
  await kit.goto(page, `/calendar/bookables/${world.bookables.whiteVan.id}`)
  await page.locator('.cal-planned').getByText('Install the kitchen').first().waitFor()
  await kit.shot(page, '1280-vehicle')
  check('1280 px: somebody added to a crew is on the shifts it has ahead')

  // Who may change the shifts, narrowed to one person and opened again.
  await kit.goto(page, '/calendar?tab=setup&part=calendars')
  const planners = page.locator('.cal-planners', { hasText: en.calendar.schedule })
  await planners.waitFor()
  await planners.getByRole('radio', { name: en.planners.only }).click()
  await until('only the planner', () => prisma.nessieCalendar.findFirst({ where: { teamId: session.teamId, schedule: true } }),
    (calendar) => calendar.plannersOnly && calendar.plannerUserIds.includes(world.planner))
  await planners.getByLabel(en.field.who, { exact: true }).waitFor()
  await kit.shot(page, '1280-setup-calendars')
  await planners.getByRole('radio', { name: en.planners.all }).click()
  await until('everyone again', () => prisma.nessieCalendar.findFirst({ where: { teamId: session.teamId, schedule: true } }),
    (calendar) => !calendar.plannersOnly)
  check('1280 px: planning is narrowed to named people and opened to everyone again')

  // Removing a van leaves its shifts, without it.
  await kit.goto(page, `/calendar/bookables/${world.bookables.drill.id}`)
  await page.locator('.cal-resource').waitFor()
  const remove = page.getByRole('button', { name: en.resource.remove.bookables, exact: true })
  if (await remove.count() === 0) await page.locator('header button[aria-haspopup="menu"], header button[aria-expanded]').last().click()
  await remove.or(page.getByRole('menuitem', { name: en.resource.remove.bookables })).first().click()
  const asking = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: say(en.resource.removeAsk, { name: 'Core drill' }) }))
  await asking.getByText(en.resource.removeHelp.bookables).waitFor()
  await asking.getByRole('button', { name: en.remove, exact: true }).click()
  await page.waitForURL(/tab=setup/u)
  const shift = await prisma.nessieCalendarEvent.findUnique({ where: { id: world.events.install.id } })
  assert.deepEqual([shift.bookableIds.includes(world.bookables.drill.id), shift.title], [false, 'Install the kitchen'])
  check('1280 px: removing a tool asks first and leaves its shifts')
  await checkCalendarProviders(kit, page, session)
  check('Calendar retries provider checks and offers only approved accounts, even when keeping time in Nessie')
  await close()
}
