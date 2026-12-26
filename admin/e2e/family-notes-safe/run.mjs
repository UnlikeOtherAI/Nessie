// Family Notes and the Safe (`pnpm --filter @nessie/admin test:e2e:family-notes-safe`).
// Headless, against a real local API and admin on this worktree's ports
// (started here, or reused when they already answer).
//
// It makes the signed-in local team a family with a second grown-up (Gran)
// and a supervised child (Tom). Then: the parent writes a family note and a
// note of their own; Gran sees the first and not the second, and no Safe; the
// parent adds a login (on an install with no secret vault, the form says
// nothing was saved), uploads, opens and renames a document, and lets Gran
// in; Gran then opens the Safe and reads the document; the parent takes Gran
// off and her Safe is gone; Tom is refused the Safe in the menu, at its
// address and on the server, and sees the family note but not the parent's.
// At 390 px the shelves and a note are separate screens; Czech readers get
// Czech words. No screenshot shows a password: every one is checked for the
// typed value. Screenshots go to FAMILY_NOTES_SAFE_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_NOTES_SAFE_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_NOTES_SAFE_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_NOTES_SAFE_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const call = async (path, token, { body, method = 'GET' } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    method,
  })
  const text = await response.text()
  return { body: text ? JSON.parse(text) : null, status: response.status }
}
const request = async (path, token, options) => {
  const { body, status } = await call(path, token, options)
  if (status >= 400) throw new Error(`${options?.method ?? 'GET'} ${path} → ${status} ${JSON.stringify(body).slice(0, 300)}`)
  return body?.data ?? null
}

const GRAN = { displayName: 'Gran Carter', email: 'gran-family-notes@example.test', password: 'family-notes-gran-password' }
const TOM = { displayName: 'Tom Carter', email: 'tom-family-notes@example.test', password: 'family-notes-tom-password' }
const run = randomUUID().slice(0, 6)
const FAMILY_NOTE = `House info ${run}`
const MY_NOTE = `Birthday ideas ${run}`
const PASSWORD = `Correct-Horse-${run}-Battery`
// A one-pixel PNG: the passport scan a parent puts in the Safe.
const SCAN = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64')

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
try {
  const family = await prepareLocalFamily(api)
  console.log(`family-notes-safe: team ${family.teamId} (${family.origin})`)
  const { teamId } = family.me.context

  // Gran and Tom, in the family and signed in on their own.
  const person = async (who) => {
    const directory = await request('/api/v1/identity/users', family.token)
    let user = directory.find((entry) => entry.email === who.email)
    if (!user) user = await request('/api/v1/identity/users', family.token, { body: { ...who, role: 'member' }, method: 'POST' })
    await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: user.id } },
      create: { teamId, userId: user.id, role: 'member' }, update: {} })
    const session = await request('/api/auth/session', null, { body: { email: who.email, password: who.password }, method: 'POST' })
    return { id: user.id, token: session.token }
  }
  const gran = await person(GRAN)
  const tom = await person(TOM)
  await request(`/api/v1/identity/people/${tom.id}/supervision`, family.token, { body: { ageBand: '8-9', supervised: true }, method: 'PUT' })

  const channels = await request('/api/v1/messaging/channels', family.token)
  const main = channels.filter((channel) => channel.type === 'standard' && channel.visibility === 'public'
    && !channel.systemChannelType).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const projects = await request('/api/v1/tasks/projects', family.token)
  const parents = projects.filter((project) => project.visibility === 'protected' && project.id !== main.projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  assert.ok(main?.projectId && parents?.id, 'the family has its own project and the parents\' project')
  // A previous run let Gran in; start with her outside.
  await call(`/api/v1/tasks/projects/${parents.id}/members/${gran.id}`, family.token, { method: 'DELETE' })
  check('a family with a parent, Gran (a grown-up) and Tom (supervised)')

  const open = async (width, { language = 'en-GB', token = family.token } = {}) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language,
      viewport: { width, height: width === 390 ? 844 : 800 },
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    await context.route('**/api/auth/me', async (route) => {
      // The page polls /me in the background; a poll still in flight when the
      // context closes must not fail the journey.
      try {
        const response = await route.fetch()
        const json = await response.json()
        if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
        await route.fulfill({ json, response })
      } catch (error) {
        if (!context.pages().length || /disposed|closed/i.test(String(error))) return
        throw error
      }
    })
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
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
    // What a person can read: the page's text and every field drawn as text (a password field draws dots).
    const text = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('input, textarea')]
      .filter((field) => field.type !== 'password').map((field) => field.value).join(' '))
    assert.equal(text.includes(PASSWORD), false, `${name}: a password is on screen`)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const until = async (condition, what) => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (await condition()) return
      await new Promise((done) => setTimeout(done, 250))
    }
    throw new Error(`Timed out waiting until ${what}`)
  }
  const shelf = (page, which) => page.locator('.fnote-shelves .fam-section', { has: page.getByRole('heading', { name: which }) })
  const cardTitles = async (page, which) => shelf(page, which).locator('.fam-row-title').allTextContents()
  const navLabels = (page) => page.locator('.fam-sidebar [data-family-section]').evaluateAll((nodes) => nodes.map((node) => node.dataset.familySection))
  const summaries = async (spaceId, token) => request(`/api/v1/knowledge/spaces/${spaceId}/page-summaries`, token)
  const familySpace = await request(`/api/v1/knowledge/projects/${main.projectId}/documents`, family.token, { body: {}, method: 'POST' })
  const mySpace = await request('/api/v1/knowledge/my-docs', family.token, { body: {}, method: 'POST' })
  const safeSpace = await request(`/api/v1/knowledge/projects/${parents.id}/documents`, family.token, { body: {}, method: 'POST' })
  // Earlier runs' notes and scans go, so every run starts from the same shelves.
  for (const spaceId of [familySpace.id, mySpace.spaceId, safeSpace.id]) {
    for (const page of await summaries(spaceId, family.token)) {
      if (/^(House info|Birthday ideas|Passport) [0-9a-f]{6}$|^passport-[0-9a-f]{6}\.png$/.test(page.title)) {
        await request(`/api/v1/knowledge/pages/${page.id}`, family.token, { method: 'DELETE' })
      }
    }
  }

  const writeNote = async (page, shelfName, title, body) => {
    const before = page.url()
    await page.getByRole('button', { name: 'New note' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('.fnote-new-choice', { hasText: shelfName }).click()
    await page.waitForURL((url) => /\/family\/notes\/[0-9a-f-]{36}$/.test(url.pathname) && url.href !== before)
    const titleField = page.locator('.fnote-editor .kb-document-title')
    // Nobody has named it yet: its title is empty, with "New note" as the hint.
    await until(async () => (await titleField.inputValue().catch(() => null)) === '', 'the new note is open')
    assert.equal(await titleField.getAttribute('placeholder'), 'New note')
    await titleField.fill(title)
    await page.locator('.fnote-editor [role="textbox"]').click()
    await page.keyboard.type(body)
    return page.url().split('/').at(-1)
  }

  // ── 1280 px, the parent: a family note and a note of their own ──
  {
    const { context, errors, page } = await open(1280)
    await goto(page, '/family/notes')
    await page.getByRole('heading', { level: 1, name: 'Notes' }).waitFor()
    await shot(page, '1280-en-notes-start')
    const familyNoteId = await writeNote(page, 'Family notes', FAMILY_NOTE, 'Wi-Fi is Carters-Home. Bins go out on Tuesday.')
    await until(async () => (await summaries(familySpace.id, family.token)).some((note) => note.title === FAMILY_NOTE
      && note.summary?.startsWith('Wi-Fi is Carters-Home')), 'the family note saved with its line')
    await shot(page, '1280-en-family-note')
    await writeNote(page, 'My notes', MY_NOTE, 'A bike for Tom, the blue one.')
    await until(async () => (await summaries(mySpace.spaceId, family.token)).some((note) => note.title === MY_NOTE),
      'the own note saved')
    await until(async () => (await cardTitles(page, 'My notes')).includes(MY_NOTE), 'the own note is on My notes')
    assert.ok((await cardTitles(page, 'Family notes')).includes(FAMILY_NOTE))
    await shelf(page, 'Family notes').getByText('Wi-Fi is Carters-Home. Bins go out on Tuesday.').first().waitFor()
    await shot(page, '1280-en-my-note')
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('bins tuesday')
    await until(async () => (await cardTitles(page, 'My notes')).length === 0, 'the search narrows My notes')
    assert.deepEqual((await cardTitles(page, 'Family notes')).filter((title) => title.endsWith(run)), [FAMILY_NOTE])
    await shot(page, '1280-en-search')
    check('1280 px: a parent writes a family note and a note of their own; each saves with its line; search narrows both shelves')
    assert.equal(familyNoteId.length, 36)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── Gran: the family note, not the parent's own, and no Safe ──
  {
    const { context, errors, page } = await open(1280, { token: gran.token })
    await goto(page, '/family/notes')
    await until(async () => (await cardTitles(page, 'Family notes')).includes(FAMILY_NOTE), 'Gran sees the family note')
    assert.equal((await cardTitles(page, 'Family notes')).includes(MY_NOTE), false)
    assert.equal((await cardTitles(page, 'My notes')).includes(MY_NOTE), false, 'Gran does not see the parent\'s own note')
    assert.equal((await navLabels(page)).includes('family-safe'), false, 'Gran has no Safe before she is let in')
    await shot(page, '1280-en-gran-notes')
    await goto(page, '/family/safe')
    await page.waitForURL(`${ADMIN_URL}/family`)
    check('a second person sees the family note and not the parent\'s own; the Safe is not theirs yet')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── 1280 px, the parent's Safe: a login, a document, letting Gran in ──
  {
    const { context, errors, page } = await open(1280)
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Safe' }).waitFor()
    await page.getByRole('button', { name: 'Add a login' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('What it is for').fill(`Broadband ${run}`)
    await dialog.getByLabel('User name').fill('carter.family')
    await dialog.getByLabel('Web address').fill('example.net')
    await dialog.locator('input[type="password"]').fill(PASSWORD)
    assert.equal(await dialog.locator('input[type="password"]').getAttribute('type'), 'password')
    await dialog.getByLabel('Note').fill('The router is in the hall cupboard.')
    await shot(page, '1280-en-login-form')
    await dialog.getByRole('button', { name: 'Save login' }).click()
    const saved = page.locator('.fsafe-row', { hasText: `Broadband ${run}` })
    const refused = dialog.getByText('This Nessie cannot keep passwords yet, so nothing was saved.')
    await until(async () => (await saved.count()) > 0 || (await refused.count()) > 0, 'the login is saved or refused')
    if (await saved.count()) {
      await saved.getByText('carter.family').waitFor()
      await shot(page, '1280-en-logins')
      check('the parent adds a login; its row shows what it is for and the user name, the password hidden')
    } else {
      assert.equal(await dialog.locator('input[type="password"]').inputValue(), '', 'a refused save keeps no password')
      await shot(page, '1280-en-login-not-configured')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      check('on an install with no secret vault, Save login says nothing was saved and clears the password')
    }

    await page.getByRole('tab', { name: 'Documents' }).click()
    await page.locator('[data-testid="family-safe-upload"]').setInputFiles({ buffer: SCAN, mimeType: 'image/png', name: `passport-${run}.png` })
    const scan = page.locator('.fsafe-row', { hasText: `passport-${run}.png` })
    await scan.waitFor()
    await scan.locator('.fsafe-row-open').click()
    await page.getByRole('dialog').waitFor()
    await shot(page, '1280-en-document-open')
    await page.keyboard.press('Escape')
    await scan.getByRole('button', { name: 'Rename' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill(`Passport ${run}`)
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await page.locator('.fsafe-row', { hasText: `Passport ${run}` }).waitFor()
    await shot(page, '1280-en-documents')
    check('the parent uploads a document, opens it in the viewer and renames it')

    await page.getByRole('tab', { name: 'Who can open it' }).click()
    const granRow = page.locator('.fsafe-keeper', { hasText: GRAN.displayName })
    await granRow.waitFor()
    assert.equal(await page.locator('.fsafe-keeper', { hasText: TOM.displayName }).count(), 0, 'a child is never listed')
    await granRow.getByRole('switch').click()
    await until(async () => (await request(`/api/v1/tasks/projects/${parents.id}/members`, family.token)).some((member) => member.userId === gran.id),
      'Gran is a member of the parents\' project')
    await granRow.getByText('Can open it').waitFor()
    await shot(page, '1280-en-who-can-open')
    check('the parent lets Gran in with her switch; Tom is not listed')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── Gran, let in ──
  {
    const { context, errors, page } = await open(1280, { token: gran.token })
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Safe' }).waitFor()
    assert.ok((await navLabels(page)).includes('family-safe'), 'the Safe is in Gran\'s menu')
    assert.equal(await page.getByRole('tab', { name: 'Who can open it' }).count(), 0, 'only a parent decides who')
    // A protected project's members keep its logins too.
    await page.getByRole('button', { name: 'Add a login' }).waitFor()
    await page.getByRole('tab', { name: 'Documents' }).click()
    await page.locator('.fsafe-row', { hasText: `Passport ${run}` }).waitFor()
    await shot(page, '1280-en-gran-safe')
    check('Gran, let in, opens the Safe, may add a login, and reads its documents')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // The parent takes Gran off again.
  {
    const { context, page } = await open(1280)
    await goto(page, '/family/safe?tab=people')
    const granRow = page.locator('.fsafe-keeper', { hasText: GRAN.displayName })
    await granRow.getByRole('switch').click()
    await granRow.getByText('Cannot open it').waitFor()
    await context.close()
    const listed = await request('/api/v1/tasks/projects', gran.token)
    assert.equal(listed.some((project) => project.id === parents.id), false)
    const { context: granContext, page: granPage } = await open(1280, { token: gran.token })
    await goto(granPage, '/family/safe')
    await granPage.waitForURL(`${ADMIN_URL}/family`)
    assert.equal((await navLabels(granPage)).includes('family-safe'), false)
    await granContext.close()
    check('taken off, Gran loses the Safe in the menu, at its address and on the server')
  }

  // ── 390 px, Tom: refused the Safe; the family note, not the parent's ──
  {
    const { context, errors, page } = await open(390, { token: tom.token })
    await goto(page, '/family/safe')
    await page.waitForURL(`${ADMIN_URL}/family`)
    await page.locator('.fam-tabs [data-family-section="more"]').click()
    const sheet = page.locator('[data-family-more]')
    await sheet.waitFor()
    assert.equal(await sheet.locator('[data-family-section="family-safe"]').count(), 0, 'no Safe in Tom\'s More')
    await page.keyboard.press('Escape')
    assert.equal((await call(`/api/v1/tasks/projects/${parents.id}/members`, tom.token)).status, 404)
    assert.equal((await call(`/api/v1/knowledge/projects/${parents.id}/documents`, tom.token, { body: {}, method: 'POST' })).status >= 400, true)
    const added = await call(`/api/v1/tasks/projects/${parents.id}/members`, family.token, { body: { userId: tom.id }, method: 'POST' })
    assert.equal(added.status, 403, 'nobody can let a child into the Safe')
    await goto(page, '/family/notes')
    await until(async () => (await cardTitles(page, 'Family notes')).includes(FAMILY_NOTE), 'Tom sees the family note')
    assert.equal((await cardTitles(page, 'My notes')).includes(MY_NOTE), false)
    await shot(page, '390-en-tom-notes')
    check('390 px: Tom is refused the Safe in the menu, at its address and on the server, and reads the family note only')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── 390 px, the parent: the shelves and a note are two screens ──
  {
    const { context, errors, page } = await open(390)
    await goto(page, '/family/notes')
    await shelf(page, 'Family notes').locator('.fam-row', { hasText: FAMILY_NOTE }).waitFor()
    await shot(page, '390-en-notes')
    await shelf(page, 'Family notes').locator('.fam-row', { hasText: FAMILY_NOTE }).click()
    await page.waitForURL(/\/family\/notes\/[0-9a-f-]{36}$/)
    await page.locator('.fnote-editor .kb-document-title').waitFor()
    // The phone stack keeps the screen beneath mounted, inert and hidden; count what a person can see.
    const shelvesOnScreen = await page.evaluate(() => [...document.querySelectorAll('.fnote-shelves')]
      .filter((node) => !node.closest('[inert], [aria-hidden="true"], [hidden]')).length)
    assert.equal(shelvesOnScreen, 0, 'a note is its own screen on a phone')
    await shot(page, '390-en-note')
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Safe' }).waitFor()
    await shot(page, '390-en-safe-logins')
    await page.getByRole('tab', { name: 'Documents' }).click()
    await page.locator('.fsafe-row', { hasText: `Passport ${run}` }).waitFor()
    await shot(page, '390-en-safe-documents')
    await page.getByRole('tab', { name: 'Who can open it' }).click()
    await page.locator('.fsafe-keeper', { hasText: GRAN.displayName }).waitFor()
    await shot(page, '390-en-who-can-open')
    check('390 px: the shelves and a note are separate screens; the Safe\'s three tabs fit a phone')
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── Czech, 1280 and 390 px ──
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width, { language: 'cs' })
    await goto(page, '/family/notes')
    await page.getByRole('heading', { level: 1, name: 'Poznámky' }).waitFor()
    await shelf(page, 'Rodinné poznámky').waitFor()
    await shot(page, `${width}-cs-notes`)
    await goto(page, '/family/safe?tab=documents')
    await page.getByRole('heading', { level: 1, name: 'Trezor' }).waitFor()
    await page.getByRole('button', { name: 'Nahrát dokument' }).waitFor()
    await shot(page, `${width}-cs-safe-documents`)
    await goto(page, '/family/safe?tab=logins')
    await page.getByRole('button', { name: 'Přidat přihlášení' }).click()
    await page.getByRole('dialog').getByLabel('K čemu je').waitFor()
    await shot(page, `${width}-cs-login-form`)
    await page.getByRole('dialog').getByRole('button', { name: 'Zrušit' }).click()
    check(`${width} px: Czech readers get Czech words in Notes and the Safe`)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // Leave the parents' project as the journey found it.
  await call(`/api/v1/tasks/projects/${parents.id}/members/${gran.id}`, family.token, { method: 'DELETE' })
} finally {
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-notes-safe: ${checks.length} checks passed; screenshots in ${evidence}`)
