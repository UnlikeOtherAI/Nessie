// Family Lists's journey (`pnpm --filter @nessie/admin test:e2e:family-lists`).
// Headless, against a real local API and admin on this worktree's ports
// (started here, or reused when they already answer).
//
// It makes the signed-in local team a family and checks its Shopping and To
// do lists, adds a second signed-in person, then at 1280 px: adds three items
// (focus staying in the field), ticks one and unticks it, sees a refused tick
// put back with one line, gives an item a person and a day and finds it on
// the Calendar, adds a Calendar item and finds it on To do, sees another
// person's new item arrive without a reload, clears ticked items, makes a new
// list, renames it and removes it, and sends a photo from Shopping to the
// helper's chat. At 390 px the lists and a list are separate screens; Czech
// readers get Czech words. Screenshots go to FAMILY_LISTS_EVIDENCE_DIR,
// outside the checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_LISTS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_LISTS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_LISTS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const request = async (path, token, { body, method = 'GET' } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

// A one-pixel PNG: the photo a person picks for the Shopping list.
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64')
const SECOND = { displayName: 'Dan Carter', email: 'dan-family-lists@example.test', password: 'family-lists-password' }

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const pages = []
try {
  const family = await prepareLocalFamily(api)
  console.log(`family-lists: team ${family.teamId} (${family.origin})`)

  // The starting set's two lists, found as the screen finds them.
  const channels = await request('/api/v1/messaging/channels', family.token)
  const main = channels.filter((channel) => channel.type === 'standard' && channel.visibility === 'public'
    && !channel.systemChannelType).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  assert.ok(main?.projectId, 'the family chat names the family project')
  const projectId = main.projectId
  const readBoards = () => request(`/api/v1/tasks/projects/${projectId}/boards`, family.token)
  const boards = await readBoards()
  const toDo = boards.find((board) => board.isDefault)
  const shopping = boards.filter((board) => !board.isDefault && !board.archivedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  assert.ok(toDo && shopping, boards.map((board) => board.name).join(', '))
  assert.ok(boards.every((board) => typeof board.createdAt === 'string'), 'each board says when it was made')
  check(`a new family has its Shopping (${shopping.name}) and To do (${toDo.name}) lists`)

  // A clean slate for a rerun: earlier runs' items put away, earlier lists removed.
  for (const board of [shopping, toDo]) {
    const { tasks } = await request(`/api/v1/tasks/projects/${projectId}/boards/${board.id}/tasks`, family.token)
    for (const item of tasks.filter((task) => !task.archivedAt)) {
      await request(`/api/v1/tasks/${item.id}`, family.token, { body: { archivedAt: new Date().toISOString() }, method: 'PATCH' })
    }
  }
  for (const board of boards.filter((entry) => entry.id !== toDo.id && entry.id !== shopping.id)) {
    await request(`/api/v1/tasks/projects/${projectId}/boards/${board.id}/remove`, family.token, { body: { action: 'delete', confirmed: true }, method: 'POST' })
  }

  // A second grown-up in the family, signed in on their own.
  const directory = await request('/api/v1/identity/users', family.token)
  if (!directory.some((user) => user.email === SECOND.email)) {
    await request('/api/v1/identity/users', family.token, { body: { ...SECOND, role: 'member' }, method: 'POST' })
  }
  const second = await request('/api/auth/session', null, { body: { email: SECOND.email, password: SECOND.password }, method: 'POST' })
  assert.ok(second?.token, 'the second person signs in')

  const open = async (width, { language = 'en-GB', token = family.token } = {}) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 800 },
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
      await route.fulfill({ json, response })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    pages.push(page)
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const openList = (page) => page.locator('.flist-items-card .flist-items')
  const openTitles = (page) => openList(page).locator('.flist-item-title').allTextContents()
  const item = (page, title) => page.locator('.flist-item', { has: page.locator('.flist-item-title', { hasText: new RegExp(`^${title}$`) }) })
  const addField = (page) => page.getByRole('textbox', { name: 'Add an item' })
  const listPath = (board) => `/family/lists/${board.id}`
  // The board read also returns put-away tickets; a list shows only the rest.
  const tasksOf = async (board) => (await request(`/api/v1/tasks/projects/${projectId}/boards/${board.id}/tasks`, family.token))
    .tasks.filter((task) => !task.archivedAt)
  const until = async (condition, what) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (await condition()) return
      await new Promise((done) => setTimeout(done, 250))
    }
    throw new Error(`Timed out waiting until ${what}`)
  }

  // ── 1280 px: the lists on the left, the open list beside them ──
  {
    const { context, errors, page } = await open(1280)
    await goto(page, '/family/lists')
    await page.waitForURL(`${ADMIN_URL}${listPath(shopping)}`)
    const cards = await page.locator('.flist-card b').allTextContents()
    assert.deepEqual(cards.slice(0, 2), [shopping.name, toDo.name], 'Shopping and To do come first')
    check('1280 px: the lists open with Shopping, Shopping and To do first')

    await addField(page).click()
    for (const title of ['Milk', 'Eggs', 'Bread']) {
      await page.keyboard.type(title)
      await page.keyboard.press('Enter')
      await item(page, title).waitFor()
      assert.equal(await addField(page).evaluate((node) => node === document.activeElement), true, 'focus stays in the field')
      assert.equal(await addField(page).inputValue(), '')
    }
    assert.deepEqual(await openTitles(page), ['Milk', 'Eggs', 'Bread'])
    check('three items added in a row with Enter, focus staying in the field')

    await item(page, 'Milk').getByRole('checkbox').click()
    await page.getByRole('button', { name: 'Got (1)' }).waitFor()
    assert.deepEqual(await openTitles(page), ['Eggs', 'Bread'], 'a tick shows at once')
    const doneColumn = shopping.columns.find((column) => column.category === 'done').id
    await until(async () => (await tasksOf(shopping)).some((task) => task.title === 'Milk'
      && task.status === 'done' && task.columnId === doneColumn), 'Milk reaches the done column')
    await page.getByRole('button', { name: 'Got (1)' }).click()
    await item(page, 'Milk').locator('[aria-checked="true"]').waitFor()
    await shot(page, '1280-en-shopping-got')
    await item(page, 'Milk').getByRole('checkbox').click()
    await openList(page).locator('.flist-item-title', { hasText: 'Milk' }).waitFor()
    await page.getByRole('button', { name: /^Got/ }).waitFor({ state: 'detached' })
    check('ticking moves an item to Got in the list\'s done column; unticking brings it back')

    // A refusal: the server says no to one tick.
    await page.route('**/api/v1/tasks/*/move', (route) => route.fulfill({
      body: JSON.stringify({ error: { code: 'INVALID_TRANSITION', message: 'refused' } }), contentType: 'application/json', status: 409,
    }), { times: 1 })
    await item(page, 'Eggs').getByRole('checkbox').click()
    await page.getByRole('alert').filter({ hasText: '“Eggs” couldn\'t be ticked off. Try again.' }).waitFor()
    assert.ok((await openTitles(page)).includes('Eggs'), 'the refused tick is put back')
    await page.waitForTimeout(600)
    assert.equal(await page.getByText('Something went wrong').count(), 0, 'one line of its own, and no toast besides')
    check('a refused tick is put back with one plain line')

    // A person and a day: Bread is for Dan, today.
    await item(page, 'Bread').locator('.flist-item-body').click()
    const sheet = page.getByRole('dialog')
    await sheet.getByLabel('Who it\'s for').selectOption({ label: SECOND.displayName })
    const today = new Date()
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    await sheet.getByLabel('Day').fill(todayKey)
    await sheet.getByLabel('Note').fill('The seeded one')
    await shot(page, '1280-en-item-sheet')
    await sheet.getByRole('button', { name: 'Save' }).click()
    await sheet.waitFor({ state: 'detached' })
    await item(page, 'Bread').locator('.flist-item-day', { hasText: 'Today' }).waitFor()
    await item(page, 'Bread').locator('.flist-item-person').waitFor()
    await shot(page, '1280-en-shopping')
    check('an item gets a person (picture and colour) and a day')

    // Another signed-in person sees a change arrive without a reload.
    const other = await open(1280, { token: second.token })
    await goto(other.page, listPath(shopping))
    await item(other.page, 'Bread').waitFor()
    await addField(page).fill('Apples')
    await addField(page).press('Enter')
    await item(other.page, 'Apples').waitFor({ timeout: 20_000 })
    await item(page, 'Eggs').getByRole('checkbox').click()
    await other.page.getByRole('button', { name: 'Got (1)' }).waitFor({ timeout: 20_000 })
    await shot(other.page, '1280-en-second-person')
    assert.deepEqual(other.errors, [])
    await other.context.close()
    check('a second signed-in person sees a new item and a tick arrive without a reload')

    // Clear ticked: one question, then the ticked items are gone.
    await item(page, 'Milk').getByRole('checkbox').click()
    await page.getByRole('button', { name: 'Got (2)' }).waitFor()
    await page.getByRole('button', { name: 'Clear ticked' }).click()
    await page.getByRole('dialog').getByText('The 2 things you\'ve got come off the list.').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Clear', exact: true }).click()
    await page.getByRole('button', { name: /^Got/ }).waitFor({ state: 'detached' })
    const after = await tasksOf(shopping)
    assert.deepEqual(after.map((task) => task.title).sort(), ['Apples', 'Bread'])
    check('Clear ticked asks once and takes the ticked items off')

    // Bread, dated today, is on the family calendar.
    await goto(page, '/family/calendar')
    await page.locator('.fcal-entry', { hasText: 'Bread' }).first().waitFor()
    check('a dated item is on the Calendar')

    // The Calendar's Add puts its item on To do.
    await page.getByRole('button', { name: 'Add', exact: true }).first().click()
    const add = page.getByRole('dialog')
    await add.getByLabel('What').fill('Dentist')
    await add.getByRole('button', { name: 'Add', exact: true }).click()
    await add.waitFor({ state: 'detached' })
    const toDoItems = await tasksOf(toDo)
    assert.ok(toDoItems.some((task) => task.title === 'Dentist' && task.dueDate), 'the Calendar item is on To do')
    await goto(page, listPath(toDo))
    await item(page, 'Dentist').locator('.flist-item-day').waitFor()
    await shot(page, '1280-en-to-do')
    check('the Calendar\'s Add puts its item on To do, where it shows with its day')

    // A new list, renamed, then removed.
    await page.getByRole('button', { name: 'New list' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Holiday packing')
    await page.getByRole('dialog').getByRole('button', { name: 'Make the list' }).click()
    await page.waitForURL((url) => url.pathname.startsWith('/family/lists/') && !url.pathname.endsWith(shopping.id) && !url.pathname.endsWith(toDo.id))
    await page.locator('.flist-list header').getByText('Holiday packing').waitFor()
    const made = (await readBoards()).find((board) => board.name === 'Holiday packing')
    assert.deepEqual(made.columns.map((column) => column.category), ['todo', 'done'], 'a new list has two columns')
    await addField(page).fill('Sun cream')
    await addField(page).press('Enter')
    await item(page, 'Sun cream').waitFor()
    await page.getByRole('button', { name: 'List options' }).click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Summer packing')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await page.locator('.flist-card b', { hasText: 'Summer packing' }).waitFor()
    await shot(page, '1280-en-new-list')
    await page.getByRole('button', { name: 'List options' }).click()
    await page.getByRole('menuitem', { name: 'Remove the list' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove the list' }).click()
    await page.waitForURL(`${ADMIN_URL}${listPath(shopping)}`)
    await page.locator('.flist-card b', { hasText: 'Summer packing' }).waitFor({ state: 'detached' })
    assert.equal((await readBoards()).some((board) => board.name === 'Summer packing'), false)
    check('a new list is made with a name, renamed and removed by a parent')

    // To do and Shopping cannot be removed here.
    await page.getByRole('button', { name: 'List options' }).click()
    assert.equal(await page.getByRole('menuitem', { name: 'Remove the list' }).count(), 0)
    await page.keyboard.press('Escape')
    check('Shopping offers Rename but no Remove')

    // From a photo: it goes to the helper's chat, with the prepared line.
    await page.locator('.flist-add input[type="file"]').setInputFiles({ buffer: PHOTO, mimeType: 'image/png', name: 'fridge.png' })
    await page.waitForURL((url) => /^\/family\/chat\/[^/]+$/.test(url.pathname), { timeout: 60_000 })
    await page.getByText(`Here's a photo. Please add what we need to the ${shopping.name} list.`).first().waitFor()
    await shot(page, '1280-en-photo-chat')
    check('a photo from Shopping is sent to the helper\'s chat with one prepared line, and the chat opens')

    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── 390 px: the lists and a list are separate screens ──
  {
    const { context, errors, page } = await open(390)
    await goto(page, '/family/lists')
    await page.locator('.flist-card').first().waitFor()
    assert.equal(new URL(page.url()).pathname, '/family/lists', 'a phone does not open a list by itself')
    await shot(page, '390-en-lists')
    await page.locator('.flist-card', { hasText: shopping.name }).click()
    await page.waitForURL(`${ADMIN_URL}${listPath(shopping)}`)
    await item(page, 'Apples').waitFor()
    await page.waitForFunction(() => Boolean(document.elementFromPoint(8, 400)?.closest('.flist-list')))
    await shot(page, '390-en-shopping')
    await item(page, 'Bread').locator('.flist-item-body').click()
    await page.getByRole('dialog').waitFor()
    await shot(page, '390-en-item-sheet')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await page.goBack()
    await page.waitForURL(`${ADMIN_URL}/family/lists`)
    check('390 px: the lists and a list are separate screens, and Back returns to the lists')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── Czech readers ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, { language: 'cs' })
    await goto(page, width === 390 ? listPath(shopping) : '/family/lists')
    await page.getByRole('textbox', { name: 'Přidat položku' }).waitFor()
    await page.getByPlaceholder('Přidat mléko').waitFor()
    await shot(page, `${width}-cs-shopping`)
    if (width === 390) {
      await goto(page, '/family/lists')
      await page.getByRole('button', { name: 'Nový seznam' }).first().waitFor()
      await shot(page, '390-cs-lists')
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('Czech readers get the Czech words at 1280 and 390 px')
} catch (error) {
  const page = pages.findLast((candidate) => !candidate.isClosed())
  if (page) {
    console.error(`family-lists: failed at ${page.url()}`)
    await page.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-lists: ${checks.length} checks passed; screenshots in ${evidence}`)
