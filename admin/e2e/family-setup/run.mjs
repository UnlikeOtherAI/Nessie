// The family's first run (`pnpm --filter @nessie/admin test:e2e:family-setup`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family (../family-shell/local-family.mjs),
// clears this person's setup and the helpers an earlier run added, and adds
// two more people: Dan, a grown-up who joined, and Tom, a child (a supervised
// member). Then:
// - the parent who made the family arrives from the family website (its
//   answers kept in the tab: shopping and the calendar), goes through Welcome
//   and the email step (putting it off), leaves in the middle, comes back in a
//   new tab to the helpers step, adds Basil and Tick with Basil's use of the web
//   left off (checked on the server), passes Add your family and lands in the
//   family chat from Done; Me then offers to go through setup again;
// - Dan gets Welcome, his email and calendar, and Done;
// - Tom gets Welcome and Done, and never the email step.
// Every step is photographed at 1280 and 390 px in English, and in Czech.
// Screenshots go to FAMILY_SETUP_EVIDENCE_DIR, outside the checkout. Exit 0
// only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily } from '../family-shell/local-family.mjs'
import { publishHelperSkills } from '../family-helpers/publish-helper-skills.mjs'

const evidence = process.env.FAMILY_SETUP_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_SETUP_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_SETUP_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-setup')
const cs = catalog('cs', 'family-setup')
const fill = (text, values) => Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{{${key}}}`, value), text)

const FIRST_RUN = 'person.firstRun'
const SIGN_UP_KEY = 'nessie.admin.family-sign-up'
const ANSWERS = { name: 'The Carters', adults: 2, children: 1, help: ['shopping', 'calendar'], launched: true }
const MEMBER_EMAIL_DOMAIN = '@family-setup.invalid'

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const call = async (path, { body, method = 'GET', token }) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${token}` },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

/** The local database, and only a local one. */
const localPrisma = () => {
  const url = databaseUrl()
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Refusing a non-local database')
  const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
  return new PrismaClient({ datasources: { db: { url } } })
}

/** Forgets where everybody in this family is in setup. */
const clearSetup = async (organizationId) => {
  const prisma = localPrisma()
  try {
    await prisma.scopedSetting.deleteMany({ where: { organizationId, key: FIRST_RUN } })
  } finally {
    await prisma.$disconnect()
  }
}

/** Removes the people this journey made and every first-run record of this family. */
const cleanup = async (organizationId) => {
  if (organizationId) await clearSetup(organizationId)
  const prisma = localPrisma()
  try {
    const users = await prisma.user.findMany({
      select: { id: true }, where: { email: { endsWith: MEMBER_EMAIL_DOMAIN } } })
    const ids = users.map((user) => user.id)
    if (ids.length === 0) return
    await prisma.scopedSetting.deleteMany({ where: { userId: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.teamMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.organizationMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined)
  } finally {
    await prisma.$disconnect()
  }
}

/** Another person of the local family, signed in for real with a password. Local databases only. */
const member = async (scope, displayName) => {
  const prisma = localPrisma()
  try {
    const password = randomBytes(24).toString('hex')
    const salt = randomBytes(16).toString('hex')
    const user = await prisma.user.create({ data: { displayName,
      email: `${displayName.toLowerCase()}-${randomUUID()}${MEMBER_EMAIL_DOMAIN}`,
      passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } })
    await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role: 'member', userId: user.id } })
    await prisma.teamMember.create({ data: { role: 'member', teamId: scope.teamId, userId: user.id } })
    for (const projectId of scope.projectIds) {
      await prisma.projectMember.create({ data: { projectId, role: 'member', userId: user.id } })
    }
    const response = await fetch(`${API_URL}/api/auth/session`, {
      body: JSON.stringify({ email: user.email, password }), headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    assert.equal(response.ok, true, `${displayName} signs in: ${response.status}`)
    const session = (await response.json()).data
    const switched = await call('/api/auth/switch-context', { method: 'POST', token: session.token,
      body: { organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId } })
    return { id: user.id, token: switched.token }
  } finally {
    await prisma.$disconnect()
  }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
let organizationId = null
let familyToken = null
try {
  const family = await prepareLocalFamily(api)
  organizationId = family.me.context.organizationId
  familyToken = family.token
  const asParent = (path, options = {}) => call(path, { ...options, token: family.token })
  console.log(`family-setup: team ${family.teamId} (${family.origin})`)
  for (const recruit of (await asParent('/api/v1/agents/recruits')).recruits) {
    if (recruit.hiredAgentId) await asParent(`/api/v1/agents/${recruit.hiredAgentId}?deleteDocuments=true`, { method: 'DELETE' })
  }
  await publishHelperSkills()
  await cleanup(organizationId)
  const channels = await asParent('/api/v1/messaging/channels')
  const projectIds = [...new Set(channels.flatMap((channel) => (channel.projectId ? [channel.projectId] : [])))]
  const scope = { organizationId, projectId: family.me.context.projectId, teamId: family.teamId, projectIds }

  const open = async ({ width, token = family.token, language = 'en-GB', answers = null }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language, viewport: { width, height: 900 },
    })
    await context.addInitScript(({ value, kept, key }) => {
      localStorage.setItem('nessie.admin.token', value)
      if (kept) sessionStorage.setItem(key, JSON.stringify(kept))
    }, { value: token, kept: answers, key: SIGN_UP_KEY })
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
      await route.fulfill({ json, response })
    })
    const page = await context.newPage()
    const close = context.close.bind(context)
    context.close = async () => { await context.unrouteAll({ behavior: 'ignoreErrors' }); await close() }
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
  const settled = (page) => page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running'
      || animation.effect?.getComputedTiming().iterations === Infinity))
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await settled(page)
    await page.screenshot({ fullPage: false, path: resolve(evidence, `${name}.png`) })
    // The family frame scrolls inside itself: the step's own picture shows all of it.
    const step = page.locator('.fsetup-step').first()
    if (await step.count()) await step.screenshot({ path: resolve(evidence, `${name}-whole.png`) })
  }
  // The family frame clips rather than scrolls, so the step's own box and heading must fit too.
  const noSideScroll = async (page) => assert.equal(await page.evaluate(() => {
    const fits = (element) => !element || element.getBoundingClientRect().right <= innerWidth + 0.5
    return document.documentElement.scrollWidth <= innerWidth && fits(document.querySelector('.fsetup-step'))
      && fits(document.querySelector('h1'))
  }), true, 'no sideways scroll, and the step and its heading fit the screen')
  const atStep = async (page, step) => {
    await page.waitForURL(new RegExp(`/family/setup/${step}$`))
    await page.locator(`[data-setup-step="${step}"]`).waitFor()
  }
  const progressOf = async (token) => (await call(`/api/v1/workflows/settings/scoped?keys=${FIRST_RUN}&scope=user`, { token }))
    .settings.find((setting) => setting.key === FIRST_RUN)?.value?.steps ?? {}
  const checkRefusedStep = async (page, words) => {
    await page.route(`**/api/v1/workflows/settings/scoped/${FIRST_RUN}`, route => route.fulfill({
      status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Step refused' } },
    }), { times: 1 })
    await page.getByTestId('family-setup-later').click()
    const error = page.locator('.fsetup-error').filter({ hasText: words.saveFailed })
    await error.waitFor()
    await page.locator('[data-setup-step="email"]').getByRole('button', { name: words.back, exact: true }).click()
    await atStep(page, 'welcome')
    assert.equal(await error.count(), 0, 'the failed step did not leave an error on Welcome')
    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'email')
    assert.deepEqual(await progressOf(family.token), { welcome: 'done' }, 'Welcome did not resend the refused step')
  }
  const until = async (read, expected) => {
    for (let attempt = 0; attempt < 40 && JSON.stringify(await read()) !== JSON.stringify(expected); attempt += 1) {
      await new Promise((done) => setTimeout(done, 250))
    }
    assert.deepEqual(await read(), expected)
  }
  const hiredId = async (key) => (await asParent('/api/v1/agents/recruits')).recruits.find((recruit) => recruit.key === key)
    ?.hiredAgentId
  const accessOf = async (agentId) => Object.fromEntries((await asParent(`/api/v1/agents/recruits/agents/${agentId}/setup`)).items
    .filter((item) => item.kind === 'access').map((item) => [item.access, item.done]))

  // Every step at 390 px and in Czech first, without adding anyone, then cleared again.
  for (const [width, language, words] of [[390, 'en-GB', en], [1280, 'cs', cs], [390, 'cs', cs]]) {
    const { context, errors, page } = await open({ width, language, answers: ANSWERS })
    const tag = `${width}-${language === 'cs' ? 'cs' : 'en'}`
    await goto(page, '/family/setup')
    await atStep(page, 'welcome')
    await page.getByRole('heading', { level: 1, name: fill(words.welcome.title, { name: ANSWERS.name }) }).waitFor()
    await page.getByText(fill(words.count, { number: '1', total: '4' })).first().waitFor()
    await noSideScroll(page)
    await shot(page, `${tag}-1-welcome`)
    for (const [step, next] of [['welcome', 'email'], ['email', 'helpers'], ['helpers', 'people'], ['people', 'done']]) {
      await page.getByTestId('family-setup-continue').click()
      await atStep(page, next)
      if (next === 'email') await checkRefusedStep(page, words)
      await noSideScroll(page)
      if (next === 'helpers') await page.getByTestId('family-setup-helper-basil').waitFor()
      await shot(page, `${tag}-${['email', 'helpers', 'people', 'done'].indexOf(next) + 2}-${next}`)
      void step
    }
    assert.deepEqual(errors, [])
    await context.close()
    await clearSetup(organizationId)
    check(`${width} px, ${language}: every step of the parent's setup renders without sideways scroll`)
  }

  // The parent who came from the website, at 1280 px.
  {
    const { context, errors, page } = await open({ width: 1280, answers: ANSWERS })
    await goto(page, '/family/setup')
    await atStep(page, 'welcome')
    await page.getByRole('heading', { level: 1, name: fill(en.welcome.title, { name: ANSWERS.name }) }).waitFor()
    await shot(page, '1280-en-1-welcome')
    check('1280 px: Welcome names the family as the parent told the website')

    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'email')
    for (const row of ['google', 'microsoft', 'other']) assert.equal(await page.locator(`[data-provider="${row}"].fsetup-row`).count(), 1)
    await page.getByTestId('family-setup-connect-other').click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await shot(page, '1280-en-2-email-another-mailbox')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await shot(page, '1280-en-2-email')
    check('1280 px: the email step offers Google, Microsoft and another mailbox through the existing mailbox form')

    await checkRefusedStep(page, en)
    await page.getByTestId('family-setup-later').click()
    await atStep(page, 'helpers')
    await until(() => progressOf(family.token), { welcome: 'done', email: 'later' })
    check('1280 px: Welcome is remembered as done and the email step as put off')
    assert.deepEqual(errors, [])
    await context.close()
  }
  {
    // Leaves, and comes back in a new tab with nothing of the old one kept.
    const { context, errors, page } = await open({ width: 1280, answers: ANSWERS })
    await goto(page, '/family/setup')
    await atStep(page, 'helpers')
    check('1280 px: coming back, the parent lands on the next step, the helpers')

    const basil = page.getByTestId('family-setup-helper-basil')
    const tick = page.getByTestId('family-setup-helper-tick')
    await basil.waitFor()
    await tick.waitFor()
    assert.equal(await page.locator('[data-testid^="family-setup-helper-"]').count(), 2, 'shopping and the calendar suggest two')
    const browserRow = basil.locator('[data-access="browser"]')
    assert.equal(await browserRow.getAttribute('data-allowed'), 'false')
    assert.equal(await browserRow.getByRole('switch').getAttribute('aria-checked'), 'false')
    await basil.getByText(fill(en.helpers.browserLater, { name: 'Basil' })).waitFor()
    await shot(page, '1280-en-3-helpers')
    for (const key of ['basil', 'tick']) {
      await page.getByTestId(`family-setup-add-${key}`).click()
      await page.getByTestId(`family-setup-helper-${key}`).getByText(fill(en.helpers.added, {
        name: key === 'basil' ? 'Basil' : 'Tick' })).waitFor()
    }
    assert.deepEqual(await accessOf(await hiredId('basil')), { browser: false, calendar_read: true, lists: true })
    assert.deepEqual(await accessOf(await hiredId('tick')), { calendar_read: true, calendar_write: true, lists: true })
    await shot(page, '1280-en-3-helpers-added')
    check('1280 px: Add hires Basil and Tick, and Basil is not allowed the web')

    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'people')
    // Who is in so far, and the Parents section's two forms opened from here.
    await page.getByTestId('family-setup-person').first().waitFor()
    await shot(page, '1280-en-4-people')
    await page.getByTestId('family-setup-invite-grown-up').click()
    const inviting = page.getByRole('dialog', { name: 'Invite a grown-up' })
    await inviting.getByLabel('Their email').waitFor()
    assert.equal(await inviting.getByRole('radio', { name: /A parent/ }).isChecked(), true,
      'the first grown-up a new family invites is offered as a parent')
    await shot(page, '1280-en-4-people-invite')
    await inviting.getByRole('button', { name: 'Cancel' }).click()
    await inviting.waitFor({ state: 'hidden' })
    await page.getByTestId('family-setup-add-child').click()
    const adding = page.getByRole('dialog', { name: 'Add a child' })
    await adding.getByLabel('Their name').waitFor()
    await shot(page, '1280-en-4-people-child')
    await adding.getByRole('button', { name: 'Cancel' }).click()
    await adding.waitFor({ state: 'hidden' })
    check('1280 px: Add your family lists who is in and opens both invitation forms')
    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'done')
    await shot(page, '1280-en-5-done')
    await page.getByTestId('family-setup-open-chat').click()
    // The family chat itself, by its id, not the list.
    await page.waitForURL(/\/family\/chat\/[0-9a-f-]{36}$/)
    await until(() => progressOf(family.token),
      { welcome: 'done', email: 'later', helpers: 'done', people: 'done', done: 'done' })
    check('1280 px: Done opens the family chat and the whole setup is remembered')

    await goto(page, '/family/me')
    const doorway = page.getByTestId('family-setup-doorway')
    await doorway.waitFor()
    assert.equal(await doorway.textContent(), en.me.again)
    await doorway.scrollIntoViewIfNeeded()
    await shot(page, '1280-en-6-me-doorway')
    await doorway.click()
    await atStep(page, 'welcome')
    check('1280 px: Me offers to go through setup again, and it starts at Welcome')
    assert.deepEqual(errors, [])
    await context.close()
  }

  const dan = await member(scope, 'Dan')
  const tom = await member(scope, 'Tom')
  await asParent(`/api/v1/identity/people/${tom.id}/supervision`, { method: 'PUT', body: { supervised: true } })

  // Dan, a grown-up who joined: Welcome, his own email and calendar, Done.
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open({ width, token: dan.token })
    await goto(page, '/family/setup')
    await atStep(page, 'welcome')
    await page.getByText(fill(en.count, { number: '1', total: '2' })).first().waitFor()
    await page.getByText(en.welcome.joined['1']).waitFor()
    await shot(page, `${width}-en-joined-1-welcome`)
    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'email')
    await shot(page, `${width}-en-joined-2-email`)
    await page.getByTestId('family-setup-later').click()
    await atStep(page, 'done')
    await goto(page, '/family/setup/helpers')
    await atStep(page, 'done')
    await shot(page, `${width}-en-joined-3-done`)
    await page.getByTestId('family-setup-open-chat').click()
    await page.waitForURL(/\/family\/chat/)
    assert.deepEqual(await progressOf(dan.token), { welcome: 'done', email: 'later', done: 'done' })
    await call(`/api/v1/workflows/settings/scoped/${FIRST_RUN}`, { method: 'PUT', token: dan.token,
      body: { scope: 'user', value: null, locked: false } })
    assert.deepEqual(errors, [])
    await context.close()
    check(`${width} px: Dan, who joined, gets Welcome, his email and calendar, and Done; the helpers step is not his`)
  }

  // Tom, a child: Welcome and Done, never the email step.
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open({ width, token: tom.token })
    await goto(page, '/family/setup/email')
    await atStep(page, 'welcome')
    assert.equal(await page.getByText(fill(en.count, { number: '1', total: '1' })).count(), 0, 'no count for one step')
    await page.getByText(en.welcome.child['3']).waitFor()
    await shot(page, `${width}-en-child-1-welcome`)
    await page.getByTestId('family-setup-continue').click()
    await atStep(page, 'done')
    assert.equal(await page.locator('[data-setup-step="email"]').count(), 0)
    await shot(page, `${width}-en-child-2-done`)
    await page.getByTestId('family-setup-open-chat').click()
    await page.waitForURL(/\/family\/chat/)
    assert.deepEqual(await progressOf(tom.token), { welcome: 'done', done: 'done' })
    await call(`/api/v1/workflows/settings/scoped/${FIRST_RUN}`, { method: 'PUT', token: tom.token,
      body: { scope: 'user', value: null, locked: false } })
    assert.deepEqual(errors, [])
    await context.close()
    check(`${width} px: Tom, a child, gets Welcome and Done, and the email step is not his`)
  }

  // Nobody writes another person's place in setup, a parent included.
  const refused = await fetch(`${API_URL}/api/v1/workflows/settings/scoped/${FIRST_RUN}`, { method: 'PUT',
    headers: { authorization: `Bearer ${family.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ scope: 'user', userId: tom.id, value: { steps: { welcome: 'done' } }, locked: false }) })
  assert.equal(refused.status, 400)
  assert.equal((await refused.json()).error?.code, 'SETTING_PERSONAL_ONLY')
  check('a parent cannot write a child\'s place in setup')
} finally {
  // The helpers the parent added go the ordinary way, so other family journeys start clean.
  if (familyToken) {
    const token = familyToken
    const recruits = await call('/api/v1/agents/recruits', { token }).catch(() => ({ recruits: [] }))
    for (const recruit of recruits.recruits) {
      if (recruit.hiredAgentId) {
        await call(`/api/v1/agents/${recruit.hiredAgentId}?deleteDocuments=true`, { method: 'DELETE', token })
          .catch(() => undefined)
      }
    }
  }
  await cleanup(organizationId).catch((error) => console.error('family-setup: cleanup failed', error))
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-setup: ${checks.length} checks passed; screenshots in ${evidence}`)
