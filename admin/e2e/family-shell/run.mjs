// The family shell's base journey (`pnpm --filter @nessie/admin test:e2e:family-shell`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family (local-family.mjs), then at 1280
// and 390 px opens every section and checks its title, the rail or the tab
// bar and its More sheet, that a work route lands on family Home, that a child
// or other grown-up (an ordinary member) sees neither Safe nor Parents, and
// that the Czech words load. It then makes the team a work team, checks a
// family route lands on the work home in the work shell, and makes it a
// family again. Screenshots go to FAMILY_SHELL_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily, setTeamInterface } from './local-family.mjs'

const evidence = process.env.FAMILY_SHELL_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_SHELL_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_SHELL_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const ids = JSON.parse(readFileSync(resolve(ADMIN_ROOT, 'src', 'navigation', 'family-sections.json'), 'utf8'))
const english = catalog('en-GB', 'family-shell').sections
const czech = catalog('cs', 'family-shell').sections
const SECTIONS = ids.map((id) => ({
  id,
  path: id === 'home' ? '/family' : `/family/${id}`,
  title: catalog('en-GB', `family-${id}`).title,
  parentsOnly: id === 'safe' || id === 'parents',
}))
const RAIL = ['home', 'chat', 'lists', 'calendar', 'helpers', 'notes', 'safe', 'parents', 'help']
const TABS = ['home', 'chat', 'lists', 'calendar']
const MORE = ['helpers', 'notes', 'safe', 'parents', 'me', 'help']
const words = (list, names = english) => list.map((id) => names[id])

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
let family
try {
  family = await prepareLocalFamily(api)
  console.log(`family-shell: team ${family.teamId} (${family.origin})`)

  const open = async ({ width, as = 'parent', language }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 844 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), family.token)
    // The rail and tabs follow `/me`; a member's and a Czech reader's view is
    // the parent's answer with that one fact changed.
    await context.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.data?.user) {
        if (as === 'member') json.data.user.roleIds = ['member']
        json.data.user.preferences = { ...json.data.user.preferences, language: language ?? 'en-GB' }
      }
      await route.fulfill({ json, response })
    })
    // The signed-in account is the parent, who is in the parents' project; an
    // ordinary member's project list never holds a protected project they are
    // not in, which is what keeps the Safe off their rail.
    if (as === 'member') {
      await context.route((url) => url.pathname === '/api/v1/tasks/projects', async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        const response = await route.fetch()
        const json = await response.json()
        assert.ok(Array.isArray(json?.data), 'the project list is an array under data')
        json.data = json.data.filter((project) => project.visibility !== 'protected')
        await route.fulfill({ json, response })
      })
    }
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    // A read still on its way when a page closes is nobody's failure.
    const close = async () => {
      await context.unrouteAll({ behavior: 'ignoreErrors' })
      await context.close()
    }
    return { close, context, errors, page }
  }

  const heading = (page) => page.locator('h1:visible').first()
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  // Home's title is its greeting ("Good afternoon, Sarah"), every other section's its name.
  const expectTitle = async (page, title) => {
    const greeting = title === SECTIONS[0].title ? '^Good (morning|afternoon|evening)' : null
    await page.waitForFunction(({ expected, pattern }) => [...document.querySelectorAll('h1')]
      .some((node) => node.offsetParent !== null
        && (pattern ? new RegExp(pattern).test(node.textContent?.trim() ?? '') : node.textContent?.trim() === expected)),
    { expected: title, pattern: greeting })
  }
  // A screenshot waits for the opening hold to leave and for the fonts.
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  // The sheet slides up; it is settled once its last row is wholly on screen.
  const sheetSettled = (page) => page.waitForFunction(() => {
    const rows = document.querySelectorAll('[data-family-more] .family-more-row')
    const last = rows[rows.length - 1]?.getBoundingClientRect()
    return Boolean(last) && last.bottom <= window.innerHeight && last.top >= 0
  })
  const labels = (locator) => locator.evaluateAll((nodes) => nodes.map((node) =>
    node.querySelector('.family-nav-label, .fam-tab-word')?.textContent?.trim() ?? ''))

  for (const width of [1280, 390]) {
    const phone = width === 390
    const { close, errors, page } = await open({ width })
    for (const section of SECTIONS) {
      await goto(page, section.path)
      await expectTitle(page, section.title)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.shell), 'family')
      assert.equal(await page.locator('.admin-shell').count(), 0, 'a family gets none of the work shell')
      if (phone) {
        assert.deepEqual(await labels(page.locator('.fam-tabs > .fam-tab')), [...words(TABS), 'More'])
        assert.equal(await page.locator('.fam-sidebar').count(), 0)
      } else {
        assert.deepEqual(await labels(page.locator('.fam-sidebar > .fam-tab')), words(RAIL))
        assert.equal(await page.locator('.fam-sidebar-foot .fam-tab').count(), 1)
        assert.equal(await page.locator('.fam-tabs').count(), 0)
      }
      // Setup has no entry of its own, so nothing is marked there.
      const current = await page.locator('[aria-current="page"][data-family-section]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-family-section')))
      const expected = phone && MORE.includes(section.id) ? 'more' : section.id === 'setup' ? null : `family-${section.id}`
      assert.deepEqual(current, expected ? [expected] : [], `${section.path} marks its own entry`)
      await shot(page, `${width}-${section.id}`)
    }
    check(`${width} px: every section opens with its title in the family frame`)

    if (phone) {
      await goto(page, '/family')
      await page.locator('.fam-tabs [data-family-section="more"]').click()
      const sheet = page.locator('[data-family-more]')
      await sheet.waitFor()
      await sheetSettled(page)
      assert.deepEqual(await labels(sheet.locator('.family-more-row')), words(MORE))
      await shot(page, `${width}-more-sheet`)
      await sheet.locator('[data-family-section="family-notes"]').click()
      await page.waitForURL(`${ADMIN_URL}/family/notes`)
      await expectTitle(page, SECTIONS.find((section) => section.id === 'notes').title)
      await page.locator('.fam-tabs [data-family-section="family-chat"]').click()
      await page.waitForURL(`${ADMIN_URL}/family/chat`)
      check('390 px: More lists Helpers, Notes, Safe, Parents, Me and Help, and its rows and the tabs open sections')
    } else {
      await goto(page, '/family')
      await page.locator('.fam-sidebar [data-family-section="family-lists"]').click()
      await page.waitForURL(`${ADMIN_URL}/family/lists`)
      await page.locator('.fam-sidebar-foot .fam-tab').click()
      await page.waitForURL(`${ADMIN_URL}/family/me`)
      await expectTitle(page, SECTIONS.find((section) => section.id === 'me').title)
      check('1280 px: the rail and the picture open their sections')
    }

    for (const workPath of ['/admin/agents', '/projects']) {
      await goto(page, workPath)
      await page.waitForURL(`${ADMIN_URL}/family`)
      await expectTitle(page, SECTIONS[0].title)
    }
    // A work address with a family screen of its own opens that screen (navigation/family-addresses.ts).
    await goto(page, '/channels')
    await page.waitForURL(`${ADMIN_URL}/family/chat`)
    check(`${width} px: a work route in a family lands on family Home, or on the family screen it names`)
    assert.deepEqual(errors, [])
    await close()

    const member = await open({ width, as: 'member' })
    await goto(member.page, '/family')
    await expectTitle(member.page, SECTIONS[0].title)
    if (phone) {
      await member.page.locator('.fam-tabs [data-family-section="more"]').click()
      const sheet = member.page.locator('[data-family-more]')
      await sheet.waitFor()
      await sheetSettled(member.page)
      assert.deepEqual(await labels(sheet.locator('.family-more-row')), words(['helpers', 'notes', 'me', 'help']))
      await shot(member.page, `${width}-member-more-sheet`)
      await member.page.keyboard.press('Escape')
    } else {
      assert.deepEqual(await labels(member.page.locator('.fam-sidebar > .fam-tab')),
        words(RAIL.filter((id) => id !== 'safe' && id !== 'parents')))
      await shot(member.page, `${width}-member-home`)
    }
    for (const section of SECTIONS.filter((entry) => entry.parentsOnly)) {
      await goto(member.page, section.path)
      await member.page.waitForURL(`${ADMIN_URL}/family`)
      await expectTitle(member.page, SECTIONS[0].title)
    }
    assert.deepEqual(member.errors, [])
    await member.close()
    check(`${width} px: an ordinary member sees neither Safe nor Parents, and their addresses land on Home`)
  }

  const czechReader = await open({ width: 390, language: 'cs' })
  await goto(czechReader.page, '/family/lists')
  await expectTitle(czechReader.page, catalog('cs', 'family-lists').title)
  assert.deepEqual(await labels(czechReader.page.locator('.fam-tabs > .fam-tab')),
    [...words(TABS, czech), catalog('cs', 'family-shell').navigation.more])
  await shot(czechReader.page, '390-czech-lists')
  assert.deepEqual(czechReader.errors, [])
  await czechReader.close()
  check('390 px: a Czech reader gets the Czech section names and page')

  setTeamInterface(family.teamId, 'work')
  for (const width of [1280, 390]) {
    const work = await open({ width })
    await goto(work.page, '/family/chat')
    await work.page.waitForURL(`${ADMIN_URL}/channels`)
    await work.page.waitForFunction(() => document.documentElement.dataset.shell === 'work')
    await work.page.locator('.admin-shell').first().waitFor()
    assert.equal(await work.page.locator('[data-family-shell]').count(), 0)
    await heading(work.page).waitFor()
    await shot(work.page, `${width}-work-team`)
    assert.deepEqual(work.errors, [])
    await work.close()
  }
  check('a work team keeps the work shell, and a family route there lands on the work home')
} finally {
  if (family) setTeamInterface(family.teamId, 'family')
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-shell: ${checks.length} checks passed; screenshots in ${evidence}`)
