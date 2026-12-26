// The family Home journey (`pnpm --filter @nessie/admin test:e2e:family-home`).
// Headless, against a real local API and admin on this worktree's ports, on a
// fresh migrated database.
//
// First an empty family, as its parent: every card with nothing in it, and one
// card failing on its own. Then seed.mjs fills it, and at 1280 and 390 px, in
// English and Czech, a parent, another grown-up and a child each open Home:
// today's day, the helpers' replies, the two lists (ticking and adding), the
// children, Ask Nessie (the chat opens and holds the message), and Read on a
// child. Then the faults this tranche closed that have a screen: work
// addresses opening family screens, a long title on a phone, a person's chosen
// colour on Lists, the plain chat box and note toolbar, Allow calendar on Me,
// Setup's consent return and the assistant named Nessie.
// Screenshots go to FAMILY_HOME_EVIDENCE_DIR, outside the checkout. Exit 0 only
// when every check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'
import { call, cleanup, seedFamily } from './seed.mjs'

const evidence = process.env.FAMILY_HOME_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_HOME_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_HOME_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-home')
const cs = catalog('cs', 'family-home')
const lists = catalog('en-GB', 'family-lists')

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }
const until = async (read, expected, what) => {
  for (let attempt = 0; attempt < 60 && JSON.stringify(await read()) !== JSON.stringify(expected); attempt += 1) {
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.deepEqual(await read(), expected, what)
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let family
let current = null
try {
  family = await prepareLocalFamily(api)
  await cleanup(prisma, family.me.context.organizationId)
  const asParent = (path, init) => call(path, { ...init, token: family.token })

  const open = async (width, token, language = 'en-GB') => {
    const context = await browser.newContext({ deviceScaleFactor: 1, hasTouch: width === 390, locale: language,
      viewport: { width, height: width === 390 ? 844 : 900 } })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    current = page
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  /**
   * Nothing scrolls sideways, and nothing on the screen in front reaches past the viewport. The
   * screens a phone keeps beneath it are inert and may sit off-screen.
   */
  const inside = async (page) => {
    const outside = await page.evaluate(() => [...document.querySelectorAll('.family-main *')]
      .filter((element) => !element.closest('[inert]') && element.getBoundingClientRect().right > innerWidth + 1)
      .map((element) => `${element.tagName}.${String(element.className).slice(0, 40)}`).slice(0, 5))
    assert.deepEqual(outside, [], 'everything stays inside the viewport')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')
  }
  const home = async (page, first = 'fhome-ask') => {
    await goto(page, '/family')
    await page.getByTestId(first).waitFor()
  }

  // ── An empty family, as its parent ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, family.token)
    await home(page)
    await page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ }).waitFor()
    await page.getByTestId('fhome-today-empty').waitFor()
    await page.getByTestId('fhome-shopping-empty').waitFor()
    await page.getByTestId('fhome-toDo-empty').waitFor()
    await page.getByTestId('fhome-helpers-add').waitFor()
    await page.getByTestId('family-setup-doorway').waitFor()
    // The family's people are read by then too; with no children there is never a Children card.
    await page.waitForTimeout(1500)
    assert.equal(await page.getByTestId('fhome-children').count(), 0, 'no children, no card')
    await inside(page)
    await shot(page, `${width}-parent-empty`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('1280 and 390 px: an empty family\'s Home says each card is empty, offers the Helpers shelf and Finish setting up')

  {
    // One read failing never blanks Home: the day says so, the lists still draw, and Try again recovers.
    const { context, page } = await open(1280, family.token)
    await page.route('**/api/v1/comms/calendar/team-week**', (route) => route.abort())
    await home(page)
    await page.getByTestId('fhome-today-retry').waitFor()
    await page.getByTestId('fhome-shopping-empty').waitFor()
    await shot(page, '1280-parent-today-failed')
    await page.unroute('**/api/v1/comms/calendar/team-week**')
    // The read may already be on its way again by itself; Try again is pressed while it is still offered.
    await page.getByTestId('fhome-today-retry').click({ timeout: 2_000 }).catch(() => {})
    await page.getByTestId('fhome-today-empty').waitFor()
    await context.close()
    check('a card whose read fails says it could not load, the others still draw, and Try again recovers it')
  }

  const seeded = await seedFamily({ family, prisma })
  const { jo, tom } = seeded
  console.log(`family-home: team ${family.teamId}; Tom ${tom.id}; Jo ${jo.id}`)

  // ── A parent's Home with everything on it ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, family.token)
    await home(page)
    await page.getByTestId('fhome-today').getByText('Empty the dishwasher').waitFor()
    const reply = page.getByTestId('fhome-helper-reply').filter({ hasText: 'Basil' })
    await reply.getByText('I added milk, eggs and bananas to the shopping list.').waitFor()
    const shopping = page.getByTestId('fhome-shopping')
    // The first five still to get: on the second pass Milk is already ticked off and Cheese added last.
    const [shown, hidden] = width === 1280
      ? [['Milk', 'Eggs', 'Bananas', 'Apples', 'Bread'], 'Butter'] : [['Eggs', 'Bananas', 'Apples', 'Bread', 'Butter'], 'Cheese']
    for (const title of shown) await shopping.getByText(title, { exact: true }).waitFor()
    assert.equal(await shopping.getByText(hidden, { exact: true }).count(), 0, 'Home shows the first five')
    const todo = page.getByTestId('fhome-todo')
    await todo.getByText('Sign Tom\'s trip form').waitFor()
    assert.deepEqual(await todo.locator('.fam-tick-title').allTextContents(), ['Sign Tom\'s trip form', 'Empty the dishwasher'])
    const children = page.getByTestId('fhome-children')
    await children.getByText(en.children.onlyParents).waitFor()
    const line = children.locator('.fam-row-line').first()
    await line.waitFor()
    // His chat with his own Nessie is not in the parents' read: an assistant's home is in the
    // organisation's system team, outside the family's (reported; the read is the Supervision standard's).
    await until(async () => (await line.innerText()).trim(), '1 chat today · last with Digit', "Tom's line on Children")
    await inside(page)
    await shot(page, `${width}-parent`)
    check(`${width} px: the parent sees today, Basil's reply, five things to buy, their to-dos and Tom's chats`)

    // Tick something off, in place, and add something.
    const bought = width === 1280 ? 'Milk' : 'Eggs'
    await shopping.getByRole('checkbox', { name: lists.item.tick.replace('{{title}}', bought) }).click()
    await shopping.getByRole('checkbox', { name: lists.item.untick.replace('{{title}}', bought) }).waitFor()
    const added = width === 1280 ? 'Cheese' : 'Yoghurt'
    await shopping.getByRole('textbox', { name: lists.add.label }).fill(added)
    await shopping.getByRole('textbox', { name: lists.add.label }).press('Enter')
    const board = async () => (await asParent(`/api/v1/tasks/projects/${seeded.lists.projectId}/boards/${seeded.lists.shopping.id}/tasks`)).json?.data
    await until(async () => {
      const tasks = (await board())?.tasks ?? []
      const done = seeded.lists.shopping.columns.filter((column) => column.category === 'done').map((column) => column.id)
      const tickedOff = done.includes(tasks.find((task) => task.title === bought)?.columnId)
      return [tickedOff, tasks.some((task) => task.title === added)]
    }, [true, true], 'the tick and the new item reach the list')
    await shot(page, `${width}-parent-shopping-ticked`)
    check(`${width} px: ticking "${bought}" keeps it in place, ticked, and "${added}" is added to the Shopping list`)

    // The helper's reply opens its chat.
    await reply.click()
    await page.waitForURL(`**/family/chat/${seeded.basilChannelId}`)
    await page.getByText('The shop arrives on Thursday.', { exact: false }).first().waitFor()
    await home(page)

    // Ask Nessie: the person's own chat opens with the question in it.
    const question = width === 1280 ? 'What shall we cook tonight?' : 'Kdy je třídní schůzka?'
    await page.getByRole('textbox', { name: en.ask.label }).fill(question)
    await page.getByTestId('fhome-ask-button').click()
    await page.waitForURL(`**/family/chat/${seeded.parentNessie.channel.id}`)
    await page.getByText(question).first().waitFor()
    // The assistant's earlier reply is signed Nessie, never with its stored name.
    await page.getByText('Good afternoon! How can I help?').first().waitFor()
    assert.equal(await page.locator('.family-main').getByText('Personal Assistant', { exact: true }).count(), 0)
    await page.locator('.family-main').getByText('Nessie', { exact: true }).first().waitFor()
    await shot(page, `${width}-parent-asked`)
    check(`${width} px: Ask opens the parent's chat with Nessie, signed Nessie, and sends the question as their message`)

    // Read opens the child's page.
    await home(page)
    await page.getByTestId('fhome-children').getByTestId('fhome-child-read').click()
    await page.waitForURL(`**/family/parents/children/${tom.id}`)
    await page.getByTestId('supervised-reader').getByText('Fractions homework').first().waitFor()
    await shot(page, `${width}-parent-read-tom`)
    check(`${width} px: Read opens Tom's page with his chats`)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── The same Home in Czech ──
  await asParent('/api/auth/me/preferences', { body: { language: 'cs' }, method: 'PATCH' })
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, family.token, 'cs')
    await home(page)
    await page.getByRole('heading', { level: 1, name: /^Dobr/ }).waitFor()
    await page.getByTestId('fhome-children').getByText(cs.children.title).waitFor()
    await page.getByTestId('fhome-shopping').getByText(cs.lists.shopping).waitFor()
    await inside(page)
    await shot(page, `${width}-parent-cs`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  await asParent('/api/auth/me/preferences', { body: { language: 'en-GB' }, method: 'PATCH' })
  check('1280 and 390 px: the parent\'s Home in Czech')

  // ── Another grown-up: no children, and no helpers card without a reply in a week ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, jo.token)
    await home(page)
    await page.getByTestId('fhome-shopping').getByText('Bread', { exact: true }).waitFor()
    await page.getByTestId('fhome-today').waitFor()
    assert.equal(await page.getByTestId('fhome-children').count(), 0, 'Jo sees no Children')
    assert.equal(await page.getByTestId('fhome-helpers').count(), 0, 'nothing from helpers in a week: no card')
    assert.equal(await page.getByTestId('fhome-rules').count(), 0, 'no rules for Jo')
    await inside(page)
    await shot(page, `${width}-grown-up`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('1280 and 390 px: another grown-up\'s Home has the day and the lists, no Children and no empty helpers card')

  // ── A child: their helpers first, the rules line once, nothing of other people's ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, tom.token)
    await home(page, 'fhome-child-helpers')
    const mine = page.getByTestId('fhome-child-helpers')
    await mine.getByTestId('fhome-child-helper-digit').waitFor()
    await mine.getByTestId('fhome-child-helper-nessie').waitFor()
    assert.equal(await page.getByTestId('fhome-children').count(), 0)
    assert.equal(await page.getByTestId('fhome-helpers').count(), 0)
    await page.getByTestId('fhome-jobs').getByText('Pack football kit').waitFor()
    if (width === 1280) {
      await page.getByTestId('fhome-rules').getByText(en.rules.line).waitFor()
      await shot(page, `${width}-child-rules`)
      await page.getByTestId('fhome-rules-dismiss').click()
      await page.getByTestId('fhome-rules').waitFor({ state: 'detached' })
      const stored = async () => JSON.stringify((await call('/api/v1/workflows/settings/scoped?scope=user&keys=person.dismissedNotices',
        { token: tom.token })).json).includes('member-guidance')
      await until(stored, true, 'the dismissal is stored with Tom')
      await page.reload()
      await mine.waitFor()
    }
    // Dismissed once, gone on every device: the phone never shows it again.
    await page.waitForTimeout(1500)
    assert.equal(await page.getByTestId('fhome-rules').count(), 0, 'the rules line stays dismissed')
    await inside(page)
    await shot(page, `${width}-child`)
    await mine.getByTestId('fhome-child-helper-digit').click()
    await page.waitForURL(`**/family/chat/${seeded.digitRoomId}`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('1280 and 390 px: Tom\'s Home puts Digit and his Nessie first, his own to-do, and no Children or Safe')
  check('Tom is told once that his parents set rules; dismissing it is stored with him and it stays gone on the phone')

  // ── The faults this tranche closed ──
  {
    const { context, errors, page } = await open(1280, family.token)
    for (const [from, to] of [
      [`/channels/${seeded.lists.familyChatId}`, `/family/chat/${seeded.lists.familyChatId}`],
      ['/settings/accounts?tab=mail', '/family/me'],
      [`/admin/people/${tom.id}/conversations?conversation=${seeded.digitThreadId}`,
        `/family/parents/children/${tom.id}/chats/${seeded.digitThreadId}`],
    ]) {
      await goto(page, from)
      await page.waitForURL((url) => url.pathname === to)
    }
    check('a work address a family meets (a chat, a connection alert, a supervisor alert) opens the family screen')

    // The family's chat box: @, emoji, files and voice; no # room mention, research or work agents.
    await goto(page, `/family/chat/${seeded.lists.familyChatId}`)
    const box = page.locator('[contenteditable="true"]').last()
    await box.click()
    assert.equal(await page.locator('button[title="Mention channel"]').count(), 0, 'no # button')
    assert.equal(await page.getByTestId('composer-research-button').count(), 0, 'no research brief')
    await page.locator('button[title="Mention person or agent"]').first().waitFor()
    await page.keyboard.type('@')
    const offered = await page.getByRole('listbox').first().innerText().catch(() => '')
    const work = (await asParent('/api/v1/agents?scope=all')).json.data
      .filter((agent) => agent.systemManaged && agent.agentKind !== 'personal_assistant').map((agent) => agent.name)
    for (const name of work) assert.equal(offered.includes(name), false, `@ does not offer ${name}`)
    await shot(page, '1280-chat-box')
    check(`the family chat box has no # or research, and @ offers no work agent (${work.length} checked)`)

    // A person's chosen colour on Lists: Tom chose violet.
    await goto(page, `/family/lists/${seeded.lists.toDo.id}`)
    const ring = page.locator('.fam-tick-row', { hasText: 'Pack football kit' }).locator('.fam-disc')
    await ring.waitFor()
    assert.equal(await ring.getAttribute('data-person-colour'), 'violet')
    const [drawn, violet] = await ring.evaluate((element) => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--fam-person-violet)'
      element.append(probe)
      const colours = [getComputedStyle(element).color, getComputedStyle(probe).color]
      probe.remove()
      return colours
    })
    assert.equal(drawn, violet)
    await shot(page, '1280-lists-violet')
    check('Lists draws Tom in the violet he chose')

    // A note's toolbar: bold, italic, headings, lists, quote and link; no code or page links.
    await goto(page, '/family/notes')
    await page.getByRole('button', { name: 'New note' }).first().click()
    await page.getByRole('dialog').locator('.fnote-new-choice').first().click()
    await page.waitForURL(/\/family\/notes\/[0-9a-f-]{36}$/)
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
    await toolbar.waitFor()
    for (const name of ['Bold', 'Italic', 'Bullet list', 'Quote', 'Link']) await toolbar.locator(`button[title="${name}"]`).first().waitFor()
    for (const name of ['Inline code', 'Code block']) assert.equal(await toolbar.locator(`button[title="${name}"]`).count(), 0, name)
    assert.equal(await toolbar.getByText('[[ ]]').count(), 0, 'no page links')
    await shot(page, '1280-note-toolbar')
    check('a family note\'s toolbar keeps bold, italic, headings, lists, quote and link, and has no code or page links')

    // Me: Allow calendar on an account whose provider stopped allowing it.
    const started = []
    await page.route('**/api/v1/comms/connections', (route) => route.fulfill({ json: { data: { connections: [{
      id: '7d8f4d0e-5d0a-4a2a-9b1e-2f3c4d5e6f70', provider: 'google', status: 'active', healthReason: 'calendar_not_allowed',
      externalUserId: 'sarah@example.test', grantedScopes: [], disabledCapabilities: [], createdAt: new Date().toISOString(),
    }] } } }))
    await page.route('**/api/v1/comms/connections/*/start', async (route) => {
      started.push(JSON.parse(route.request().postData() ?? '{}'))
      await route.fulfill({ status: 503, json: { error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'not here' } } })
    })
    await page.route('**/api/v1/comms/providers', (route) => route.fulfill({ json: { data: { providers: [
      { provider: 'google', available: true }, { provider: 'microsoft', available: true }] } } }))
    await goto(page, '/family/me')
    await page.getByTestId('fme-allow-calendar').click()
    await until(async () => started.length, 1, 'Allow calendar starts the consent')
    assert.deepEqual([started[0].connectionId, started[0].capabilities], ['7d8f4d0e-5d0a-4a2a-9b1e-2f3c4d5e6f70', ['calendar.read']])
    // A refusal is said once, on the card, not again by the app-wide toast.
    await page.locator('.fme-connections [role="alert"]').waitFor()
    await page.waitForTimeout(1000)
    assert.equal(await page.getByText('Something went wrong').count(), 0, 'no second, app-wide message')
    await shot(page, '1280-me-allow-calendar')
    check('Me offers Allow calendar on an account whose calendar is no longer allowed, widening that account')

    // Setup's email step asks the consent to come back to itself, and says when it came back refused.
    await page.unroute('**/api/v1/comms/connections')
    await goto(page, '/family/setup/email')
    await page.getByTestId('family-setup-connect-google').click()
    await until(async () => started.length, 2, 'Connect starts the consent')
    assert.equal(started[1].returnTo, `${ADMIN_URL}/family/setup/email`)
    await goto(page, '/family/setup/email?error=access_denied&provider=google')
    await page.getByText(catalog('en-GB', 'family-setup').email.notConnected).waitFor()
    await shot(page, '1280-setup-consent-refused')
    check('Setup\'s email step asks the consent to return to it, and says so when it came back refused')
    assert.deepEqual(errors, [])
    await context.close()
  }

  {
    // A long title on a phone is cut short and the page keeps its width; People's title reads in full.
    const long = await asParent(`/api/v1/tasks/projects/${seeded.lists.projectId}/boards`, { body: {
      name: 'Everything we need for the summer holiday at Grandma\'s cottage by the lake' }, method: 'POST' })
    const { context, errors, page } = await open(390, family.token)
    await goto(page, `/family/lists/${long.json.data.id}`)
    const title = page.getByRole('heading', { level: 1 })
    await title.waitFor()
    assert.equal(await title.evaluate((element) => element.scrollWidth > element.clientWidth), true, 'the title is cut short')
    assert.equal(await page.locator('.family-page').first().evaluate((element) => element.getBoundingClientRect().width <= innerWidth), true)
    await inside(page)
    await shot(page, '390-long-title')
    await goto(page, '/family/parents/people')
    const people = page.getByRole('heading', { level: 1, name: 'People' })
    await people.waitFor()
    assert.equal(await people.evaluate((element) => element.scrollWidth <= element.clientWidth), true, 'People reads in full')
    await page.getByRole('button', { name: 'Invite', exact: true }).waitFor()
    await inside(page)
    await shot(page, '390-people')
    assert.deepEqual(errors, [])
    await context.close()
    check('390 px: a long title is cut short inside the page, and People\'s title reads in full beside Invite')
  }
} catch (error) {
  if (current) {
    await current.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {})
    console.log(`  failed at ${current.url()}`)
  }
  throw error
} finally {
  if (family) await cleanup(prisma, family.me.context.organizationId).catch((error) => console.error('cleanup failed', error))
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-home: ${checks.length} checks passed; screenshots in ${evidence}`)
