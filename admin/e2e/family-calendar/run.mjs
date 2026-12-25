// The family Calendar's journey (`pnpm --filter @nessie/admin test:e2e:family-calendar`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family and seeds five more people into
// it: Oscar (shares everything, Google), Gran (only busy, Microsoft), Ella
// (shares nothing), and two children who sign in for real, Ben (10 to 12) and
// Lily (6 to 7). The owner also has a Microsoft account connected for mail
// only. Everything is the real API's answer: the roster, each stored choice,
// which calendar is hidden, the "Allow calendar" step, the family calendar's
// entries. The one thing a local install cannot do is reach Google or
// Microsoft, so the server reports those calendars `unavailable`; the journey
// then supplies, in the browser, the events the server would have returned
// under each person's choice (titles for Oscar, times only for Gran), as the
// API's own database test proves it does with recorded provider answers.
//
// A parent at 1280 px (seven days beside each other) and 390 px (one day, with
// the seven to choose from above it): the busy blocks, the clash said in a
// sentence, what the week covers, whose week, moving a week and back, an empty
// place on a day opening the form on that day, Home's "Add" opening the
// form on today, the form refusing to guess who an entry is for, the new entry
// marked with Undo, the sharing choice saving, and the Allow calendar request.
// Then Ben's own week and what his form tells him, Lily's one day reached from
// Home, Czech, and the work doorway in Settings › Connected accounts › Email.
// Screenshots go to FAMILY_CALENDAR_EVIDENCE_DIR, outside the checkout. Exit 0
// only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { clickTab, waitForSelectedTab } from '../navigation/lib/page.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily, setTeamInterface } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_CALENDAR_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_CALENDAR_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_CALENDAR_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-calendar')
const cs = catalog('cs', 'family-calendar')
const home = catalog('en-GB', 'family-home')
const work = catalog('en-GB', 'settingsConnections').calendarSharing
const KEY = 'calendar.teamVisibility'
const SUFFIX = 'family-calendar-journey.test'
const ENTRY = 'Journey: '

const checks = []
const pages = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }
const call = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body), method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  })
  return { status: response.status, json: await response.json().catch(() => null) }
}
/** The browser's clock in every context: nine in the morning, so what is seeded for later today is still ahead. */
const MORNING = (() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9) })()
const at = (day, hours, minutes = 0) =>
  new Date(MORNING.getFullYear(), MORNING.getMonth(), MORNING.getDate() + day, hours, minutes).toISOString()

/** Seed the people, their connections and their stored choices. */
const seed = async (prisma, family) => {
  const { organizationId, projectId, teamId } = family.me.context
  const ownerId = family.me.user.id
  await cleanup(prisma, family)
  const person = async (displayName, password) => {
    const salt = randomBytes(16).toString('hex')
    const user = await prisma.user.create({ data: { displayName, email: `${displayName.toLowerCase()}@${SUFFIX}`,
      ...(password ? { passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } : {}) } })
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId, userId: user.id } })
    return user
  }
  /** A child with an account of their own: signed in for real, in the family, marked through the parent's route. */
  const child = async (displayName, ageBand) => {
    const password = randomBytes(24).toString('hex')
    const user = await person(displayName, password)
    if (projectId) await prisma.projectMember.create({ data: { projectId, role: 'member', userId: user.id } })
    const session = await call('/api/auth/session', { body: { email: user.email, password }, method: 'POST' })
    assert.equal(session.status, 200, `${displayName} signs in`)
    const switched = await call('/api/auth/switch-context', { method: 'POST', token: session.json.data.token,
      body: { organizationId, teamId, ...(projectId ? { projectId } : {}) } })
    assert.equal(switched.status, 200, `${displayName} enters the family`)
    const marked = await call(`/api/v1/identity/people/${user.id}/supervision`, {
      body: { supervised: true, ageBand }, method: 'PUT', token: family.token })
    assert.equal(marked.status, 200, `${displayName} is marked a child`)
    return { id: user.id, token: switched.json.data.token }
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
  const choose = (userId, value) => prisma.scopedSetting.create({ data: {
    organizationId, scope: 'user', userId, key: KEY, value, updatedByUserId: userId } })
  const oscar = await person('Oscar')
  const gran = await person('Gran')
  const ella = await person('Ella')
  const ben = await child('Ben', '10-12')
  const lily = await child('Lily', '6-7')
  await connect(oscar.id, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `oscar@${SUFFIX}`)
  await connect(gran.id, 'microsoft', ['User.Read', 'Calendars.Read'], `gran@${SUFFIX}`)
  await connect(ella.id, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `ella@${SUFFIX}`)
  await connect(ownerId, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `sarah@${SUFFIX}`)
  const mailOnly = await connect(ownerId, 'microsoft', ['User.Read', 'Mail.Read'], `sarah.outlook@${SUFFIX}`)
  await choose(oscar.id, 'everything')
  // Gran never chose: only busy, the default.
  await choose(ella.id, 'nothing')
  return { oscar, gran, ella, ben, lily, mailOnly }
}

/** Entries on the family's own calendar, written by a parent through the real route. */
const seedEntries = async (family, people) => {
  const week = await call(`/api/v1/comms/calendar/team-week?from=${at(0, 0)}&to=${at(7, 0)}`, { token: family.token })
  const calendarId = week.json.data.calendars.find((calendar) => calendar.kind === 'team' && calendar.canChange)?.id
    ?? (await call('/api/v1/comms/calendars', { body: { kind: 'team', name: 'Family' }, method: 'POST', token: family.token })).json.data.id
  const add = async (title, start, end, attendees) => {
    const made = await call(`/api/v1/comms/calendars/${calendarId}/events`, { method: 'POST', token: family.token, body: {
      title: `${ENTRY}${title}`, start, end, allDay: false, away: false, everyone: attendees.length === 0, attendees } })
    assert.ok(made.status < 300, `${title} is written: ${made.status}`)
  }
  await add('Ballet', at(0, 16), at(0, 17), [people.lily.id])
  await add('Dinner', at(0, 18), at(0, 19), [])
  await add('Scouts', at(1, 17), at(1, 18, 30), [people.ben.id])
}

const cleanup = async (prisma, family) => {
  const { organizationId, teamId } = family.me.context
  const users = await prisma.user.findMany({ where: { email: { endsWith: `@${SUFFIX}` } }, select: { id: true } })
  const ids = users.map((user) => user.id)
  await prisma.nessieCalendarEvent.deleteMany({ where: { teamId, title: { startsWith: ENTRY } } })
  await prisma.commsConnection.deleteMany({ where: { organizationId, externalUserId: { endsWith: `@${SUFFIX}` } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: KEY } })
  if (ids.length > 0) {
    // A child's own conversations with helpers hold exactly them: they go before the accounts.
    await prisma.channel.deleteMany({ where: { organizationId, type: 'dm', members: { some: { userId: { in: ids } } } } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId, userId: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
  }
}

/** The events Google or Microsoft would have returned, as each choice lets the reader see them. */
const providerWeek = (from) => {
  const first = new Date(from)
  const time = (day, hours, minutes = 0) => {
    const date = new Date(first)
    date.setDate(date.getDate() + day)
    date.setHours(hours, minutes, 0, 0)
    return date.toISOString()
  }
  const date = (day) => {
    const value = new Date(first)
    value.setDate(value.getDate() + day)
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  return {
    self: [{ id: 's1', start: time(2, 19, 30), end: time(2, 21), allDay: false, title: "Parents' evening", location: 'Room 12' }],
    everything: [
      { id: 'e0', start: time(0, 8, 15), end: time(0, 8, 45), allDay: false, title: 'School run', location: "St Mary's" },
      { id: 'e1', start: time(1, 15, 30), end: time(1, 17, 15), allDay: false, title: 'Football practice', location: 'Rec ground' },
      { id: 'e2', start: time(2, 17), end: time(2, 18), allDay: false, title: 'Swimming lift' },
      { id: 'e3', start: time(2, 17, 30), end: time(2, 18, 30), allDay: false, title: 'Work call' },
      { id: 'e4', start: date(4), end: date(5), allDay: true, title: 'Away in Brno' },
    ],
    busy: [
      { id: 'e0', start: time(1, 10), end: time(1, 12), allDay: false },
      { id: 'e1', start: time(3, 14), end: time(3, 16), allDay: false },
    ],
  }
}

const fillProviderAnswers = (week) => {
  const answers = providerWeek(week.from)
  for (const person of week.people) {
    if (person.calendar !== 'unavailable') continue
    person.calendar = 'connected'
    person.events = person.self ? answers.self : answers[person.sharing] ?? []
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
let family
const serverWeeks = []
try {
  family = await prepareLocalFamily(api)
  const people = await seed(prisma, family)
  await seedEntries(family, people)
  console.log(`family-calendar: team ${family.teamId} (${family.origin})`)
  const request = (path, init = {}) => call(path, { ...init, token: family.token })

  const open = async ({ width, language = 'en-GB', token = family.token }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language, viewport: { width, height: 900 },
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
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
    // Never ahead of the real clock: before nine, that would have the sign-in expired already.
    await page.clock.setFixedTime(new Date(Math.min(Date.now(), MORNING.getTime())))
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    pages.push({ errors, page })
    return { context, errors, page }
  }
  const close = async ({ context, errors }) => {
    assert.deepEqual(errors, [])
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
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
  const storedChoice = async () => {
    const result = await request(`/api/v1/workflows/settings/scoped?keys=${KEY}&scope=user`)
    return result.json?.data?.settings?.find((setting) => setting.key === KEY)?.value ?? null
  }
  const until = async (read, wanted) => {
    for (let attempt = 0; attempt < 20 && await read() !== wanted; attempt += 1) await new Promise((done) => setTimeout(done, 250))
    assert.equal(await read(), wanted)
  }
  const journeyEntry = (title) => prisma.nessieCalendarEvent.findFirst({ where: { teamId: family.teamId, title } })
  const dayOf = (day) => at(day, 12).slice(0, 10)
  /** Brings one of the seven days forward on a phone; a wider screen shows them all. */
  const showDay = async (page, day) => {
    const strip = page.locator('.fam-day')
    if (await strip.count() === 0) return
    await strip.nth(day).click()
    await page.locator(`.fam-hours-day[data-day="${dayOf(day)}"]`).waitFor()
  }
  /** The blocks of somebody who shares only when they are busy. */
  const busyBlocks = (page, word = en.busy) => page.locator('.fam-block', { has: page.locator(`b:text-is("${word}")`) })
  /** Opens the form from the page's own Add and returns it. */
  const openForm = async (page) => {
    await page.getByRole('button', { name: en.entry.open, exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: en.entry.newTitle })
    await dialog.waitFor()
    return dialog
  }

  // ── What the server itself says, before any provider answer is filled in ──
  const direct = await request(`/api/v1/comms/calendar/team-week?from=${at(0, 0)}&to=${at(7, 0)}`)
  assert.equal(direct.status, 200)
  const byName = new Map(direct.json.data.people.map((person) => [person.displayName, person]))
  assert.equal(byName.get('Ella').calendar, 'hidden', 'nothing shared: hidden, and not read')
  assert.equal(byName.get('Oscar').calendar, 'unavailable', 'an unreadable calendar is unavailable, never an empty week')
  assert.equal(byName.get('Gran').sharing, 'busy', 'no choice made reads as only busy')
  const self = direct.json.data.people.find((person) => person.self)
  assert.ok(self.connections.some((connection) => connection.id === people.mailOnly.id && connection.state === 'needs_permission'))
  assert.equal(byName.get('Oscar').connections, undefined)
  check('the real API: Ella hidden, Oscar unavailable without his provider, Gran busy by default, the owner offered Allow calendar')

  for (const width of [1280, 390]) {
    const session = await open({ width })
    const { page } = session
    await goto(page, '/family/calendar')
    // The first page of a development server also waits for the server to build it.
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor({ timeout: 180_000 })
    await page.getByTestId('fcal-hours').waitFor()
    const phone = width === 390
    assert.equal(await page.locator('.fam-hours-day').count(), phone ? 1 : 7)
    assert.equal(await page.locator('.fam-hours-day[data-today]').count(), 1, 'the page opens on today')
    assert.equal(await page.locator('.fam-day').count(), phone ? 7 : 0, 'a phone chooses a day from a strip')
    await showDay(page, 1)
    await page.getByText('Football practice').waitFor()
    assert.equal(await busyBlocks(page).count(), phone ? 1 : 2, 'Gran shows as busy blocks')
    assert.equal(await page.getByText('Bridge club').count(), 0)
    await showDay(page, 2)
    const clash = await page.locator('.fam-notice[data-tone="alert"]').filter({ hasText: 'Work call' }).textContent()
    assert.ok(clash.includes('Oscar') && clash.includes('Swimming lift'), `the clash names him and both things: ${clash}`)
    assert.equal(await page.locator('.fam-block[data-clash]').count(), 2)
    const fresh = await page.getByTestId('fcal-fresh').textContent()
    for (const name of ['Oscar', 'Gran']) assert.ok(fresh.includes(en.freshness.theirs.replace('{{name}}', name)), fresh)
    assert.ok(fresh.includes(en.freshness.yours) && !fresh.includes('Ella'), `what the week covers, and not what it does not: ${fresh}`)
    assert.equal((await page.getByTestId('fcal-settings').textContent()).trim(), en.settings.attention)
    await shot(page, `${width}-week`)
    check(`${width} px: seven days from today, each person by their choice, the clash in a sentence, what the week covers`)

    // An empty place on a day opens the form on that day.
    const empty = page.locator(`.fam-hours-day[data-day="${dayOf(2)}"] .fam-hours-add`)
    await empty.click({ position: { x: 12, y: 12 } })
    await page.getByRole('dialog', { name: en.entry.newTitle }).waitFor()
    assert.equal(await page.getByTestId('fcal-entry-day').inputValue(), dayOf(2))
    await page.getByRole('button', { name: en.entry.cancel }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    check(`${width} px: a press on an empty place opens the form on that day`)

    await showDay(page, 1)
    await page.getByTestId('fcal-whose-person').filter({ hasText: 'Oscar' }).click()
    await page.getByRole('heading', { level: 1, name: en.whose.heading.replace('{{name}}', 'Oscar') }).waitFor()
    assert.equal(await busyBlocks(page).count(), 0, "Gran's time is not Oscar's week")
    assert.ok(await page.getByText('Football practice').isVisible())
    await showDay(page, 0)
    await page.getByText(`${ENTRY}Dinner`).waitFor()
    await shot(page, `${width}-oscars-week`)
    await page.getByTestId('fcal-whose-everyone').click()
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    check(`${width} px: a name shows one person's week, Everyone brings the family back`)

    const range = await page.getByTestId('fcal-range').textContent()
    await page.getByRole('button', { name: en.later }).click()
    await page.getByTestId('fcal-back-today').waitFor()
    assert.notEqual(await page.getByTestId('fcal-range').textContent(), range)
    await page.getByTestId('fcal-back-today').click()
    await page.waitForFunction((before) => document.querySelector('[data-testid="fcal-range"]')?.textContent === before, range)
    check(`${width} px: seven days later and back to today`)

    if (width === 1280) {
      // Home's "Add" on Today opens the form on today.
      await goto(page, '/family')
      await page.getByTestId('fhome-today-add').click()
      await page.getByRole('dialog', { name: en.entry.newTitle }).waitFor()
      assert.equal(await page.getByTestId('fcal-entry-day').inputValue(), at(0, 12).slice(0, 10))
      await page.getByRole('button', { name: en.entry.cancel }).click()
      check('1280 px: "Add something to today" on Home opens the form on today')

      // The form never guesses who an entry is for; a new entry is marked and can be undone.
      const dialog = await openForm(page)
      await dialog.getByLabel(en.entry.what).fill(`${ENTRY}Swimming`)
      await page.getByTestId('fcal-when-tomorrow').click()
      await page.getByTestId('fcal-add-time').click()
      await dialog.getByLabel(en.entry.from, { exact: true }).fill('17:00')
      await page.getByTestId('fcal-entry-save').click()
      assert.equal((await page.getByTestId('fcal-who-required').textContent()).trim(), en.entry.whoRequired)
      assert.equal(await journeyEntry(`${ENTRY}Swimming`), null, 'nothing is written until somebody is chosen')
      await page.getByTestId('fcal-who-person').filter({ hasText: 'Ella' }).click()
      await shot(page, `${width}-add-form`, false)
      await page.getByTestId('fcal-entry-save').click()
      await page.getByTestId('fcal-added').waitFor()
      await page.locator('.fam-block[data-marked]', { hasText: `${ENTRY}Swimming` }).waitFor()
      const written = await journeyEntry(`${ENTRY}Swimming`)
      assert.deepEqual(written.attendeeUserIds, [people.ella.id])
      assert.equal(written.everyone, false)
      assert.equal(new Date(written.startsAt).getHours(), 17)
      assert.equal(new Date(written.endsAt).getHours(), 18, 'an hour, unless the family says otherwise')
      await shot(page, `${width}-added`)
      await page.getByTestId('fcal-undo').click()
      await page.getByTestId('fcal-added').waitFor({ state: 'detached' })
      await until(async () => (await journeyEntry(`${ENTRY}Swimming`)) === null, true)
      check('1280 px: Who must be answered; the entry for Ella is written for her, marked, and Undo removes it')

      // The choice saves through the settings cascade when pressed.
      await page.getByTestId('fcal-settings').click()
      const settings = page.getByRole('dialog', { name: en.settings.title })
      await clickTab(page, en.sharing.title, en.sharing.nothing)
      await settings.getByText(en.sharing.nothingHelp).waitFor()
      await until(storedChoice, 'nothing')
      await shot(page, `${width}-settings`, false)
      await clickTab(page, en.sharing.title, en.sharing.busy)
      await until(storedChoice, 'busy')
      check('1280 px: what the family sees of your calendar saves, as the person\'s own setting')

      // Allow calendar asks Microsoft for the calendar on the existing account.
      let startBody = null
      await page.route('**/api/v1/comms/connections/microsoft/start', async (route) => {
        startBody = route.request().postDataJSON()
        await route.fulfill({ json: { data: { authorizeUrl: `${ADMIN_URL}/family/calendar?consent=journey` } } })
      })
      await settings.getByRole('button', { name: en.yours.allowCalendar }).click()
      await page.waitForURL(`${ADMIN_URL}/family/calendar?consent=journey`)
      assert.deepEqual(startBody, { capabilities: ['calendar.read'], connectionId: people.mailOnly.id })
      check('1280 px: Allow calendar asks for the calendar capability on the account already connected')
    }
    await close(session)
  }

  // ── Ben, 10 to 12: his own week, and a form that says who will see ──
  const ben = await open({ width: 390, token: people.ben.token })
  await goto(ben.page, '/family/calendar')
  await ben.page.getByRole('heading', { level: 1, name: en.myWeek }).waitFor()
  await ben.page.getByText(`${ENTRY}Dinner`).waitFor()
  await showDay(ben.page, 1)
  await ben.page.getByText(`${ENTRY}Scouts`).waitFor()
  assert.equal(await ben.page.getByText('Football practice').count(), 0, "Oscar's afternoon is not Ben's")
  assert.equal(await ben.page.getByTestId('fcal-whose-everyone').count(), 0, 'nobody else to choose')
  await shot(ben.page, '390-child-week')
  const benForm = await openForm(ben.page)
  assert.equal(await ben.page.getByTestId('fcal-who-everyone').count(), 0, 'a child adds to their own week')
  const audience = await ben.page.getByTestId('fcal-audience').textContent()
  assert.ok(audience.includes(en.entry.yours) && audience.includes('Gran'), `he is told who will see it: ${audience}`)
  await benForm.getByLabel(en.entry.what).fill(`${ENTRY}Chess club`)
  await shot(ben.page, '390-child-form', false)
  await ben.page.getByTestId('fcal-entry-save').click()
  await ben.page.getByTestId('fcal-added').waitFor()
  assert.deepEqual((await journeyEntry(`${ENTRY}Chess club`)).attendeeUserIds, [people.ben.id])
  await ben.page.getByTestId('fcal-undo').click()
  await until(async () => (await journeyEntry(`${ENTRY}Chess club`)) === null, true)
  await close(ben)
  check('390 px, a child of 10 to 12: My week holds what is his and everyone\'s; his entry is for him and he is told who sees it')

  // ── Lily, 6 to 7: one day, reached from Home ──
  const lily = await open({ width: 390, token: people.lily.token })
  await goto(lily.page, '/family')
  const doorway = lily.page.getByTestId('fhome-today-week')
  assert.equal((await doorway.textContent()).trim(), home.today.day)
  await doorway.click()
  await lily.page.getByRole('heading', { level: 1, name: en.myDay }).waitFor()
  const cards = lily.page.getByTestId('fcal-young-card')
  await cards.first().waitFor()
  assert.deepEqual(await cards.locator('.fcal-young-title').allTextContents(), [`${ENTRY}Ballet`, `${ENTRY}Dinner`])
  assert.ok((await cards.first().textContent()).includes(en.young.next), 'the first thing still to come is Next')
  assert.equal(await lily.page.getByText(`${ENTRY}Scouts`).count(), 0, "Ben's tomorrow is not Lily's day")
  assert.ok(await lily.page.getByTestId('fcal-young-ask').isVisible())
  assert.equal(await lily.page.getByRole('button', { name: en.entry.open, exact: true }).count(), 0, 'nothing to add or change')
  await shot(lily.page, '390-young-day')
  await close(lily)
  check('390 px, a child of 6 to 7: Today on Home opens My day, with what is still to come and a grown-up to ask')

  const czech = await open({ width: 390, language: 'cs' })
  await goto(czech.page, '/family/calendar')
  await czech.page.getByRole('heading', { level: 1, name: cs.title }).waitFor()
  await showDay(czech.page, 1)
  await busyBlocks(czech.page, cs.busy).first().waitFor()
  await czech.page.getByTestId('fcal-back-today').filter({ hasText: cs.today }).waitFor()
  await shot(czech.page, '390-czech')
  await close(czech)
  check('390 px: a Czech reader gets the Czech page')

  // The work doorway: the same choice, beside the accounts, in a work team.
  setTeamInterface(family.teamId, 'work')
  for (const width of [1280, 390]) {
    const session = await open({ width })
    await goto(session.page, '/settings/accounts?tab=mail')
    const panel = session.page.locator('section[aria-labelledby="calendar-sharing-title"]')
    await panel.getByRole('heading', { name: work.title }).waitFor()
    await panel.scrollIntoViewIfNeeded()
    // 1280 opens on the family page's last choice; 390 on the one 1280 made here.
    const expected = width === 1280 ? work.busy : work.everything
    await waitForSelectedTab(session.page, work.title, expected)
    assert.ok(await panel.getByRole('button', { name: work.allowCalendar }).isVisible())
    if (width === 1280) {
      await clickTab(session.page, work.title, work.everything)
      await until(storedChoice, 'everything')
    }
    await shot(session.page, `${width}-work-doorway`)
    await close(session)
  }
  check('the work doorway: Settings › Connected accounts › Email draws the same choice and Allow calendar')

  // Every read the browser made was the selected team's: nobody outside it appears.
  const members = await prisma.teamMember.findMany({ where: { teamId: family.teamId }, select: { user: { select: { displayName: true } } } })
  const inTeam = new Set(members.map((member) => member.user.displayName))
  const seen = new Set(serverWeeks.flatMap((week) => week.people.map((person) => person.displayName)))
  assert.ok(seen.has('Oscar') && seen.has('Ella'))
  assert.deepEqual([...seen].filter((name) => !inTeam.has(name)), [], 'only people of this family')
  check('every week read named only this family\'s people')
} catch (error) {
  // The screen as it stood when a check failed, beside the evidence.
  const last = pages.findLast(({ page }) => !page.isClosed())
  if (last) {
    console.error(`family-calendar: failed at ${last.page.url()}`, last.errors)
    await last.page.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  if (family) {
    setTeamInterface(family.teamId, 'family')
    await cleanup(prisma, family).catch((error) => console.error('cleanup failed', error))
  }
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-calendar: ${checks.length} checks passed; screenshots in ${evidence}`)
