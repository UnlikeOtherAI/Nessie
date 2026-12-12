// What a family's helpers may do (`pnpm --filter @nessie/admin test:e2e:family-helper-tools`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family (../family-shell/local-family.mjs),
// removes helpers an earlier run added and publishes the helpers' skills. A
// parent adds Tick and Basil, sees and confirms what each will be able to do,
// takes Basil's browser away and gives it back. A real ordinary grown-up of
// the family (a second local account) adds Clip, is told a parent can allow
// the rest, and gets Clip without its browser or email. The same access is on
// the agent's Getting started in the work interface. English and Czech, at
// 1280 and 390 px; screenshots go to FAMILY_HELPER_TOOLS_EVIDENCE_DIR, outside
// the checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily, setTeamInterface } from '../family-shell/local-family.mjs'
import { publishHelperSkills } from '../family-helpers/publish-helper-skills.mjs'

const evidence = process.env.FAMILY_HELPER_TOOLS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_HELPER_TOOLS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_HELPER_TOOLS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-helpers')
const cs = catalog('cs', 'family-helpers')
const work = catalog('en-GB', 'recruits')
const fill = (text, name) => text.replaceAll('{{name}}', name)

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

const MEMBER_EMAIL_DOMAIN = '@family-local.invalid'

/** The local database, and only a local one, like the skill publisher's. */
const localPrisma = () => {
  const url = databaseUrl()
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Refusing a non-local database')
  const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
  return new PrismaClient({ datasources: { db: { url } } })
}

/**
 * Removes the members this journey made, so the local family is left as the
 * other family journeys expect it. The helpers they added are deleted through
 * the API first; what they still own is let go, since an owner cannot be removed.
 */
const removeJourneyMembers = async () => {
  const prisma = localPrisma()
  try {
    const users = await prisma.user.findMany({
      select: { id: true }, where: { email: { endsWith: MEMBER_EMAIL_DOMAIN, startsWith: 'grandad-' } },
    })
    const ids = users.map((user) => user.id)
    if (ids.length === 0) return
    await prisma.agent.updateMany({ data: { ownerUserId: null }, where: { ownerUserId: { in: ids } } })
    await prisma.projectMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.teamMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.organizationMember.deleteMany({ where: { userId: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined)
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * A second, ordinary grown-up of the local family: a local account with a
 * password, signed in for real, so the server answers for a member and not
 * for the parent. Local databases only.
 */
const ordinaryMember = async (scope) => {
  const prisma = localPrisma()
  try {
    const password = randomBytes(24).toString('hex')
    const salt = randomBytes(16).toString('hex')
    const user = await prisma.user.create({ data: { displayName: 'Grandad Carter',
      email: `grandad-${randomUUID()}${MEMBER_EMAIL_DOMAIN}`,
      passwordHash: `scrypt$${salt}$${scryptSync(password, salt, 64).toString('hex')}` } })
    await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, role: 'member', userId: user.id } })
    await prisma.teamMember.create({ data: { role: 'member', teamId: scope.teamId, userId: user.id } })
    if (scope.projectId) {
      await prisma.projectMember.create({ data: { projectId: scope.projectId, role: 'member', userId: user.id } })
    }
    const response = await fetch(`${API_URL}/api/auth/session`, {
      body: JSON.stringify({ email: user.email, password }), headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    assert.equal(response.ok, true, `the member signs in: ${response.status}`)
    const session = (await response.json()).data
    const switched = await call('/api/auth/switch-context', { body: scope, method: 'POST', token: session.token })
    return switched.token
  } finally {
    await prisma.$disconnect()
  }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
let familyToken = null
try {
  const family = await prepareLocalFamily(api)
  familyToken = family.token
  const scope = {
    organizationId: family.me.context.organizationId,
    projectId: family.me.context.projectId ?? undefined,
    teamId: family.teamId,
  }
  console.log(`family-helper-tools: team ${family.teamId} (${family.origin})`)
  const asParent = (path, options = {}) => call(path, { ...options, token: family.token })
  for (const recruit of (await asParent('/api/v1/agents/recruits')).recruits) {
    if (recruit.hiredAgentId) await asParent(`/api/v1/agents/${recruit.hiredAgentId}?deleteDocuments=true`, { method: 'DELETE' })
  }
  await publishHelperSkills()
  await removeJourneyMembers()
  const memberToken = await ordinaryMember(scope)

  const open = async ({ width, token = family.token, language = 'en-GB' }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language, viewport: { width, height: 844 },
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) json.data.user.preferences = { ...json.data.user.preferences, language }
      await route.fulfill({ json, response })
    })
    const page = await context.newPage()
    // A route still in flight when the context closes is dropped, not an error.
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
  const shot = async (page, name, locator) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await settled(page)
    const path = resolve(evidence, `${name}.png`)
    await (locator ? locator.screenshot({ path }) : page.screenshot({ fullPage: false, path }))
  }
  const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  const hiredId = async (key) => (await asParent('/api/v1/agents/recruits')).recruits.find((recruit) => recruit.key === key)
    ?.hiredAgentId
  const setupOf = async (agentId, token = family.token) => Object.fromEntries((await call(
    `/api/v1/agents/recruits/agents/${agentId}/setup`, { token })).items
    .filter((item) => item.kind === 'access').map((item) => [item.access, item.done]))
  const confirmDialog = (page) => page.getByTestId('family-helper-confirm')

  // A parent adds Tick and Basil, each after seeing what it will be able to do.
  {
    const { context, errors, page } = await open({ width: 1280 })
    for (const [key, name, count] of [['tick', 'Tick', 3], ['basil', 'Basil', 3]]) {
      await goto(page, '/family/helpers?tab=add')
      await page.getByTestId(`family-helper-add-${key}`).click()
      await confirmDialog(page).waitFor()
      await page.getByText(fill(en.access.willBeAble, name)).waitFor()
      const rows = confirmDialog(page).locator('[data-access]')
      assert.equal(await rows.count(), count, `${name} lists what it will be able to do`)
      assert.equal(await confirmDialog(page).locator('[data-can-grant="false"]').count(), 0,
        'a parent may allow all of it')
      // Using the web is the one thing that starts switched off, and the list says so.
      assert.equal(await confirmDialog(page).locator('[data-starts-allowed="false"]').count(), key === 'basil' ? 1 : 0)
      if (key === 'basil') await confirmDialog(page).getByText(en.access.offToStart).waitFor()
      await shot(page, `1280-parent-add-${key}-confirm`)
      await page.getByRole('dialog').getByRole('button', { name: fill(en.access.confirm, name) }).click()
      await page.getByTestId(`family-helper-${key}`).waitFor()
    }
    const tick = await hiredId('tick')
    const basil = await hiredId('basil')
    assert.deepEqual(await setupOf(tick), { calendar_read: true, calendar_write: true, lists: true })
    assert.deepEqual(await setupOf(basil), { browser: false, calendar_read: true, lists: true })
    check('1280 px: a parent adds Tick and Basil after seeing what each may do; using the web starts switched off')

    const basilAccess = page.getByTestId(`family-helper-access-${basil}`)
    await basilAccess.waitFor()
    assert.equal(await basilAccess.locator('[data-allowed="true"]').count(), 2)
    await shot(page, '1280-parent-your-helpers')
    const browserRow = basilAccess.locator('[data-access="browser"]')
    await browserRow.getByRole('switch').click()
    await basilAccess.locator('[data-access="browser"][data-allowed="true"]').waitFor()
    assert.equal((await setupOf(basil)).browser, true, 'allowed on the server')
    await shot(page, '1280-parent-basil-browser-allowed', page.getByTestId('family-helper-basil'))
    await browserRow.getByRole('switch').click()
    await basilAccess.locator('[data-access="browser"][data-allowed="false"]').waitFor()
    assert.equal((await setupOf(basil)).browser, false, 'taken away on the server')
    check('1280 px: a parent allows Basil the web on its card and takes it away again')
    assert.ok(await noSideScroll(page))
    assert.deepEqual(errors, [])
    await context.close()
  }

  // On a phone the cards and the question fit.
  {
    const { context, errors, page } = await open({ width: 390 })
    await goto(page, '/family/helpers')
    await page.getByTestId(`family-helper-access-${await hiredId('basil')}`).waitFor()
    assert.ok(await noSideScroll(page), '390: no sideways scroll')
    await page.getByTestId('family-helper-basil').scrollIntoViewIfNeeded()
    await shot(page, '390-parent-basil-card', page.getByTestId('family-helper-basil'))
    await goto(page, '/family/helpers?tab=add')
    await page.getByTestId('family-helper-add-clip').click()
    await confirmDialog(page).waitFor()
    await shot(page, '390-parent-add-clip-confirm')
    await page.getByRole('dialog').getByRole('button', { name: en.access.cancel }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(await hiredId('clip'), null, 'Not now adds nothing')
    assert.deepEqual(errors, [])
    await context.close()
    check('390 px: the card and the question fit a phone, and Not now adds nothing')
  }

  // A real ordinary grown-up adds Clip: what only a parent may allow waits for a parent.
  {
    const { context, errors, page } = await open({ width: 1280, token: memberToken })
    await goto(page, '/family/helpers?tab=add')
    await page.getByTestId('family-helper-add-clip').click()
    await confirmDialog(page).waitFor()
    assert.equal(await confirmDialog(page).locator('[data-can-grant="false"]').count(), 2,
      'the browser and email are a parent’s to allow')
    await page.getByText(en.access.parentLater).first().waitFor()
    await page.getByText(fill(en.access.addWithoutRest, 'Clip')).waitFor()
    await shot(page, '1280-member-add-clip-confirm')
    await page.getByRole('dialog').getByRole('button', { name: fill(en.access.confirm, 'Clip') }).click()
    await page.getByTestId('family-helper-clip').waitFor()
    const clip = await hiredId('clip')
    assert.deepEqual(await setupOf(clip), { browser: false, email_read: false }, 'Clip joins without them')
    const clipAccess = page.getByTestId(`family-helper-access-${clip}`)
    await clipAccess.waitFor()
    assert.equal(await clipAccess.getByRole('switch').count(), 0, 'nothing the member may change')
    await clipAccess.getByText(en.access.askParent).first().waitFor()
    await shot(page, '1280-member-clip-card', page.getByTestId('family-helper-clip'))
    assert.deepEqual(errors, [])
    await context.close()
    check('1280 px: an ordinary member adds Clip without its browser or email, and is told a parent can allow them')
  }
  {
    const { context, errors, page } = await open({ width: 390, token: memberToken })
    await goto(page, '/family/helpers')
    const clipAccess = page.getByTestId(`family-helper-access-${await hiredId('clip')}`)
    await clipAccess.waitFor()
    assert.ok(await noSideScroll(page))
    await page.getByTestId('family-helper-clip').scrollIntoViewIfNeeded()
    await shot(page, '390-member-clip-card', page.getByTestId('family-helper-clip'))
    assert.deepEqual(errors, [])
    await context.close()
    check('390 px: the member’s view of Clip fits a phone')
  }

  // A parent allows Clip's browser later, from Clip's card.
  {
    const { context, errors, page } = await open({ width: 1280 })
    await goto(page, '/family/helpers')
    const clip = await hiredId('clip')
    const row = page.getByTestId(`family-helper-access-${clip}`).locator('[data-access="browser"]')
    await row.getByRole('switch').click()
    await page.locator(`[data-testid="family-helper-access-${clip}"] [data-access="browser"][data-allowed="true"]`)
      .waitFor()
    assert.deepEqual(await setupOf(clip), { browser: true, email_read: false })
    assert.deepEqual(errors, [])
    await context.close()
    check('1280 px: a parent gives Clip its browser later, on its card')
  }

  // Czech words on the card.
  {
    const { context, errors, page } = await open({ width: 390, language: 'cs' })
    await goto(page, '/family/helpers')
    await page.getByText(cs.access.lists).first().waitFor()
    await page.getByTestId('family-helper-tick').scrollIntoViewIfNeeded()
    await shot(page, '390-czech-tick-card', page.getByTestId('family-helper-tick'))
    assert.deepEqual(errors, [])
    await context.close()
    check('390 px: a Czech reader reads what a helper may do in Czech')
  }

  // The work interface: the same access on the agent's Getting started. A work
  // team's shelf lists only work recruits, so Clip is found while it is a family.
  const clip = await hiredId('clip')
  setTeamInterface(family.teamId, 'work')
  try {
    const { context, errors, page } = await open({ width: 1280 })
    await goto(page, `/admin/agents/${clip}`)
    const row = page.locator('[data-setup-step="access:email_read"]')
    await row.waitFor({ timeout: 120_000 })
    await page.getByText(work.access.emailRead.todo).waitFor()
    await page.getByText(work.access.browser.done).waitFor()
    await shot(page, '1280-work-getting-started', row.locator('xpath=ancestor::section[1]'))
    assert.deepEqual(errors, [])
    await context.close()
    check('1280 px: the work interface lists the same access on Getting started, with its switch')
  } finally {
    setTeamInterface(family.teamId, 'family')
  }
} finally {
  // The member's Clip goes the ordinary way, then the member.
  const clip = await fetch(`${API_URL}/api/v1/agents/recruits`, { headers: { authorization: `Bearer ${familyToken}` } })
    .then((response) => response.json()).then((body) => body.data?.recruits?.find((recruit) => recruit.key === 'clip'))
    .catch(() => null)
  if (clip?.hiredAgentId && familyToken) {
    await fetch(`${API_URL}/api/v1/agents/${clip.hiredAgentId}?deleteDocuments=true`,
      { headers: { authorization: `Bearer ${familyToken}` }, method: 'DELETE' }).catch(() => undefined)
  }
  await removeJourneyMembers().catch((error) => console.error('family-helper-tools: cleanup failed', error))
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-helper-tools: ${checks.length} checks passed; screenshots in ${evidence}`)
