// The journey of the Calendar's Team tab (`pnpm --filter @nessie/admin test:e2e:team-calendar`).
// Planning days and shifts has its own, e2e/calendar-plan.
// Headless, against a real local API and admin on this worktree's ports.
//
// It keeps the signed-in local team a work team and seeds six more people into
// it: Jana (shows titles, places and guests), Petr (only busy, the default),
// Lucie (everything, working London hours, away in the afternoon), Marek (a
// calendar that cannot be read), Eva (no calendar) and Tomas (shows nothing).
// Everything is the real API's answer: the roster, each stored choice, working
// hours, time off, which calendar is hidden. The one thing a local install
// cannot do is reach Google or Microsoft, so the server reports those
// calendars `unavailable`; the journey then supplies, in the browser, the
// events the server would have returned under each person's choice, as the
// API's own database test proves it does with recorded provider answers.
// Marek's stays unavailable.
//
// At 1280 and 390 px it checks the page's Help (the guide's own words), the
// rows and what each lane says, the free stretch for everyone, a block's
// details by its owner's choice, one meeting on two people's rows, the page's
// own tools for an assistant (WebMCP), the people filter and the address it
// writes, a person's week, the meeting length,
// working hours set for the reader, time off added and removed under Set up, a meeting
// scheduled from the free stretch (the request the page sends), Czech, the
// doorways from the Channels sidebar and Settings › Connected accounts, and
// calendars kept in Nessie: Eva's own makes her time known, and a team
// calendar is created, given an event that names people, changed and removed.
// Screenshots go to TEAM_CALENDAR_EVIDENCE_DIR, outside the checkout. Exit 0
// only when every check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkMeetingAccess } from './meeting-access.mjs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalSession, setTeamInterface } from '../family-shell/local-family.mjs'

const evidence = process.env.TEAM_CALENDAR_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set TEAM_CALENDAR_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'TEAM_CALENDAR_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'teamCalendar')
const helpRail = catalog('en-GB', 'common').helpRail
const assistantRail = catalog('en-GB', 'common').siteAgent
const cs = catalog('cs', 'teamCalendar')
const plan = catalog('en-GB', 'calendarPlan')
const sidebar = catalog('en-GB', 'shell').sidebar
const sharing = catalog('en-GB', 'settingsConnections').calendarSharing
const SUFFIX = 'team-calendar-journey.test'
const ZONE = 'Europe/Prague'
const KEYS = ['calendar.teamVisibility', 'person.workingHours', 'person.timeOff', 'clock.timeZone']

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

// The next working day after today, in the browser's zone: every free stretch on it is still ahead.
const workingDay = (() => {
  // Today as the browser's zone has it: this machine's own clock may still be on the day before.
  const [year, month, date] = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date()).split('-').map(Number)
  const day = new Date(year, month - 1, date)
  do { day.setDate(day.getDate() + 1) } while (day.getDay() === 0 || day.getDay() === 6)
  return day
})()
const dayKey = `${workingDay.getFullYear()}-${String(workingDay.getMonth() + 1).padStart(2, '0')}-${String(workingDay.getDate()).padStart(2, '0')}`
/** A Prague wall-clock time on the working day, as an instant. November to March is UTC+1, the rest UTC+2. */
const at = (hours, minutes = 0) => {
  const probe = new Date(Date.UTC(workingDay.getFullYear(), workingDay.getMonth(), workingDay.getDate(), 12))
  const offset = Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', hourCycle: 'h23' })
    .format(probe)) - 12
  return new Date(Date.UTC(
    workingDay.getFullYear(), workingDay.getMonth(), workingDay.getDate(), hours - offset, minutes,
  )).toISOString()
}
const weekHours = () => {
  const day = { start: '09:00', end: '17:00' }
  return { days: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: null, sun: null } }
}

/** Seed the six people, their connections, choices, hours and time off. */
const seed = async (prisma, session) => {
  const { organizationId, teamId } = session.me.context
  const ownerId = session.me.user.id
  await cleanup(prisma, session)
  const person = async (displayName) => {
    const user = await prisma.user.create({ data: { displayName, email: `${displayName.toLowerCase()}@${SUFFIX}` } })
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId, userId: user.id } })
    return user
  }
  const connect = async (userId, provider, scopes, account) => {
    const connection = await prisma.commsConnection.create({ data: {
      organizationId, teamId, ownerUserId: userId, provider, externalTenantId: 'journey',
      externalUserId: account, grantedScopes: scopes,
    } })
    // Not a real token: the server cannot open or use it, so it says unavailable.
    await prisma.commsConnectionCredential.create({ data: { connectionId: connection.id,
      accessTokenCiphertext: 'journey-fixture-not-a-token', scopeHash: 'journey',
      expiresAt: new Date(Date.now() + 86_400_000) } })
    return connection
  }
  const own = (userId, key, value) => prisma.scopedSetting.create({ data: {
    organizationId, scope: 'user', userId, key, value, updatedByUserId: userId } })
  const READ = ['https://www.googleapis.com/auth/calendar.readonly']
  const people = {}
  for (const name of ['Jana', 'Petr', 'Lucie', 'Marek', 'Eva', 'Tomas']) people[name] = await person(name)
  await connect(ownerId, 'google', [...READ, 'https://www.googleapis.com/auth/calendar.events'], `owner@${SUFFIX}`)
  await connect(people.Jana.id, 'google', READ, `jana@${SUFFIX}`)
  await connect(people.Petr.id, 'microsoft', ['User.Read', 'Calendars.Read'], `petr@${SUFFIX}`)
  await connect(people.Lucie.id, 'google', READ, `lucie@${SUFFIX}`)
  await connect(people.Marek.id, 'google', READ, `marek@${SUFFIX}`)
  await connect(people.Tomas.id, 'google', READ, `tomas@${SUFFIX}`)
  await own(people.Jana.id, KEYS[0], 'guests')
  // Petr never chose: only busy, the default.
  await own(people.Lucie.id, KEYS[0], 'everything')
  await own(people.Tomas.id, KEYS[0], 'nothing')
  // A person's hours are kept in their own time zone, which is a setting of its own.
  for (const [name, timeZone] of [['Jana', ZONE], ['Petr', ZONE], ['Lucie', 'Europe/London']]) {
    await own(people[name].id, KEYS[1], weekHours())
    await own(people[name].id, KEYS[3], { timeZone })
  }
  // Lucie is away from one o'clock; Tomas is away all day and hides his calendar.
  await own(people.Lucie.id, KEYS[2], { entries: [{ id: 'off-lucie-1', start: at(13), end: at(23) }] })
  await own(people.Tomas.id, KEYS[2], { entries: [{ id: 'off-tomas-1', start: at(0), end: at(23) }] })
  return people
}

const cleanup = async (prisma, session) => {
  const { organizationId } = session.me.context
  const users = await prisma.user.findMany({ where: { email: { endsWith: `@${SUFFIX}` } }, select: { id: true } })
  const ids = users.map((user) => user.id)
  await prisma.commsConnection.deleteMany({ where: { organizationId, externalUserId: { endsWith: `@${SUFFIX}` } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: { in: KEYS } } })
  // Calendars kept in Nessie by this journey: the team ones by name; a person's own goes with the person.
  await prisma.nessieCalendar.deleteMany({ where: { organizationId, name: { startsWith: 'Journey ' } } })
  if (ids.length > 0) await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

/** The events Google or Microsoft would have returned on the working day, as each choice lets the reader see them. */
const providerDay = () => ({
  self: [
    { id: 's1', start: at(9), end: at(9, 30), allDay: false, title: 'Stand-up' },
    { id: 's2', start: at(10, 30), end: at(11, 30), allDay: false, title: 'Pipeline review', location: 'Room 2' },
    { id: 's3', start: at(15), end: at(15, 30), allDay: false, title: 'One to one' },
  ],
  Jana: [
    { id: 'e0', start: at(9), end: at(9, 30), allDay: false, title: 'Stand-up' },
    { id: 'e1', start: at(10), end: at(11), allDay: false, title: 'Demo for Acme', location: 'Video call',
      guests: ['karel@acme.test', `petr@${SUFFIX}`, `lucie@${SUFFIX}`], meeting: 'm1',
      guestReplies: ['accepted', 'declined', 'pending'], online: true },
    { id: 'e2', start: at(14), end: at(15), allDay: false, title: 'Brightside call', guests: ['office@brightside.test'] },
  ],
  Petr: [
    { id: 'e0', start: at(9), end: at(9, 30), allDay: false },
    { id: 'e1', start: at(10, 30), end: at(11, 30), allDay: false },
    { id: 'e2', start: at(15), end: at(15, 30), allDay: false },
    { id: 'e3', start: at(16), end: at(17), allDay: false },
  ],
  Lucie: [
    { id: 'e0', start: at(10), end: at(11), allDay: false, title: 'Demo for Acme', location: 'Video call', meeting: 'm1' },
    { id: 'e1', start: at(12), end: at(12, 30), allDay: false, title: 'Lunch maybe', free: true },
  ],
})

const fillProviderAnswers = (week) => {
  const answers = providerDay()
  for (const person of week.people) {
    const events = person.self ? answers.self : answers[person.displayName]
    if (person.calendar !== 'unavailable' || !events) continue
    person.calendar = 'connected'
    person.events = events.filter((event) => event.start < week.to && event.end > week.from)
    if (person.connections) {
      person.connections = person.connections.map((connection) =>
        connection.state === 'unavailable' ? { ...connection, state: 'connected' } : connection)
    }
  }
  return week
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let session
const serverWeeks = []
try {
  session = await prepareLocalSession(api)
  setTeamInterface(session.teamId, 'work')
  const people = await seed(prisma, session)
  console.log(`team-calendar: team ${session.teamId} (${session.origin}), working day ${dayKey}`)

  const request = async (path, init = {}) => {
    const response = await fetch(`${API_URL}${path}`, { ...init, headers: {
      authorization: `Bearer ${session.token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  const stored = async (key) => {
    const result = await request(`/api/v1/workflows/settings/scoped?keys=${key}&scope=user`)
    return result.json?.data?.settings?.find((setting) => setting.key === key)?.value ?? null
  }

  const open = async ({ width, language = 'en-GB', help = false }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language, timezoneId: ZONE,
      viewport: { width, height: 900 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), session.token)
    // Help opens beside the page on a first wide visit; the other visits have already closed it.
    if (!help) await context.addInitScript(() => localStorage.setItem('nessie.help.rail', '{"open":false}'))
    // A read still in flight when the context closes is dropped, not a failure.
    const intercept = (change) => async (route) => {
      try {
        const response = await route.fetch()
        const json = await response.json()
        change(json)
        await route.fulfill({ json, response })
      } catch (error) {
        if (!String(error).includes('disposed') && !String(error).includes('closed')) throw error
      }
    }
    await context.route('**/api/auth/me', intercept((json) => {
      if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
    }))
    await context.route('**/api/v1/comms/calendar/team-week?*', intercept((json) => {
      if (json?.data) {
        serverWeeks.push(structuredClone(json.data))
        json.data = fillProviderAnswers(json.data)
      }
    }))
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const shot = async (page, name, fullPage = true) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ fullPage, path: resolve(evidence, `${name}.png`) })
  }
  const row = (page, name) => page.locator('.tcal-row', { has: page.locator('.tcal-who-name', { hasText: name }) })
  const close = async (context) => {
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }

  // ── What the server itself says, before any provider answer is filled in ──
  const from = at(0)
  const to = new Date(Date.parse(from) + 86_400_000).toISOString()
  const direct = await request(`/api/v1/comms/calendar/team-week?from=${from}&to=${to}`)
  assert.equal(direct.status, 200)
  const byName = new Map(direct.json.data.people.map((person) => [person.displayName, person]))
  assert.equal(direct.json.data.roster.length, 7, 'the roster names the whole team')
  assert.equal(direct.json.data.roster[0].self, true, 'the reader first')
  assert.equal(byName.get('Tomas').calendar, 'hidden', 'nothing shared: hidden, and not read')
  assert.equal(byName.get('Eva').calendar, 'not_connected')
  assert.equal(byName.get('Marek').calendar, 'unavailable', 'an unreadable calendar is unavailable, never an empty day')
  assert.equal(byName.get('Jana').sharing, 'guests')
  assert.equal(byName.get('Petr').sharing, 'busy', 'no choice made reads as only busy')
  assert.equal(byName.get('Lucie').workingHours.timeZone, 'Europe/London')
  assert.deepEqual(byName.get('Tomas').timeOff, [{ start: at(0), end: at(23) }],
    'time off shows whatever the person shows of their calendar, without its id')
  assert.equal(byName.get('Tomas').workingHours, null)
  const narrowed = await request(`/api/v1/comms/calendar/team-week?from=${from}&to=${to}&people=${people.Jana.id}`)
  assert.deepEqual(narrowed.json.data.people.map((person) => person.displayName), ['Jana'])
  assert.equal(narrowed.json.data.roster.length, 7, 'narrowing the read never narrows the roster')
  assert.equal((await request(`/api/v1/comms/calendar/team-week?from=${from}&to=${to}&people=jana`)).status, 400)
  check('the real API: roster, each choice, hours and time off always shown, and a read narrowed to one person')

  // ── 1280 px ─────────────────────────────────────────────────────────────
  {
    const { context, errors, page } = await open({ width: 1280, help: true })
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await page.locator('.tcal-grid').waitFor()
    await row(page, 'Jana').locator('.tcal-block[data-titled]').first().waitFor()

    // Help: the page's own rail, or the shared Help and assistant rail where a team has the page assistant.
    // Either way it is opened from the header and carries the guide's own words.
    const rail = page.locator('[data-testid="help-rail"]:visible:not([inert] *):not([hidden] *)')
    const helpAction = page.getByRole('button', { name: helpRail.show, exact: true })
      .or(page.getByRole('button', { name: assistantRail.chat, exact: true }))
    if (await rail.count() === 0) await helpAction.first().click()
    await rail.first().waitFor()
    const helpTab = rail.getByRole('tab', { name: helpRail.title, exact: true })
    if (await helpTab.count() > 0) await helpTab.click()
    await rail.getByText(en.help.steps.title).waitFor()
    assert.ok(await rail.getByText(en.help.shows.title).isVisible())
    assert.equal(await rail.locator('ol > li').count(), 18,
      "the guide's steps: four for a day, five for shifts, five to schedule, four to keep a calendar")
    assert.ok(await rail.getByText(en.help.nessie.title).isVisible())
    assert.ok(await rail.locator('strong', { hasText: en.freeTime.title }).first().isVisible(), 'control names are emphasised')
    assert.equal(await rail.locator('a[href="https://nessie.works/docs/people#plan-your-days"]').count(), 1)
    await page.waitForTimeout(400)
    await shot(page, '1280-help', false)
    await rail.getByRole('button', { name: helpRail.hide, exact: true }).click()
    await rail.first().waitFor({ state: 'hidden' })
    await helpAction.first().waitFor()
    await page.waitForTimeout(400)
    check('1280 px: Help says what the guide says, opened from the header, and closes into it again')

    assert.equal(await page.locator('.tcal-grid > .tcal-row[data-state]').count(), 7, 'one row per person')
    assert.equal(await row(page, 'Jana').getAttribute('data-state'), 'shown')
    assert.ok(await row(page, 'Jana').getByText('Demo for Acme').isVisible(), 'a shown title is on its block')
    assert.equal(await row(page, 'Petr').locator('.tcal-block[data-kind="busy"]').count(), 4)
    assert.equal(await row(page, 'Petr').locator('.tcal-block[data-titled]').count(), 0, 'only busy: blocks with no title')
    assert.ok(await row(page, 'Tomas').getByText(en.row.hidden).isVisible())
    assert.equal(await row(page, 'Tomas').locator('.tcal-block[data-kind="away"]').count(), 1,
      'time off is drawn whatever a person shows of their calendar')
    assert.ok(await row(page, 'Eva').getByText(en.row.notConnected).isVisible())
    assert.ok(await row(page, 'Marek').getByText(en.row.unavailable).isVisible())
    assert.equal(await page.getByText(en.row.notCountedFree).count(), 3, 'not knowing is said, three times')
    assert.ok(await row(page, 'Lucie').locator('.tcal-shade').count() >= 1, 'outside working hours is shaded')
    assert.ok(await row(page, 'Lucie').locator('.tcal-block[data-kind="away"]', { hasText: en.away }).isVisible())
    assert.equal(await row(page, 'Lucie').locator('.tcal-block[data-kind="free"]').count(), 1, 'time marked free is drawn as free')
    assert.ok(await row(page, 'Lucie').getByText(/London/u).isVisible(), 'a person in another zone says where')
    check('1280 px: each lane draws what its owner shows, and says why when it draws nothing')

    // Opening the calendar set the reader's working hours, whichever part they opened. Set up says so.
    for (let attempt = 0; attempt < 40 && !(await stored(KEYS[1])); attempt += 1) await page.waitForTimeout(250)
    assert.deepEqual(await stored(KEYS[1]), weekHours())
    await page.getByRole('tab', { name: plan.tab.setup, exact: true }).click()
    await page.getByText(en.hours.setForYou).waitFor()
    await page.getByRole('tab', { name: plan.tab.team, exact: true }).click()
    await row(page, 'Jana').locator('.tcal-block[data-titled]').first().waitFor()
    check('1280 px: working hours are set for the reader, Monday to Friday, on their first visit, and Set up says so')

    // Free for all: everyone who can be checked is working and free from 11:30 to 13:00.
    const free = page.locator('.tcal-free-row .tcal-free')
    await page.waitForFunction(() => document.querySelectorAll('.tcal-free-row .tcal-free').length === 1)
    assert.equal((await free.first().textContent()).trim(), '11:30 – 13:00')
    assert.ok(await page.locator('.tcal-free-row').getByText(en.freeTime.checked.replace('{{checked}}', '4').replace('{{total}}', '7')).isVisible())
    await shot(page, '1280-day')
    await page.getByRole('radio', { name: en.freeTime.minutes['120'] }).click()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-free-row .tcal-free').length === 0)
    assert.ok(page.url().includes('length=120'), 'the meeting length is in the address')
    await page.getByRole('radio', { name: en.freeTime.minutes['60'] }).click()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-free-row .tcal-free').length === 1)
    check('1280 px: the free stretch is where the four checked people are working and free; two hours do not fit')

    // Pointing at a block shows its card: title, online or in person, who is in it, and who answered what.
    await row(page, 'Jana').getByText('Demo for Acme').hover()
    const hoverCard = page.locator('.tcal-hover')
    await hoverCard.getByText('Demo for Acme').waitFor()
    assert.ok(await hoverCard.getByText(en.card.online, { exact: true }).isVisible())
    assert.equal(await hoverCard.locator('.tcal-card-face').count(), 3, 'a face for each guest')
    assert.equal(await hoverCard.locator('.tcal-card-face img, .tcal-card-face [data-user-avatar], .tcal-card-face svg')
      .count() >= 2, true, 'teammates are drawn with their pictures')
    const tallyOf = (label, count) => en.card.tally.replace('{{label}}', label).replace('{{count}}', String(count))
    for (const reply of ['accepted', 'declined', 'pending']) {
      assert.ok(await hoverCard.getByText(tallyOf(en.card.reply[reply], 1)).isVisible(), `the tally counts ${reply}`)
    }
    assert.equal(await hoverCard.evaluate((card) => getComputedStyle(card).pointerEvents), 'none')
    await page.waitForTimeout(300)
    await shot(page, '1280-hover-card', false)
    await page.mouse.move(0, 0)
    await hoverCard.waitFor({ state: 'detached' })
    // Only busy stays only busy on hover too.
    await row(page, 'Petr').locator('.tcal-block').nth(1).hover()
    await hoverCard.getByText(en.busy, { exact: true }).waitFor()
    assert.equal(await hoverCard.locator('.tcal-card-face').count(), 0)
    await page.mouse.move(0, 0)
    await hoverCard.waitFor({ state: 'detached' })

    // A block's details follow its owner's choice: the same card, in full.
    await row(page, 'Jana').getByText('Demo for Acme').click()
    const details = page.locator('.tcal-details')
    await details.getByText('Demo for Acme').waitFor()
    assert.notEqual(await details.evaluate((panel) => getComputedStyle(panel).backgroundColor), 'rgba(0, 0, 0, 0)',
      'the details are drawn on a panel, not over the grid')
    assert.ok(await details.getByText('Video call').isVisible())
    // Each guest on a line: a teammate by name, one outside the team by address, each with what they answered.
    assert.deepEqual(await details.locator('.tcal-card-name').allTextContents(), ['karel@acme.test', 'Petr', 'Lucie'])
    assert.deepEqual(await details.locator('.tcal-card-people .tcal-card-reply').evaluateAll(
      (marks) => marks.map((mark) => mark.dataset.reply)), ['accepted', 'declined', 'pending'])
    assert.ok(await details.getByText(en.card.online, { exact: true }).isVisible())
    // The meeting is on Lucie's calendar too: both blocks are outlined, and the details say who else is in it.
    assert.ok(await details.getByText(en.details.alsoIn.replace('{{names}}', 'Lucie')).isVisible())
    assert.equal(await page.locator('.tcal-block[data-linked]').count(), 2)
    assert.equal(await row(page, 'Lucie').locator('.tcal-block[data-linked]').count(), 1)
    await page.waitForTimeout(500)
    await shot(page, '1280-details-guests', false)
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'detached' })
    // With the details closed nothing is outlined; pointing at one row's block outlines the other's with it.
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
    await page.waitForFunction(() => document.querySelectorAll('.tcal-block[data-linked]').length === 0)
    await row(page, 'Lucie').locator('.tcal-block[data-meeting]').hover()
    await row(page, 'Jana').locator('.tcal-block[data-linked]').waitFor()
    await page.mouse.move(0, 0)
    await page.waitForFunction(() => document.querySelectorAll('.tcal-block[data-linked]').length === 0)
    // A keyboard reader gets the same: reaching a block by Tab outlines its meeting and shows its card.
    await row(page, 'Jana').locator('.tcal-who-name').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.locator('.tcal-hover').getByText('Demo for Acme').waitFor()
    assert.equal(await page.locator('.tcal-block[data-linked]').count(), 2)
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
    await page.locator('.tcal-hover').waitFor({ state: 'detached' })
    await row(page, 'Petr').locator('.tcal-block').nth(1).click()
    await details.getByText(en.details.busyOnly).waitFor()
    assert.ok(await details.getByText(en.busy, { exact: true }).isVisible())
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'detached' })
    check('1280 px: a hover card and full details show guests, replies and online; Petr\'s says only that he is busy')

    // The page's own tools for an assistant (WebMCP), called through the registry the app publishes them in.
    // The dev server serves the registry module at its file address, so this import is the app's own instance.
    const root = REPO_ROOT.split(/[\\/]/u).join('/').replace(/^\//u, '')
    const registryModule = `/@fs/${root}/packages/site-agent-browser/src/capability-registry.ts`
    const published = await page.evaluate(async (module) => {
      const registry = await import(/* @vite-ignore */ module)
      const tools = Object.fromEntries(registry.siteAgentCapabilities(document)
        .flatMap((owner) => owner.definitions.map((definition) => [definition.name, definition])))
      window.__calendarTool = (name, input = {}) => tools[name].execute(input, { signal: new AbortController().signal })
      return Object.keys(tools).filter((name) => name.startsWith('calendar_')).sort()
    }, registryModule)
    assert.deepEqual(published, ['calendar_inspect', 'calendar_open_free_time', 'calendar_show'])
    const tool = (name, input) => page.evaluate(
      ([toolName, toolInput]) => window.__calendarTool(toolName, toolInput), [name, input])
    const seenByTool = await tool('calendar_inspect')
    assert.equal(seenByTool.status, 'observed')
    assert.equal(seenByTool.view, 'day')
    assert.deepEqual(seenByTool.people.map((shown) => shown.name),
      [en.you, 'Jana', 'Petr', 'Lucie', 'Marek', 'Eva', 'Tomas'])
    const shownOf = (inspection, name) => inspection.people.find((shown) => shown.name === name)
    assert.equal(shownOf(seenByTool, 'Tomas').calendar, 'hidden')
    assert.equal(shownOf(seenByTool, 'Petr').events.every((event) => event.title === undefined), true, 'only busy stays only busy')
    assert.equal(shownOf(seenByTool, 'Jana').events.find((event) => event.title === 'Demo for Acme').meeting,
      shownOf(seenByTool, 'Lucie').events.find((event) => event.title === 'Demo for Acme').meeting)
    assert.deepEqual(seenByTool.freeForAll.times.map((time) => [time.start, time.end]), [[at(11, 30), at(13)]])
    assert.deepEqual([seenByTool.freeForAll.counted, seenByTool.freeForAll.notCounted], [4, 3])
    assert.ok(!JSON.stringify(seenByTool).includes(people.Jana.id), 'people are named by references, never by user id')
    assert.deepEqual(await tool('calendar_show', { people: [people.Jana.id] }),
      { status: 'failed', error: 'current_calendar_reference_required' }, 'a user id is not a reference')
    assert.deepEqual(await tool('calendar_show', { view: 'week',
      people: [shownOf(seenByTool, 'Jana').ref, shownOf(seenByTool, 'Lucie').ref] }), { status: 'dispatched' })
    await page.locator('.tcal-grid[data-view="week"]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 2)
    assert.equal(new URL(page.url()).searchParams.get('people'), `${people.Jana.id},${people.Lucie.id}`)
    assert.equal((await tool('calendar_show', { people: [shownOf(seenByTool, 'Petr').ref] })).status, 'failed',
      'a reference ends when the page shows something else')
    await tool('calendar_inspect')
    assert.deepEqual(await tool('calendar_show', { view: 'day', people: [] }), { status: 'dispatched' })
    await page.locator('.tcal-grid[data-view="day"]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 7)
    await page.waitForFunction(() => document.querySelectorAll('.tcal-free-row .tcal-free').length === 1)
    // The meeting dialog on a free time: opened, nothing sent, closed again.
    let freeTime = null
    for (let attempt = 0; attempt < 40 && !freeTime; attempt += 1) {
      freeTime = (await tool('calendar_inspect')).freeForAll?.times[0] ?? null
      if (!freeTime) await page.waitForTimeout(250)
    }
    assert.deepEqual(await tool('calendar_open_free_time', { ref: freeTime.ref }), { status: 'dispatched' })
    const opened = page.getByRole('dialog', { name: en.schedule.title })
    await opened.waitFor()
    await page.keyboard.press('Escape')
    await opened.waitFor({ state: 'detached' })
    check('1280 px: the page\'s tools read what the grid draws, choose the people by reference and open the meeting dialog')

    // The people filter narrows the rows and writes the address.
    await page.locator('.tcal-filter-button').click()
    const panel = page.locator('.tcal-filter-panel')
    await panel.waitFor()
    await page.waitForTimeout(500)
    await shot(page, '1280-people-filter', false)
    await panel.getByLabel('Marek').uncheck()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 6)
    assert.ok(new URL(page.url()).searchParams.get('people')?.split(',').length === 6)
    // The rows narrow at once; the narrowed read follows.
    for (let attempt = 0; attempt < 80 && serverWeeks.at(-1).people.length !== 6; attempt += 1) {
      await page.waitForTimeout(250)
    }
    assert.equal(serverWeeks.at(-1).people.length, 6, 'the server read only the people shown')
    assert.equal(serverWeeks.at(-1).roster.length, 7)
    await panel.getByRole('button', { name: en.people.showEveryone }).click()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 7)
    assert.equal(new URL(page.url()).searchParams.get('people'), null)
    await page.keyboard.press('Escape')
    check('1280 px: unticking a person narrows the rows, the read and the address; Show everyone restores them')

    // A name opens that person's week.
    await row(page, 'Jana').locator('.tcal-who-name').click()
    await page.locator('.tcal-grid[data-view="week"]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 1)
    assert.deepEqual(new URL(page.url()).searchParams.get('people'), people.Jana.id, 'the person and the view, in one address')
    await row(page, 'Jana').locator('.tcal-block').first().waitFor()
    assert.equal(await page.locator('.tcal-scale-day').count(), 7)
    await shot(page, '1280-week-one-person')
    await page.getByRole('radio', { name: en.view.day }).click()
    await page.locator('.tcal-grid[data-view="day"]').waitFor()
    await page.locator('.tcal-filter-button').click()
    await page.locator('.tcal-filter-panel').getByRole('button', { name: en.people.showEveryone }).click()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelectorAll('.tcal-grid > .tcal-row[data-state]').length === 7)
    check('1280 px: a name opens that person\'s week; Day and Show everyone return to the team')

    // Time off, under Set up: added and removed, saved as the reader's own setting.
    await goto(page, '/calendar?tab=setup')
    const timeOff = page.locator('[data-time-off]')
    await timeOff.scrollIntoViewIfNeeded()
    await timeOff.getByRole('button', { name: en.timeOff.add }).click()
    for (let attempt = 0; attempt < 40 && !(await stored(KEYS[2])); attempt += 1) await page.waitForTimeout(250)
    assert.equal((await stored(KEYS[2])).entries.length, 1)
    await timeOff.locator('.tcal-timeoff-entry').waitFor()
    await shot(page, '1280-own-panel', false)
    await timeOff.getByRole('button', { name: en.timeOff.remove }).click()
    for (let attempt = 0; attempt < 40 && await stored(KEYS[2]); attempt += 1) await page.waitForTimeout(250)
    assert.equal(await stored(KEYS[2]), null, 'an empty list clears the setting')
    check('1280 px: time off is added and removed, as the reader\'s own setting')

    // Schedule a meeting from the free stretch: the request the page sends.
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await page.waitForFunction(() => document.querySelectorAll('.tcal-free-row .tcal-free').length === 1)
    let meeting = null
    await page.route('**/api/v1/comms/calendar/meetings', async (route) => {
      meeting = route.request().postDataJSON()
      await route.fulfill({ status: 201, json: { data: { id: 'journey-event', provider: 'google', invited: meeting.guests.length } } })
    })
    await page.locator('.tcal-free-row .tcal-free').first().click()
    const dialog = page.getByRole('dialog', { name: en.schedule.title })
    await dialog.waitFor()
    await dialog.getByLabel(en.schedule.what).fill('Journey: pipeline review')
    const guests = dialog.getByLabel(en.schedule.guests)
    await page.waitForFunction((suffix) => document.querySelector('#tcal-schedule-guests')?.value.includes(`jana@${suffix}`), SUFFIX)
      .catch(() => {})
    const filled = await guests.inputValue()
    await guests.fill(`${filled}${filled ? ', ' : ''}karel@acme.test`)
    await shot(page, '1280-schedule-dialog', false)
    await dialog.getByRole('button', { name: en.schedule.create }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.equal(meeting.title, 'Journey: pipeline review')
    assert.equal(meeting.start, at(11, 30), 'the meeting opens at the start of the free stretch')
    assert.equal(meeting.end, at(12, 30), 'and lasts the chosen hour')
    assert.ok(meeting.guests.includes('karel@acme.test'))
    assert.ok(!meeting.guests.some((guest) => guest.startsWith('owner@')), 'the organiser is not their own guest')
    await page.locator('.tcal-created').waitFor()
    console.log(`  · guests the directory filled in: ${filled || '(none)'}`)
    check('1280 px: a meeting scheduled from the free stretch asks for one event with the guests on screen')

    assert.deepEqual(errors, [])
    await close(context)
  }

  // ── 390 px ──────────────────────────────────────────────────────────────
  {
    const { context, errors, page } = await open({ width: 390 })
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await page.locator('.tcal[data-layout="single"] .tcal-grid').waitFor()
    await row(page, 'Jana').locator('.tcal-block').first().waitFor()
    assert.equal(await page.locator('.tcal-grid > .tcal-row[data-state]').count(), 7)
    const who = await row(page, 'Jana').locator('.tcal-who').boundingBox()
    const lane = await row(page, 'Jana').locator('.tcal-lane').boundingBox()
    assert.ok(lane.y >= who.y + who.height - 1, 'on a phone the name sits above its lane')
    // The lanes keep a readable width and scroll sideways together; the page itself does not.
    const scroller = page.locator('.tcal-grid')
    const sizes = () => scroller.evaluate((grid) => (
      { shown: grid.clientWidth, whole: grid.scrollWidth, at: grid.scrollLeft }))
    const opened = await sizes()
    assert.ok(opened.whole >= 13 * 56, 'an hour is wide enough to read a meeting in')
    assert.ok(opened.whole > opened.shown, 'so the lanes scroll sideways')
    assert.ok(opened.at > 0 && opened.at < 3 * 56, 'and open on the working morning, not at seven')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'no sideways scroll')
    assert.equal((await page.locator('.tcal-free-row .tcal-free').first().textContent()).trim(), '11:30 – 13:00')
    await shot(page, '390-day')
    // Scrolled to the afternoon, each name is still at the left edge, and a hidden calendar still says why.
    await scroller.evaluate((grid) => { grid.scrollLeft = grid.scrollWidth })
    const whoLater = await row(page, 'Jana').locator('.tcal-who').boundingBox()
    assert.ok(Math.abs(whoLater.x - who.x) < 2, 'a name stays put while its lane scrolls')
    assert.ok(await row(page, 'Eva').getByText(en.row.notConnected).isVisible())
    const reason = await row(page, 'Eva').locator('.tcal-unknown').boundingBox()
    assert.ok(reason.x >= 0 && reason.x + reason.width <= 390, 'the reason stays in view')
    await shot(page, '390-day-afternoon')
    await scroller.evaluate((grid) => { grid.scrollLeft = 0 })
    // The week is a strip of days: the one on screen is pressed, and another is a tap away.
    const strip = page.locator('.tcal-daystrip-day')
    assert.equal(await strip.count(), 7)
    assert.equal(await page.locator('.tcal-daystrip-day[aria-pressed="true"]').count(), 1)
    const other = page.locator('.tcal-daystrip-day[aria-pressed="false"]').last()
    await other.click()
    await page.waitForFunction((shown) => new URL(location.href).searchParams.get('day') !== shown, dayKey)
    assert.equal(await page.locator('.tcal-daystrip-day[aria-pressed="true"]').count(), 1)
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await row(page, 'Jana').locator('.tcal-block').first().waitFor()
    // The controls fill their rows: the view, then length and people side by side, then the meeting.
    const controls = await page.locator('.tcal-controls > *').evaluateAll((items) => items.map((item) => {
      const box = item.getBoundingClientRect()
      return { left: Math.round(box.left), width: Math.round(box.width), top: Math.round(box.top) }
    }))
    assert.equal(controls.length, 4)
    const even = (left, right) => Math.abs(controls[left].width - controls[right].width) <= 2
    assert.ok(even(0, 3) && even(1, 2) && controls[0].width > controls[1].width * 2, 'a whole row, or an even half of one')
    const tops = controls.map((control) => control.top)
    assert.ok(tops[1] === tops[2] && tops[0] < tops[1] && tops[2] < tops[3], 'in three rows')
    await page.locator('.tcal-toolbar').scrollIntoViewIfNeeded()
    await page.getByRole('radio', { name: en.view.week }).click()
    await page.locator('.tcal-grid[data-view="week"]').waitFor()
    assert.ok((await sizes()).whole >= 7 * 196, 'a week gives each day room, and scrolls')
    await shot(page, '390-week')
    // The reader's own hours, under Set up, fit the width.
    await goto(page, '/calendar?tab=setup')
    await page.locator('.tcal-hours').scrollIntoViewIfNeeded()
    const hoursFit = await page.locator('.weekly-hours-day').evaluateAll((rows) => rows.every((entry) =>
      entry.scrollWidth <= entry.clientWidth + 1 && entry.getBoundingClientRect().right <= window.innerWidth))
    assert.ok(hoursFit, 'the working hours fit a phone')
    await shot(page, '390-own-hours', false)
    assert.deepEqual(errors, [])
    await close(context)
    check('390 px: names stay put above lanes that scroll sideways, even controls, own hours fit, no page sideways scroll')
  }

  // ── Czech ───────────────────────────────────────────────────────────────
  {
    const czech = await open({ width: 1280, language: 'cs' })
    await goto(czech.page, `/calendar?tab=team&day=${dayKey}`)
    await czech.page.getByRole('heading', { level: 1, name: cs.title }).waitFor()
    await row(czech.page, 'Tomas').getByText(cs.row.hidden).waitFor()
    assert.ok(await czech.page.locator('.tcal-free-row').getByText(cs.freeTime.title).isVisible())
    await shot(czech.page, '1280-czech')
    assert.deepEqual(czech.errors, [])
    await close(czech.context)
    check('1280 px: a Czech reader gets the Czech page')
  }

  // ── Doorways ────────────────────────────────────────────────────────────
  {
    const doorway = await open({ width: 1280 })
    // Another part of the calendar: a page of the Clients section that its introduction never covers.
    await goto(doorway.page, '/calendar?tab=setup')
    const calendarsToggle = doorway.page.getByRole('button', { name: sidebar.calendars, exact: true })
    const calendarsMenu = doorway.page.locator('#sidebar-nav-calendars')
    const overview = calendarsMenu.getByRole('link', { name: sidebar.calendarTeam, exact: true })
    await calendarsToggle.waitFor()
    assert.equal(await calendarsToggle.evaluate((button) => button.closest('section').nextElementSibling
      ?.querySelector('.sidebar-menu-header [data-menu-part="label"]')?.textContent), 'Outbox')
    assert.equal(await calendarsToggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await overview.count(), 0)
    await calendarsToggle.click()
    await overview.waitFor()
    await doorway.page.reload({ waitUntil: 'domcontentloaded' })
    await overview.waitFor()
    await calendarsToggle.click()
    await overview.waitFor({ state: 'detached' })
    await doorway.page.reload({ waitUntil: 'domcontentloaded' })
    await calendarsToggle.waitFor()
    assert.equal(await calendarsToggle.getAttribute('aria-expanded'), 'false')
    await calendarsToggle.click()
    await overview.click()
    await doorway.page.waitForURL(`${ADMIN_URL}/calendar?tab=team`)
    await doorway.page.locator('.tcal-grid[data-view="day"]').waitFor()
    assert.equal(await overview.getAttribute('aria-current'), 'page')
    // The reader's own account is listed below it, and opens their own week.
    const ownAccount = calendarsMenu.getByRole('link', { name: `owner@${SUFFIX}`, exact: true })
    await ownAccount.click()
    await doorway.page.locator('.tcal-grid[data-view="week"]').waitFor()
    await doorway.page.locator('.tcal-focus').getByText(`owner@${SUFFIX}`).waitFor()
    assert.equal(await doorway.page.locator('.tcal-row[data-self]').count(), 1)
    assert.equal(await doorway.page.locator('.tcal-row[data-state]').count(), 1, 'their own row alone')
    assert.equal(await ownAccount.getAttribute('aria-current'), 'page')
    assert.equal(await overview.getAttribute('aria-current'), null, 'one row is current at a time')
    await doorway.page.mouse.move(700, 600)
    await doorway.page.waitForTimeout(400)
    await shot(doorway.page, '1280-menu-account')
    await doorway.page.locator('.tcal-focus').getByRole('button', { name: en.nessie.showAll }).click()
    await doorway.page.waitForURL(`${ADMIN_URL}/calendar?tab=team`)
    await doorway.page.locator('.tcal-grid[data-view="day"]').waitFor()
    check('the Clients sidebar has Calendars: Team opens the page, and an own account opens the reader\'s week')

    await goto(doorway.page, '/settings/accounts?tab=mail')
    const panel = doorway.page.locator('section[aria-labelledby="calendar-sharing-title"]')
    await panel.getByRole('heading', { name: sharing.title }).waitFor()
    assert.equal(await panel.getByRole('radio').count(), 4, 'four levels, from guests to nothing')
    await panel.locator('[data-calendar-doorway]').click()
    await doorway.page.waitForURL(`${ADMIN_URL}/calendar?tab=team`)
    check('Settings › Connected accounts › Email offers four levels and opens the team\'s calendar')

    // A doorway elsewhere asks for a meeting once, with its guest.
    await goto(doorway.page, `/calendar?day=${dayKey}&schedule=1&guest=karel@acme.test`)
    const dialog = doorway.page.getByRole('dialog', { name: en.schedule.title })
    await dialog.waitFor()
    await doorway.page.waitForFunction(() => document.querySelector('#tcal-schedule-guests')?.value.includes('karel@acme.test'))
    assert.equal(new URL(doorway.page.url()).searchParams.get('schedule'), null, 'the request is consumed once')
    assert.deepEqual(doorway.errors, [])
    await close(doorway.context)
    check('an address asking for a meeting opens Schedule a meeting once, with its guest')
  }

  for (const width of [1280, 390]) {
    const { context, errors, page } = await open({ width })
    await checkMeetingAccess({ page, goto, en, dayKey, person: people.Jana.id })
    assert.deepEqual(errors, [])
    await close(context)
    check(`${width} px: meeting setup before typing, retry keeps the linked guest without a self row`)
  }

  // ── Calendars kept in Nessie ────────────────────────────────────────────
  {
    // Eva has no Google or Outlook calendar. She keeps hers in Nessie, with one event of her own.
    const { organizationId, teamId } = session.me.context
    const evaOwn = await prisma.nessieCalendar.create({ data: { organizationId, teamId, ownerKind: 'person',
      ownerUserId: people.Eva.id, name: '', createdByUserId: people.Eva.id } })
    await prisma.nessieCalendarEvent.create({ data: { calendarId: evaOwn.id, organizationId, teamId, title: 'Dentist',
      startsAt: new Date(at(14)), endsAt: new Date(at(15)), createdByUserId: people.Eva.id } })
    const withEva = await request(`/api/v1/comms/calendar/team-week?from=${from}&to=${to}`)
    const eva = withEva.json.data.people.find((person) => person.displayName === 'Eva')
    assert.equal(eva.calendar, 'connected', 'a person who keeps a calendar in Nessie is a person whose time is known')
    assert.deepEqual(eva.events.map((event) => [event.start, event.title]), [[at(14), undefined]],
      'and her own event is shown as far as she chose: only busy')
    check('the real API: a calendar kept in Nessie makes a person\'s time known, under their own choice')

    const { context, errors, page } = await open({ width: 1280 })
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await row(page, 'Eva').locator('.tcal-block[data-kind="busy"]').waitFor()
    assert.equal(await row(page, 'Eva').getAttribute('data-state'), 'shown')
    assert.ok(await page.locator('.tcal-free-row').getByText(
      en.freeTime.checked.replace('{{checked}}', '5').replace('{{total}}', '7')).isVisible(), 'Eva is counted now')
    // Calendars are kept under Set up; their events are drawn on the Team tab.
    const section = page.locator('[data-nessie-calendars]')
    const toTeam = async () => {
      await page.getByRole('tab', { name: plan.tab.team, exact: true }).click()
      await page.locator('.tcal-grid').waitFor()
      if (new URL(page.url()).searchParams.get('day') !== dayKey) await goto(page, `/calendar?tab=team&day=${dayKey}`)
    }
    await goto(page, `/calendar?tab=setup&part=calendars&day=${dayKey}`)
    await section.waitFor()
    assert.ok(await section.getByText(en.nessie.none).isVisible())
    assert.equal(await section.getByRole('button', { name: en.nessie.keepOwn }).count(), 0,
      'the reader has a provider calendar, so is not offered one of their own here')

    // A team calendar: created, and at once a row above the people.
    await section.getByPlaceholder(en.nessie.name).fill('Journey holidays')
    await section.getByRole('button', { name: en.nessie.create }).click()
    await section.locator('.tcal-calendars-list').getByText('Journey holidays').waitFor()
    await toTeam()
    const lane = page.locator('.tcal-calendar-row', { hasText: 'Journey holidays' })
    await lane.waitFor()
    assert.ok(await lane.getByText(en.nessie.kind.team).isVisible())

    // An event that names Eva and Jana, opened from the row's plus.
    await lane.getByRole('button', { name: en.nessie.addEventTo.replace('{{name}}', 'Journey holidays') }).click()
    const dialog = page.getByRole('dialog', { name: plan.new.event })
    await dialog.waitFor()
    await dialog.getByLabel(plan.field.title).fill('Offsite')
    // People are typed and picked, as the recipients of a message are.
    const toField = dialog.getByLabel(plan.field.who, { exact: true })
    for (const name of ['Eva', 'Jan']) {
      await toField.fill(name)
      await dialog.locator('button', { hasText: name }).first().waitFor()
      await toField.press('Enter')
    }
    assert.equal(await dialog.getByRole('checkbox').count(), 3, 'no checkbox per person: all day, everyone, away')
    await page.waitForTimeout(300)
    await shot(page, '1280-nessie-event-dialog', false)
    await dialog.getByRole('button', { name: plan.save.publish, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await lane.locator('.tcal-calendar-event', { hasText: 'Offsite' }).waitFor()
    // It takes Eva's time, with its title: it is the team's own calendar. Nobody else's row changes.
    await row(page, 'Eva').locator('.tcal-block[data-titled]', { hasText: 'Offsite' }).waitFor()
    assert.equal(await row(page, 'Petr').locator('.tcal-block[data-titled]').count(), 0)
    const offsite = await prisma.nessieCalendarEvent.findFirst({ where: { teamId, title: 'Offsite' } })
    assert.deepEqual([...offsite.attendeeUserIds].sort(), [people.Eva.id, people.Jana.id].sort())
    assert.equal(offsite.startsAt.toISOString(), at(9), 'a new event opens at nine on the day on screen')
    await page.locator('.tcal-toolbar').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot(page, '1280-nessie-calendars')
    check('1280 px: a team calendar is created and its event takes time from the people it names')

    // The menu lists the new calendar under Calendars; its row narrows the page to it, a week at a time.
    const journeyCalendar = await prisma.nessieCalendar.findFirst({ where: { teamId, name: 'Journey holidays' } })
    await page.getByRole('button', { name: sidebar.calendars, exact: true }).click()
    const menuRow = page.locator('#sidebar-nav-calendars').getByRole('link', { name: 'Journey holidays', exact: true })
    await menuRow.click()
    await page.waitForURL(`${ADMIN_URL}/calendar?tab=team&calendar=${journeyCalendar.id}&view=week`)
    await page.locator('.tcal-focus').getByText('Journey holidays').waitFor()
    assert.equal(await menuRow.getAttribute('aria-current'), 'page')
    // On the day of its event: its own lane, the two people the event names, and no "Free for all".
    await goto(page, `/calendar?tab=team&day=${dayKey}&calendar=${journeyCalendar.id}`)
    await page.locator('.tcal-focus').getByText('Journey holidays').waitFor()
    await lane.locator('.tcal-calendar-event', { hasText: 'Offsite' }).waitFor()
    assert.equal(await page.locator('.tcal-calendar-row').count(), 1)
    assert.deepEqual((await page.locator('.tcal-row[data-state] .tcal-who-name').allTextContents()).sort(), ['Eva', 'Jana'])
    assert.equal(await page.locator('.tcal-free-row').count(), 0)
    await page.waitForTimeout(300)
    await shot(page, '1280-menu-calendar')
    await page.locator('.tcal-focus').getByRole('button', { name: en.nessie.showAll }).click()
    await page.locator('.tcal-free-row').waitFor()
    assert.equal(new URL(page.url()).searchParams.get('calendar'), null)
    assert.equal(await page.locator('.tcal-row[data-state]').count(), 7)
    check('1280 px: the menu lists the calendar, and its row shows that calendar alone until Show all calendars')

    // Its block shows its card on hover and its details on press; Open leads to its own page, where it is changed.
    await lane.locator('.tcal-calendar-event', { hasText: 'Offsite' }).hover()
    await page.locator('.tcal-hover').getByText('Offsite').waitFor()
    assert.equal(await page.locator('.tcal-hover .tcal-card-face').count(), 2, 'the two people it names')
    await page.mouse.move(0, 0)
    await lane.locator('.tcal-calendar-event', { hasText: 'Offsite' }).click()
    const eventDetails = page.locator('.tcal-details')
    assert.deepEqual((await eventDetails.locator('.tcal-card-name').allTextContents()).sort(), ['Eva', 'Jana'])
    await eventDetails.getByRole('button', { name: en.nessie.event.open, exact: true }).click()
    await page.waitForURL(`${ADMIN_URL}/calendar/events/${offsite.id}`)
    await page.getByRole('button', { name: plan.edit.edit, exact: true }).click()
    const editing = page.getByRole('dialog', { name: plan.edit.event })
    await editing.getByLabel(plan.field.title).fill('Offsite, moved')
    await editing.getByRole('button', { name: plan.save.save, exact: true }).click()
    await editing.waitFor({ state: 'detached' })
    await page.getByRole('heading', { level: 1, name: 'Offsite, moved' }).waitFor()
    await page.getByRole('button', { name: plan.edit.remove, exact: true }).click()
    await page.getByText(plan.edit.removeTold).waitFor()
    await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: plan.edit.remove, exact: true }).click()
    await page.waitForURL(/\/calendar\?tab=mine|\/calendar$/u)
    await goto(page, `/calendar?tab=team&day=${dayKey}`)
    await page.locator('.tcal-calendar-row').first().waitFor()
    assert.equal(await page.locator('.tcal-calendar-event').count(), 0)
    assert.equal(await prisma.nessieCalendarEvent.count({ where: { teamId, title: { startsWith: 'Offsite' } } }), 0)

    // The calendar itself: a new name, then removal after a question.
    await goto(page, `/calendar?tab=setup&part=calendars&day=${dayKey}`)
    await section.waitFor()
    const listed = section.locator('.tcal-calendars-list > li')
    await listed.getByRole('button', { name: en.nessie.rename }).click()
    await listed.getByLabel(en.nessie.name).fill('Journey team')
    await listed.getByRole('button', { name: en.nessie.save }).click()
    await listed.getByText('Journey team').waitFor()
    await listed.getByRole('button', { name: en.nessie.remove, exact: true }).click()
    await listed.getByText(en.nessie.removeAsk.replace('{{name}}', 'Journey team')).waitFor()
    await listed.getByRole('button', { name: en.nessie.removeConfirm }).click()
    await listed.waitFor({ state: 'detached' })
    assert.equal(await prisma.nessieCalendar.count({ where: { teamId, ownerKind: 'team' } }), 0)
    assert.deepEqual(errors, [])
    await close(context)
    check('1280 px: an event is changed and removed, and a calendar renamed and removed, each removal after a question')
  }

  // Every read the browser made was the selected team's: nobody outside it appears.
  const seen = new Set(serverWeeks.flatMap((week) => week.roster.map((person) => person.displayName)))
  const expected = ['Jana', 'Petr', 'Lucie', 'Marek', 'Eva', 'Tomas']
  assert.equal([...seen].filter((name) => !expected.includes(name)).length, 1, 'only the reader besides the six')
  check('every week read named only this team\'s people')
} catch (error) {
  // What was on screen when it stopped, beside the pictures of what passed.
  const pages = browser.contexts().flatMap((context) => context.pages())
  for (const [index, page] of pages.entries()) {
    console.error(`  ✗ at ${page.url()}`)
    await page.screenshot({ path: resolve(evidence, `failed-${index}.png`) }).catch(() => {})
  }
  throw error
} finally {
  if (session) await cleanup(prisma, session).catch((error) => console.error('cleanup failed', error))
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`team-calendar: ${checks.length} checks passed; screenshots in ${evidence}`)
