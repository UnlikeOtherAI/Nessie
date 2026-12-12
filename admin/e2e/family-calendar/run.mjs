// The family Calendar's journey (`pnpm --filter @nessie/admin test:e2e:family-calendar`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family and seeds three more people into
// it: Tom (shares everything, Google), Gran (only busy, Microsoft) and Ella
// (shares nothing). The owner also has a Microsoft account connected for mail
// only. Everything is the real API's answer: the roster, each stored choice,
// which calendar is hidden, the "Allow calendar" step, the dated items. The one
// thing a local install cannot do is reach Google or Microsoft, so the server
// reports those calendars `unavailable`; the journey then supplies, in the
// browser, the events the server would have returned under each person's
// choice (titles for Tom, times only for Gran), as the API's own database test
// proves it does with recorded provider answers.
//
// At 1280 and 390 px it checks the week, the busy blocks, the clash, today,
// the quiet lines, week navigation, the choice saving through the settings
// cascade, an item added for Ella through the task writer showing in the week,
// the Allow calendar request, Czech, and the work doorway in Settings ›
// Connected accounts › Email. Screenshots go to FAMILY_CALENDAR_EVIDENCE_DIR,
// outside the checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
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
const work = catalog('en-GB', 'settingsConnections').calendarSharing
const KEY = 'calendar.teamVisibility'
const SUFFIX = 'family-calendar-journey.test'

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

/** Seed the three people, their connections and their stored choices. */
const seed = async (prisma, family) => {
  const { organizationId, teamId } = family.me.context
  const ownerId = family.me.user.id
  await cleanup(prisma, family)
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
  const choose = (userId, value) => prisma.scopedSetting.create({ data: {
    organizationId, scope: 'user', userId, key: KEY, value, updatedByUserId: userId } })
  const tom = await person('Tom')
  const gran = await person('Gran')
  const ella = await person('Ella')
  await connect(tom.id, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `tom@${SUFFIX}`)
  await connect(gran.id, 'microsoft', ['User.Read', 'Calendars.Read'], `gran@${SUFFIX}`)
  await connect(ella.id, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `ella@${SUFFIX}`)
  await connect(ownerId, 'google', ['https://www.googleapis.com/auth/calendar.readonly'], `sarah@${SUFFIX}`)
  const mailOnly = await connect(ownerId, 'microsoft', ['User.Read', 'Mail.Read'], `sarah.outlook@${SUFFIX}`)
  await choose(tom.id, 'everything')
  // Gran never chose: only busy, the default.
  await choose(ella.id, 'nothing')
  return { tom, gran, ella, mailOnly }
}

const cleanup = async (prisma, family) => {
  const { organizationId } = family.me.context
  const users = await prisma.user.findMany({ where: { email: { endsWith: `@${SUFFIX}` } }, select: { id: true } })
  const ids = users.map((user) => user.id)
  await prisma.task.deleteMany({ where: { organizationId, title: { startsWith: 'Journey: ' } } })
  await prisma.commsConnection.deleteMany({ where: { organizationId, externalUserId: { endsWith: `@${SUFFIX}` } } })
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: KEY } })
  if (ids.length > 0) await prisma.user.deleteMany({ where: { id: { in: ids } } })
}

/** The events Google or Microsoft would have returned, as each choice lets the reader see them. */
const providerWeek = (from) => {
  const monday = new Date(from)
  const at = (day, hours, minutes = 0) => {
    const date = new Date(monday)
    date.setDate(date.getDate() + day)
    date.setHours(hours, minutes, 0, 0)
    return date.toISOString()
  }
  const date = (day) => {
    const value = new Date(monday)
    value.setDate(value.getDate() + day)
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  return {
    self: [{ id: 's1', start: at(2, 19, 30), end: at(2, 21), allDay: false, title: "Parents' evening", location: 'Room 12' }],
    everything: [
      { id: 'e0', start: at(0, 8, 15), end: at(0, 8, 45), allDay: false, title: 'School run', location: "St Mary's" },
      { id: 'e1', start: at(1, 15, 30), end: at(1, 17, 15), allDay: false, title: 'Football practice', location: 'Rec ground' },
      { id: 'e2', start: at(2, 17), end: at(2, 18), allDay: false, title: 'Swimming lift' },
      { id: 'e3', start: at(2, 17, 30), end: at(2, 18, 30), allDay: false, title: 'Work call' },
      { id: 'e4', start: date(4), end: date(5), allDay: true, title: 'Away in Brno' },
    ],
    busy: [
      { id: 'e0', start: at(1, 10), end: at(1, 12), allDay: false },
      { id: 'e1', start: at(3, 14), end: at(3, 16), allDay: false },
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
  console.log(`family-calendar: team ${family.teamId} (${family.origin})`)

  const request = async (path, init = {}) => {
    const response = await fetch(`${API_URL}${path}`, { ...init, headers: {
      authorization: `Bearer ${family.token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } })
    return { status: response.status, json: await response.json().catch(() => null) }
  }

  const open = async ({ width, language = 'en-GB' }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language, viewport: { width, height: 900 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), family.token)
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
  const storedChoice = async () => {
    const result = await request(`/api/v1/workflows/settings/scoped?keys=${KEY}&scope=user`)
    return result.json?.data?.settings?.find((setting) => setting.key === KEY)?.value ?? null
  }

  // ── What the server itself says, before any provider answer is filled in ──
  const { from, to } = (() => {
    const monday = new Date()
    monday.setHours(0, 0, 0, 0)
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
    const sunday = new Date(monday)
    sunday.setDate(sunday.getDate() + 7)
    return { from: monday.toISOString(), to: sunday.toISOString() }
  })()
  const direct = await request(`/api/v1/comms/calendar/team-week?from=${from}&to=${to}`)
  assert.equal(direct.status, 200)
  const byName = new Map(direct.json.data.people.map((person) => [person.displayName, person]))
  assert.equal(byName.get('Ella').calendar, 'hidden', 'nothing shared: hidden, and not read')
  assert.equal(byName.get('Tom').calendar, 'unavailable', 'an unreadable calendar is unavailable, never an empty week')
  assert.equal(byName.get('Gran').sharing, 'busy', 'no choice made reads as only busy')
  const self = direct.json.data.people.find((person) => person.self)
  assert.ok(self.connections.some((connection) => connection.id === people.mailOnly.id && connection.state === 'needs_permission'))
  assert.equal(byName.get('Tom').connections, undefined)
  check('the real API: Ella hidden, Tom unavailable without his provider, Gran busy by default, the owner offered Allow calendar')

  for (const width of [1280, 390]) {
    const phone = width === 390
    const { context, errors, page } = await open({ width })
    await goto(page, '/family/calendar')
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await page.locator('.fcal-people').waitFor()
    if (phone) {
      assert.equal(await page.locator('.fcal-strip-day').count(), 7)
      assert.equal(await page.locator('.fcal-day').count(), 1)
      assert.equal(await page.locator('.fcal-strip-day[aria-checked="true"][data-today]').count(), 1, 'today is chosen first')
    } else {
      assert.equal(await page.locator('.fcal-week > .fcal-day').count(), 7)
      assert.equal(await page.locator('.fcal-day[data-today]').count(), 1)
      assert.ok(await page.getByText('Football practice').isVisible())
      assert.ok(await page.locator('.fcal-entry[data-busy]').count() >= 2, 'Gran shows as busy blocks')
      assert.equal(await page.locator('.fcal-entry[data-busy] .fcal-entry-title').first().textContent(), en.busy)
      assert.ok(await page.locator('.fcal-entry[data-clash]').count() >= 2, 'Tom is in two places on Wednesday')
      assert.ok(await page.locator('.fcal-day-clashes').count() >= 1)
      assert.equal(await page.getByText('Bridge club').count(), 0)
    }
    const peopleCard = page.locator('.fcal-people')
    assert.ok(await peopleCard.getByText(en.people.hidden.replace('{{name}}', 'Ella')).isVisible())
    assert.ok(await peopleCard.getByText(en.people.busyOnly).isVisible())
    assert.ok(await page.getByRole('button', { name: en.yours.allowCalendar }).isVisible())
    await shot(page, `${width}-week`)
    check(`${width} px: the week draws each person by their choice, with today, the clash and the quiet lines`)

    if (phone) {
      // Wednesday holds the clash.
      await page.locator('.fcal-strip-day').nth(2).click()
      await page.locator('.fcal-entry[data-clash]').first().waitFor()
      assert.ok(await page.getByText('Work call').isVisible())
      await shot(page, `${width}-wednesday`)
      check('390 px: choosing a day in the strip shows that day, its clash marked')
    }

    const range = await page.locator('.fcal-range').textContent()
    await page.getByRole('button', { name: en.nextWeek }).click()
    await page.waitForFunction((before) => document.querySelector('.fcal-range')?.textContent !== before, range)
    await page.getByRole('button', { name: en.thisWeek }).click()
    await page.waitForFunction((before) => document.querySelector('.fcal-range')?.textContent === before, range)
    check(`${width} px: next week and back to this week`)

    if (!phone) {
      // The choice saves through the settings cascade when pressed.
      const choice = page.locator('.fcal-yours [role="radiogroup"]')
      await choice.getByRole('radio', { name: en.sharing.nothing }).click()
      await page.getByText(en.sharing.nothingHelp).waitFor()
      for (let attempt = 0; attempt < 20 && await storedChoice() !== 'nothing'; attempt += 1) await page.waitForTimeout(250)
      assert.equal(await storedChoice(), 'nothing')
      await shot(page, `${width}-sharing-nothing`, false)
      await choice.getByRole('radio', { name: en.sharing.busy }).click()
      for (let attempt = 0; attempt < 20 && await storedChoice() !== 'busy'; attempt += 1) await page.waitForTimeout(250)
      assert.equal(await storedChoice(), 'busy')
      check('1280 px: what the family sees of your calendar saves, as the person\'s own setting')

      // Add a dated item for Ella; it is a real ticket, drawn from the real read.
      await page.getByRole('button', { name: en.add.open }).first().click()
      const dialog = page.getByRole('dialog', { name: en.add.title })
      await dialog.waitFor()
      await dialog.getByLabel(en.add.what).fill('Journey: Swimming')
      await dialog.getByLabel(en.add.time).fill('17:00')
      await dialog.getByLabel(en.add.who).selectOption({ label: 'Ella' })
      await shot(page, `${width}-add-dialog`, false)
      const created = page.waitForResponse((response) => response.url().endsWith('/api/v1/tasks') && response.request().method() === 'POST')
      await dialog.getByRole('button', { name: en.add.save }).click()
      assert.equal((await created).status(), 201)
      await dialog.waitFor({ state: 'detached' })
      await page.locator('.fcal-entry[data-kind="item"]', { hasText: 'Journey: Swimming' }).waitFor()
      const task = await prisma.task.findFirst({ where: { title: 'Journey: Swimming' } })
      assert.equal(task.assigneeUserId, people.ella.id)
      assert.equal(new Date(task.dueDate).getHours(), 17)
      await shot(page, `${width}-week-with-item`)
      check('1280 px: an item added for Ella is a dated ticket, and shows in the week in her colour')

      // Allow calendar asks Microsoft for the calendar on the existing account.
      let startBody = null
      await page.route('**/api/v1/comms/connections/microsoft/start', async (route) => {
        startBody = route.request().postDataJSON()
        await route.fulfill({ json: { data: { authorizeUrl: `${ADMIN_URL}/family/calendar?consent=journey` } } })
      })
      await page.getByRole('button', { name: en.yours.allowCalendar }).click()
      await page.waitForURL(`${ADMIN_URL}/family/calendar?consent=journey`)
      assert.deepEqual(startBody, { capabilities: ['calendar.read'], connectionId: people.mailOnly.id })
      check('1280 px: Allow calendar asks for the calendar capability on the account already connected')
    }
    assert.deepEqual(errors, [])
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }

  const czech = await open({ width: 390, language: 'cs' })
  await goto(czech.page, '/family/calendar')
  await czech.page.getByRole('heading', { level: 1, name: cs.title }).waitFor()
  await czech.page.locator('.fcal-strip-day').nth(1).click()
  await czech.page.locator('.fcal-entry[data-busy]').first().waitFor()
  assert.equal(await czech.page.locator('.fcal-entry[data-busy] .fcal-entry-title').first().textContent(), cs.busy)
  await shot(czech.page, '390-czech-tuesday')
  assert.deepEqual(czech.errors, [])
  await czech.context.unrouteAll({ behavior: 'ignoreErrors' })
  await czech.context.close()
  check('390 px: a Czech reader gets the Czech page')

  // The work doorway: the same choice, beside the accounts, in a work team.
  setTeamInterface(family.teamId, 'work')
  for (const width of [1280, 390]) {
    const doorway = await open({ width })
    await goto(doorway.page, '/settings/accounts?tab=mail')
    const panel = doorway.page.locator('section[aria-labelledby="calendar-sharing-title"]')
    await panel.getByRole('heading', { name: work.title }).waitFor()
    await panel.scrollIntoViewIfNeeded()
    // 1280 opens on the family page's last choice; 390 on the one 1280 made here.
    const expected = width === 1280 ? work.busy : work.everything
    await waitForSelectedTab(doorway.page, work.title, expected)
    assert.ok(await panel.getByRole('button', { name: work.allowCalendar }).isVisible())
    if (width === 1280) {
      await clickTab(doorway.page, work.title, work.everything)
      for (let attempt = 0; attempt < 20 && await storedChoice() !== 'everything'; attempt += 1) await doorway.page.waitForTimeout(250)
      assert.equal(await storedChoice(), 'everything')
    }
    await shot(doorway.page, `${width}-work-doorway`)
    assert.deepEqual(doorway.errors, [])
    await doorway.context.unrouteAll({ behavior: 'ignoreErrors' })
    await doorway.context.close()
  }
  check('the work doorway: Settings › Connected accounts › Email draws the same choice and Allow calendar')

  // Every read the browser made was the selected team's: nobody outside it appears.
  const seen = new Set(serverWeeks.flatMap((week) => week.people.map((person) => person.displayName)))
  assert.deepEqual([...seen].filter((name) => !['Tom', 'Gran', 'Ella'].includes(name)).length, 1, 'only the owner besides the three')
  check('every week read named only this family\'s people')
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
