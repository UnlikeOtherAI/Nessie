// Showing and editing saved secrets (`pnpm --filter @nessie/admin test:e2e:family-safe-secrets`).
// Headless, against a real local API and admin on this worktree's ports, with
// the local memory vault (`NESSIE_LOCAL_SECRETS_MEMORY=1`), so a login really
// saves and shows. Every value is obviously fake.
//
// The family Safe: a parent saves a login, is asked to sign in again, sees and
// copies the password, watches it hide by itself (after thirty seconds, and
// when the window loses focus), edits the user name and changes the password.
// A grown-up let in does the same on a phone. A child and an ordinary member
// are refused on the server. Then the same team, as a work team, does it on
// Access keys for a team key. Czech and English, 1280 and 390 px. Screenshots
// go to FAMILY_SAFE_SECRETS_EVIDENCE_DIR, outside the checkout. Exit 0 only
// when every check ran and passed.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { FAMILY_OWNER, prepareLocalFamily, setTeamInterface } from '../family-shell/local-family.mjs'

const evidence = process.env.FAMILY_SAFE_SECRETS_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set FAMILY_SAFE_SECRETS_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'FAMILY_SAFE_SECRETS_EVIDENCE_DIR must be outside the checkout')
await mkdir(evidence, { recursive: true })
// The API this journey starts keeps secrets in its own memory; nothing goes to disk.
process.env.NESSIE_LOCAL_SECRETS_MEMORY = '1'
// Every person here signs in again from one address, run after run; the limits
// themselves are proven by `@nessie/api test:family-safe-secrets`.
process.env.NESSIE_RATE_LIMIT_STEP_UP_IP_MAX = '1000'
process.env.NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_MAX = '1000'
process.env.NESSIE_RATE_LIMIT_SECRET_REVEAL_ACCOUNT_MAX = '1000'
process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX = '1000'
process.env.NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX = '1000'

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

const run = randomUUID().slice(0, 6)
const GRAN = { displayName: 'Grandma Jo', email: 'gran-family-secrets@example.test', password: 'family-secrets-gran-password' }
const TOM = { displayName: 'Theo Carter', email: 'tom-family-secrets@example.test', password: 'family-secrets-tom-password' }
const UMA = { displayName: 'Uncle Uma', email: 'uma-family-secrets@example.test', password: 'family-secrets-uma-password' }
const FAKE = `obviously-fake-${run}-Hunter2`
const FAKE_CHANGED = `obviously-fake-${run}-changed`
const GRAN_FAKE = `obviously-fake-${run}-gran`
const GRAN_FAKE_CHANGED = `obviously-fake-${run}-second-gran`
const WORK_FAKE = `obviously-fake-${run}-work-key`
const WORK_FAKE_CHANGED = `obviously-fake-${run}-second-work-key`
const ALL_FAKES = [FAKE, FAKE_CHANGED, GRAN_FAKE, WORK_FAKE, WORK_FAKE_CHANGED]

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
let familyTeamId = null
try {
  const family = await prepareLocalFamily(api)
  assert.equal(family.me.user.email, FAMILY_OWNER.email, 'run on a database whose first owner is the local family\'s parent')
  const { teamId } = family.me.context
  familyTeamId = teamId
  console.log(`family-safe-secrets: team ${teamId}`)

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
  const uma = await person(UMA)
  await request(`/api/v1/identity/people/${tom.id}/supervision`, family.token, { body: { ageBand: '8-9', supervised: true }, method: 'PUT' })
  const channels = await request('/api/v1/messaging/channels', family.token)
  const main = channels.filter((channel) => channel.type === 'standard' && channel.visibility === 'public'
    && !channel.systemChannelType).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const projects = await request('/api/v1/tasks/projects', family.token)
  const parents = projects.filter((project) => project.visibility === 'protected' && project.id !== main.projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  assert.ok(parents?.id, 'the family has its parents\' project')
  await call(`/api/v1/tasks/projects/${parents.id}/members`, family.token, { body: { userId: gran.id }, method: 'POST' })
  check('a family with a parent, Gran (a grown-up let into the Safe), Uma (a grown-up who is not) and Tom (supervised)')

  const open = async (width, { language = 'en-GB', token = family.token } = {}) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: language,
      permissions: ['clipboard-read', 'clipboard-write'],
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
  /** A screenshot; unless `showing` names the value on purpose, no fake value may be readable on it. */
  const shot = async (page, name, { showing = null } = {}) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    const text = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('input, textarea')]
      .filter((field) => field.type !== 'password').map((field) => field.value).join(' '))
    for (const fake of ALL_FAKES) {
      if (fake !== showing) assert.equal(text.includes(fake), false, `${name}: ${fake} is on screen`)
    }
    if (showing) assert.ok(text.includes(showing), `${name}: the shown value is on screen`)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const until = async (condition, what, tries = 120) => {
    for (let attempt = 0; attempt < tries; attempt += 1) {
      if (await condition()) return
      await new Promise((done) => setTimeout(done, 250))
    }
    throw new Error(`Timed out waiting until ${what}`)
  }
  const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText())
  const expireProofs = (userId) => prisma.secretRevealVerification.updateMany({ where: { userId },
    data: { expiresAt: new Date(Date.now() - 1_000) } })
  const login = (page, what) => page.locator('.fsafe-row', { hasText: what })

  /** Sign in again in the dialog the row opened, with these words. */
  const signInAgain = async (page, { intro, password, title }) => {
    const dialog = page.getByRole('dialog', { name: title })
    await dialog.waitFor()
    await dialog.getByText(intro).waitFor()
    await dialog.locator('input[type="password"]').fill(password)
    return dialog
  }

  // ── 1280 px, the parent: save, sign in again, show, copy, hide, edit, change ──
  const broadband = `Broadband ${run}`
  {
    const { context, errors, page } = await open(1280)
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Safe' }).waitFor()
    await page.getByRole('button', { name: 'Add a login' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('What it is for').fill(broadband)
    await form.getByLabel('User name').fill('carter.family')
    await form.getByLabel('Web address').fill('broadband.example')
    await form.locator('input[type="password"]').fill(FAKE)
    await form.getByLabel('Note').fill('The router is in the hall cupboard.')
    await shot(page, '1280-en-family-add-login')
    await form.getByRole('button', { name: 'Save login' }).click()
    const row = login(page, broadband)
    await row.getByText('carter.family').waitFor()
    await row.getByText('https://broadband.example').waitFor()
    await shot(page, '1280-en-family-login-saved')
    check('1280 px: a parent saves a login; the row shows the user name and the web address, the password hidden')

    await row.getByRole('button', { name: `Show the password for ${broadband}` }).click()
    const dialog = await signInAgain(page, { intro: 'To show this password, sign in again.', password: 'not-the-password',
      title: 'Sign in again' })
    await shot(page, '1280-en-family-sign-in-again')
    await dialog.getByRole('button', { name: 'Show', exact: true }).click()
    await dialog.getByText('That password is not right.').waitFor()
    assert.equal(await dialog.locator('input[type="password"]').inputValue(), '', 'a refused password is cleared')
    await dialog.locator('input[type="password"]').fill(FAMILY_OWNER.password)
    await dialog.getByRole('button', { name: 'Show', exact: true }).click()
    await row.locator('[data-secret-shown]').waitFor()
    assert.equal(await row.locator('[data-secret-shown]').textContent(), FAKE)
    assert.equal(await page.getByRole('dialog').count(), 0, 'the dialog closed and the person is back on the row')
    await shot(page, '1280-en-family-password-shown', { showing: FAKE })
    check('Show asks the parent to sign in again, refuses a wrong password, and returns to the row with the password')

    await row.getByRole('button', { name: `Copy the password for ${broadband}` }).click()
    await until(async () => (await clipboard(page)) === FAKE, 'the password is on the clipboard')
    await row.getByRole('button', { name: `Copy the password for ${broadband}` }).getByText('Copied', { exact: true }).waitFor()
    check('Copy puts the password on the clipboard and says so')

    const shownAt = Date.now()
    await until(async () => (await row.locator('[data-secret-shown]').count()) === 0, 'the password hides by itself', 160)
    const hiddenAfter = Date.now() - shownAt
    assert.ok(hiddenAfter > 20_000, `it stayed while the person looked (${hiddenAfter} ms)`)
    await shot(page, '1280-en-family-password-hidden-again')
    await row.getByRole('button', { name: `Show the password for ${broadband}` }).click()
    await row.locator('[data-secret-shown]').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0, 'within five minutes the same session is not asked again')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await until(async () => (await row.locator('[data-secret-shown]').count()) === 0, 'leaving the window hides it')
    check('the password hides itself after thirty seconds and when the window loses focus')

    await row.getByRole('button', { name: `Edit ${broadband}` }).click()
    const edit = page.getByRole('dialog')
    await edit.getByLabel('User name').fill('carter.home')
    await shot(page, '1280-en-family-edit-login')
    await edit.getByRole('button', { name: 'Save changes' }).click()
    await row.getByText('carter.home').waitFor()
    await row.getByRole('button', { name: `Edit ${broadband}` }).click()
    await page.getByRole('dialog').locator('input[type="password"]').fill(FAKE_CHANGED)
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click()
    await until(async () => (await page.getByRole('dialog').count()) === 0, 'the edit closes')
    await row.getByRole('button', { name: `Show the password for ${broadband}` }).click()
    await row.locator('[data-secret-shown]').waitFor()
    assert.equal(await row.locator('[data-secret-shown]').textContent(), FAKE_CHANGED)
    await shot(page, '1280-en-family-changed-password-shown', { showing: FAKE_CHANGED })
    check('the parent edits the user name without the password, then changes the password')
    assert.deepEqual(errors, [])
    await context.close()
  }

  const secrets = await request('/api/v1/workflows/secrets', family.token)
  const saved = secrets.find((secret) => secret.description === broadband)
  assert.deepEqual([saved.userName, saved.webAddress, saved.note],
    ['carter.home', 'https://broadband.example', 'The router is in the hall cupboard.'])
  assert.equal(JSON.stringify(secrets).includes(FAKE_CHANGED), false, 'the list never carries a value')
  const revealed = await prisma.auditLog.count({ where: { action: 'secret.revealed', resourceType: 'secret' } })
  assert.ok(revealed >= 4, 'every Show and Copy wrote its audit row')
  const audit = await prisma.auditLog.findMany({ where: { action: { startsWith: 'secret.' } } })
  for (const fake of ALL_FAKES) assert.equal(JSON.stringify(audit).includes(fake), false, 'no audit row holds a value')
  check('the server keeps the details as fields and audits every reveal without the value')

  // ── 390 px, Gran, let in: the same on a phone ──
  const school = `School portal ${run}`
  {
    const { context, errors, page } = await open(390, { token: gran.token })
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Safe' }).waitFor()
    await page.getByRole('button', { name: 'Add a login' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('What it is for').fill(school)
    await form.getByLabel('User name').fill('gran@school')
    await form.locator('input[type="password"]').fill(GRAN_FAKE)
    await form.getByRole('button', { name: 'Save login' }).click()
    const row = login(page, school)
    await row.getByText('gran@school').waitFor()
    await shot(page, '390-en-family-grown-up-logins')
    await row.getByRole('button', { name: `Show the password for ${school}` }).click()
    const dialog = await signInAgain(page, { intro: 'To show this password, sign in again.', password: GRAN.password,
      title: 'Sign in again' })
    await shot(page, '390-en-family-sign-in-again')
    await dialog.getByRole('button', { name: 'Show', exact: true }).click()
    await row.locator('[data-secret-shown]').waitFor()
    await shot(page, '390-en-family-password-shown', { showing: GRAN_FAKE })
    await row.getByRole('button', { name: `Copy the password for ${school}` }).click()
    await until(async () => (await clipboard(page)) === GRAN_FAKE, 'Gran copied it')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await until(async () => (await row.locator('[data-secret-shown]').count()) === 0, 'it hides when she leaves')
    await row.getByRole('button', { name: `Edit ${school}` }).click()
    await page.getByRole('dialog').getByLabel('User name').fill('gran.carter@school')
    await page.getByRole('dialog').locator('input[type="password"]').fill(GRAN_FAKE_CHANGED)
    await shot(page, '390-en-family-edit-login')
    await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click()
    await row.getByText('gran.carter@school').waitFor()
    // The parent's login is hers to see too, after her own proof.
    const parentRow = login(page, broadband)
    await parentRow.getByRole('button', { name: `Show the password for ${broadband}` }).click()
    await parentRow.locator('[data-secret-shown]').waitFor()
    assert.equal(await parentRow.locator('[data-secret-shown]').textContent(), FAKE_CHANGED)
    check('390 px: Gran, let in, saves a login, signs in again, sees, copies and edits it, and sees the parent\'s')
    assert.deepEqual(errors, [])
    await context.close()
  }
  ALL_FAKES.push(GRAN_FAKE_CHANGED)

  // ── A child and an ordinary member are refused on the server ──
  {
    const reference = saved.reference
    const childProof = await call('/api/v1/workflows/secrets/reveal-verification', tom.token, { body: { currentPassword: TOM.password }, method: 'POST' })
    assert.equal(childProof.status, 403)
    assert.equal(childProof.body.error.code, 'SUPERVISED_MEMBER')
    const childReveal = await call(`/api/v1/workflows/secrets/${reference}/reveal`, tom.token, { body: {}, method: 'POST' })
    assert.equal(childReveal.status, 403)
    assert.equal(childReveal.body.error.code, 'SUPERVISED_MEMBER')
    assert.equal(JSON.stringify(childReveal.body).includes(FAKE_CHANGED), false)
    check('Tom (supervised) is refused proving presence and the reveal, on the server')

    const listed = await request('/api/v1/workflows/secrets', uma.token)
    assert.equal(listed.some((secret) => secret.reference === reference), false, 'Uma does not list the Safe\'s logins')
    assert.equal((await call('/api/v1/workflows/secrets/reveal-verification', uma.token, { body: { currentPassword: UMA.password },
      method: 'POST' })).status, 200)
    const umaReveal = await call(`/api/v1/workflows/secrets/${reference}/reveal`, uma.token, { body: {}, method: 'POST' })
    assert.equal(umaReveal.status, 403)
    assert.equal(umaReveal.body.error.code, 'SECRET_REVEAL_DENIED')
    assert.equal(JSON.stringify(umaReveal.body).includes(FAKE_CHANGED), false)
    check('Uma, a grown-up not let in, proves presence and is still refused the reveal, on the server')
  }

  // ── Czech, 1280 and 390 px: the Safe ──
  for (const width of [1280, 390]) {
    await expireProofs((await request('/api/auth/me', family.token)).user.id)
    const { context, errors, page } = await open(width, { language: 'cs' })
    await goto(page, '/family/safe')
    await page.getByRole('heading', { level: 1, name: 'Trezor' }).waitFor()
    const row = login(page, broadband)
    await row.getByText('carter.home').waitFor()
    await shot(page, `${width}-cs-family-logins`)
    await row.getByRole('button', { name: `Ukázat heslo: ${broadband}` }).click()
    const dialog = await signInAgain(page, { intro: 'Abyste toto heslo viděli, přihlaste se znovu.',
      password: FAMILY_OWNER.password, title: 'Přihlaste se znovu' })
    await shot(page, `${width}-cs-family-sign-in-again`)
    await dialog.getByRole('button', { name: 'Ukázat', exact: true }).click()
    await row.locator('[data-secret-shown]').waitFor()
    await shot(page, `${width}-cs-family-password-shown`, { showing: FAKE_CHANGED })
    await row.getByRole('button', { name: `Skrýt heslo: ${broadband}` }).click()
    assert.equal(await row.locator('[data-secret-shown]').count(), 0, 'Hide hides it at once')
    await row.getByRole('button', { name: `Upravit „${broadband}“` }).click()
    await page.getByRole('dialog').getByLabel('Uživatelské jméno').waitFor()
    await shot(page, `${width}-cs-family-edit-login`)
    await page.getByRole('dialog').getByRole('button', { name: 'Zrušit' }).click()
    check(`${width} px: the Safe's Show, sign in again and Edit in Czech`)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // ── The same team as a work team: Access keys, a team key ──
  setTeamInterface(teamId, 'work')
  const ownerId = (await request('/api/auth/me', family.token)).user.id
  await expireProofs(ownerId)
  const KEY = `WORK_DASHBOARD_${run.toUpperCase().replace(/[^A-Z0-9]/g, '')}`
  for (const [width, language] of [[1280, 'en-GB'], [390, 'en-GB'], [1280, 'cs'], [390, 'cs']]) {
    const english = language === 'en-GB'
    const words = english
      ? { add: 'Add a key', confirm: 'Continue', edit: `Edit ${KEY}`, intro: 'To show this value, sign in again.',
        save: 'Save changes', show: `Show the value of ${KEY}`, title: 'Sign in again', user: 'User name', value: 'New value' }
      : { add: 'Přidat klíč', confirm: 'Pokračovat', edit: `Upravit ${KEY}`, intro: 'Abyste tuto hodnotu viděli, přihlaste se znovu.',
        save: 'Uložit změny', show: `Ukázat hodnotu ${KEY}`, title: 'Přihlaste se znovu', user: 'Uživatelské jméno',
        value: 'Nová hodnota' }
    const { context, errors, page } = await open(width, { language })
    await goto(page, '/settings/security?tab=keys')
    const first = width === 1280 && english
    if (first) {
      await page.getByRole('button', { name: words.add }).first().click()
      const form = page.getByRole('dialog')
      await form.getByLabel('Secret key').fill(KEY)
      await form.locator('input[type="password"]').fill(WORK_FAKE)
      await form.getByLabel('User name').fill('ops@carter.example')
      await form.getByLabel('Web address').fill('dashboard.example')
      await form.getByRole('radio', { name: 'This team' }).check()
      await shot(page, '1280-en-work-add-key')
      await form.getByRole('button', { name: 'Save secret' }).click()
      await until(async () => (await page.getByRole('dialog').count()) === 0, 'the key is saved')
    }
    const show = page.getByRole('button', { name: words.show })
    await show.first().waitFor()
    await shot(page, `${width}-${english ? 'en' : 'cs'}-work-keys`)
    await show.first().click()
    const dialog = await signInAgain(page, { intro: words.intro, password: FAMILY_OWNER.password, title: words.title })
    await shot(page, `${width}-${english ? 'en' : 'cs'}-work-sign-in-again`)
    await dialog.getByRole('button', { name: words.confirm }).click()
    const value = page.locator('[data-secret-shown]').first()
    await value.waitFor()
    const expected = first ? WORK_FAKE : WORK_FAKE_CHANGED
    assert.equal(await value.textContent(), expected)
    await shot(page, `${width}-${english ? 'en' : 'cs'}-work-value-shown`, { showing: expected })
    if (first) {
      await page.getByRole('button', { name: `Copy the value of ${KEY}` }).first().click()
      await until(async () => (await clipboard(page)) === WORK_FAKE, 'the key is on the clipboard')
      await until(async () => (await page.locator('[data-secret-shown]').count()) === 0, 'the value hides by itself', 160)
      await page.getByRole('button', { name: words.edit }).first().click()
      const edit = page.getByRole('dialog')
      await edit.getByLabel(words.user).fill('admin@carter.example')
      await edit.getByLabel(words.value).fill(WORK_FAKE_CHANGED)
      await shot(page, '1280-en-work-edit-key')
      await edit.getByRole('button', { name: words.save }).click()
      await page.getByText('admin@carter.example · https://dashboard.example').first().waitFor()
      await page.getByRole('button', { name: words.show }).first().click()
      await page.locator('[data-secret-shown]').first().waitFor()
      assert.equal(await page.locator('[data-secret-shown]').first().textContent(), WORK_FAKE_CHANGED)
      check('1280 px work: a team key is saved, shown after signing in again, copied, hidden by itself, edited and changed')
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await until(async () => (await page.locator('[data-secret-shown]').count()) === 0, 'leaving hides it')
      check(`${width} px ${english ? 'English' : 'Czech'} work: Access keys asks to sign in again and shows the team key`)
    }
    await expireProofs(ownerId)
    assert.deepEqual(errors, [])
    await context.close()
  }
  const memberReveal = await call(`/api/v1/workflows/secrets/${(await request('/api/v1/workflows/secrets', family.token))
    .find((secret) => secret.name === KEY).reference}/reveal`, uma.token, { body: {}, method: 'POST' })
  assert.equal(memberReveal.body.error.code, 'SECRET_REVEAL_DENIED', 'an ordinary member may not see the team\'s key')
  check('an ordinary member is refused the work team\'s key on the server')
} finally {
  // Leave the team a family, as the other family journeys expect.
  if (familyTeamId) setTeamInterface(familyTeamId, 'family')
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`family-safe-secrets: ${checks.length} checks passed; screenshots in ${evidence}`)
