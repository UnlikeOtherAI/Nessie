// The family Me page's journey (`pnpm --filter @nessie/admin test:e2e:family-me`).
// Headless, against a real local API and admin on this worktree's ports.
//
// It makes the signed-in local team a family, adds Tom (a member who chose no
// colour) and a second, work team the owner also belongs to. At 1280 and 390 px
// the owner picks a portrait (and at 1280 a photo through the cropper), a
// colour and a form of address on Me, each saved through the real API; sees the
// colour on the Calendar beside Tom's turn colour; opens the team switch; and
// changes the language to Czech and back. The API refuses the owner writing
// Tom's colour. Then the team is made a work team and Settings › Profile shows
// the same values. Screenshots go to FAMILY_ME_EVIDENCE_DIR, outside the
// checkout. Exit 0 only when every check ran and passed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { prepareLocalFamily, setTeamInterface } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_ME_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_ME_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_ME_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })

const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
const catalog = (locale, namespace) => JSON.parse(readFileSync(
  resolve(ADMIN_ROOT, 'src', 'i18n', 'locales', locale, `${namespace}.json`), 'utf8'))
const en = catalog('en-GB', 'family-me')
const cs = catalog('cs', 'family-me')
const work = catalog('en-GB', 'settings').personSettings
const calendar = catalog('en-GB', 'family-calendar')
const COLOUR = 'person.colour'
const ADDRESS = 'person.formOfAddress'
const SUFFIX = 'family-me-journey.test'
const WORK_TEAM = 'Journey work team'
const PORTRAIT = resolve(ADMIN_ROOT, 'public', 'family', 'avatars', 'avatar-05-512.webp')

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const cleanup = async (prisma, family) => {
  const { organizationId } = family.me.context
  await prisma.scopedSetting.deleteMany({ where: { organizationId, key: { in: [COLOUR, ADDRESS] } } })
  await prisma.team.deleteMany({ where: { name: WORK_TEAM, project: { organizationId } } })
  await prisma.project.deleteMany({ where: { organizationId, name: WORK_TEAM } })
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${SUFFIX}` } } })
}

const seed = async (prisma, family) => {
  const { organizationId, teamId } = family.me.context
  await cleanup(prisma, family)
  const tom = await prisma.user.create({ data: { displayName: 'Tom', email: `tom@${SUFFIX}` } })
  await prisma.organizationMember.create({ data: { organizationId, userId: tom.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId, userId: tom.id } })
  // The owner also belongs to a work team, so Me offers the existing team switch.
  const project = await prisma.project.create({ data: { organizationId, name: WORK_TEAM } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: WORK_TEAM } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: family.me.user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: family.me.user.id } })
  return { tom }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient()
let family
try {
  family = await prepareLocalFamily(api)
  const { tom } = await seed(prisma, family)
  console.log(`family-me: team ${family.teamId} (${family.origin})`)

  const request = async (path, init = {}) => {
    const response = await fetch(`${API_URL}${path}`, { ...init, headers: {
      authorization: `Bearer ${family.token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) } })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  const stored = async (key) => (await request(`/api/v1/workflows/settings/scoped?keys=${key}&scope=user`))
    .json?.data?.settings?.find((setting) => setting.key === key)?.value ?? null
  const until = async (read, expected) => {
    for (let attempt = 0; attempt < 40 && JSON.stringify(await read()) !== JSON.stringify(expected); attempt += 1) {
      await new Promise((done) => setTimeout(done, 250))
    }
    assert.deepEqual(await read(), expected)
  }
  const avatarId = async () => (await request('/api/auth/me')).json?.data?.user?.avatarAttachmentId ?? null

  const open = async (width) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 },
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), family.token)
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
  const noSideScroll = async (page) =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll')

  // Nobody writes another person's colour, an owner included.
  const refused = await request(`/api/v1/workflows/settings/scoped/${COLOUR}`, { method: 'PUT',
    body: JSON.stringify({ scope: 'user', userId: tom.id, value: 'pink', locked: false }) })
  assert.equal(refused.status, 400)
  assert.equal(refused.json?.error?.code, 'SETTING_PERSONAL_ONLY')
  assert.equal(await prisma.scopedSetting.count({ where: { key: COLOUR, userId: tom.id } }), 0)
  check('the API refuses the owner writing Tom\'s colour, and writes nothing')

  const choices = { 1280: { colour: 'violet', name: 'Violet', address: 'Mum', portrait: 3 },
    390: { colour: 'green', name: 'Green', address: 'Mrs Carter', portrait: 8 } }
  for (const width of [1280, 390]) {
    const choice = choices[width]
    const { context, errors, page } = await open(width)
    await goto(page, '/family/me')
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await shot(page, `${width}-me-before`)
    // A grown-up opens the pictures when they want another one.
    const chooser = page.getByRole('button', { name: en.picture.title, exact: true })
    assert.equal(await page.locator('.fme-picture-tile').count(), 0)
    await chooser.click()
    assert.equal(await page.locator('.fme-picture-tile').count(), 13)
    await shot(page, `${width}-me-pictures`)

    // A portrait, saved as the person's own picture through the profile-picture path.
    const before = await avatarId()
    const saved = page.waitForResponse((response) => response.url().endsWith('/api/auth/me/avatar')
      && response.request().method() === 'PATCH')
    await page.getByRole('button', { name: en.picture.portrait.replace('{{number}}', String(choice.portrait)), exact: true }).click()
    assert.equal((await saved).status(), 200)
    await until(async () => (await avatarId()) !== before, true)
    await until(() => page.locator('.fme-picture-tile').count(), 0)
    assert.equal(await chooser.evaluate((button) => button === document.activeElement), true)
    check(`${width} px: a portrait is saved as the person's own picture`)

    if (width === 1280) {
      const previous = await avatarId()
      await chooser.click()
      await page.locator('.fme-pictures input[type="file"]').setInputFiles(PORTRAIT)
      const cropper = page.getByRole('dialog', { name: en.picture.cropTitle })
      await cropper.waitFor()
      await shot(page, `${width}-photo-cropper`, false)
      const photoSaved = page.waitForResponse((response) => response.url().endsWith('/api/auth/me/avatar')
        && response.request().method() === 'PATCH')
      await cropper.getByRole('button', { name: en.picture.usePhoto }).click()
      assert.equal((await photoSaved).status(), 200)
      await cropper.waitFor({ state: 'detached' })
      await until(async () => (await avatarId()) !== previous, true)
      check('1280 px: a photo goes through the shared cropper and the same picture path')
    }

    // The colour, as round swatches, saved when pressed.
    await page.locator('.fme-colour').getByRole('radio', { name: choice.name, exact: true }).click()
    await until(() => stored(COLOUR), choice.colour)
    // The ring follows the saved setting once its read refreshes.
    await until(() => page.locator('.fme-identity .fam-disc').getAttribute('data-person-colour'), choice.colour)
    check(`${width} px: ${choice.name} is saved as the person's colour and rings their picture`)

    // What helpers call you.
    const address = page.locator('.fme-address')
    await address.getByLabel(en.address.label).fill(choice.address)
    await address.getByRole('button', { name: en.address.save }).click()
    await address.getByText(en.address.saved).waitFor()
    await until(() => stored(ADDRESS), choice.address)
    check(`${width} px: "${choice.address}" is saved as what helpers call the person`)

    assert.ok(await page.locator('.fme-connections').getByText(en.sharing.title).isVisible())
    await noSideScroll(page)
    await shot(page, `${width}-me`)
    // The family frame scrolls inside itself, so the whole page is the layout's own picture.
    await page.locator('.fme-layout').screenshot({ path: resolve(evidence, `${width}-me-whole.png`) })

    // The team switch, for somebody who also belongs to a work team.
    const switcher = page.locator('.fme-switch .mobile-web-home-team')
    await switcher.scrollIntoViewIfNeeded()
    await switcher.click()
    const menu = page.getByRole('menu', { name: 'Teams', exact: true })
    await menu.waitFor()
    assert.ok(await menu.getByText(WORK_TEAM).first().isVisible())
    await shot(page, `${width}-team-switch`, false)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    check(`${width} px: the existing team switch lists the work team`)

    // The colour on the Calendar; Tom, who chose none, takes the family's turn.
    await goto(page, '/family/calendar')
    await page.getByTestId('fcal-whose-everyone').waitFor()
    const row = (name) => page.getByTestId('fcal-whose-person').filter({ hasText: name }).first()
    // The reader's own name is "You" (family-calendar people.you).
    const colourOf = (name) => row(name).locator('[data-person-colour]').getAttribute('data-person-colour')
    assert.equal(await colourOf(calendar.people.you), choice.colour)
    assert.ok(['blue', 'pink', 'green', 'sun'].includes(await colourOf('Tom')))
    assert.notEqual(await colourOf('Tom'), choice.colour)
    await shot(page, `${width}-calendar`)
    check(`${width} px: the Calendar draws the person in ${choice.name}, and Tom in a turn colour`)

    // Czech and back.
    await goto(page, '/family/me')
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await page.locator('.fme-language').getByRole('radio', { name: 'Čeština' }).click()
    await page.getByRole('heading', { level: 1, name: cs.title }).waitFor()
    assert.ok(await page.getByRole('heading', { name: cs.colour.title }).isVisible())
    // Each language choice is saved to the account; let it land before the next one.
    await until(async () => (await request('/api/auth/me')).json?.data?.user?.preferences?.language, 'cs')
    await shot(page, `${width}-me-czech`)
    await page.locator('.fme-layout').screenshot({ path: resolve(evidence, `${width}-me-czech-whole.png`) })
    await page.locator('.fme-language').getByRole('radio', { name: 'English' }).click()
    await page.getByRole('heading', { level: 1, name: en.title }).waitFor()
    await until(async () => (await request('/api/auth/me')).json?.data?.user?.preferences?.language, 'en-GB')
    check(`${width} px: the language changes to Czech and back to English`)

    assert.deepEqual(errors, [])
    await context.close()
  }

  // The work doorway: Settings › Profile shows the same values in a work team.
  setTeamInterface(family.teamId, 'work')
  for (const width of [1280, 390]) {
    const { context, errors, page } = await open(width)
    await goto(page, '/settings/profile')
    const section = page.locator('.settings-group', { has: page.getByText(work.title, { exact: true }) })
    await section.first().waitFor()
    await section.first().scrollIntoViewIfNeeded()
    assert.equal(await section.getByRole('radio', { name: choices[390].name, exact: true }).getAttribute('aria-checked'), 'true')
    assert.equal(await section.getByLabel(work.formOfAddressLabel).inputValue(), choices[390].address)
    await noSideScroll(page)
    await shot(page, `${width}-work-profile`)
    assert.deepEqual(errors, [])
    await context.close()
  }
  check('the work doorway: Settings › Profile shows the same colour and form of address')
} finally {
  if (family) {
    setTeamInterface(family.teamId, 'family')
    await prisma.user.update({ where: { id: family.me.user.id }, data: { avatarAttachmentId: null } })
      .catch((error) => console.error('picture reset failed', error))
    await cleanup(prisma, family).catch((error) => console.error('cleanup failed', error))
  }
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-me: ${checks.length} checks passed; screenshots in ${evidence}`)
