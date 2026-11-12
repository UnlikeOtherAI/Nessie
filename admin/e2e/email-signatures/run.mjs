import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

process.env.NESSIE_EMAIL_SIGNATURES_E2E_FIXTURE = '1'
const capture = process.argv.includes('--capture')
const stamp = '2026-10-21T12:00:00.000Z'
const template = 'Kind regards,\n\n**{FULL_NAME}**\n{POSITION}\nTel: {PHONE}\n{EMAIL} · acme.example'
const fields = [
  { id: 'f1111111-1111-4111-8111-111111111111', key: 'POSITION', label: 'Position', position: 0 },
  { id: 'f2222222-2222-4222-8222-222222222222', key: 'PHONE', label: 'Phone', position: 1 },
]
const users = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', displayName: 'Ada Lovelace' },
  { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', displayName: 'Grace Hopper' },
]
const output = process.env.EMAIL_SIGNATURES_SCREENSHOT_DIR
  || resolve(REPO_ROOT, 'e2e/screenshots/email-signatures')
const errorResponse = (route, status = 500) => route.fulfill({ status,
  json: { error: { code: status === 404 ? 'NOT_FOUND' : 'UNAVAILABLE', message: 'fixture unavailable' } } })
let active
const open = async (browser, width, mode = 'filled', locale = 'en-GB') => {
  const state = {
    template: mode === 'empty' ? '' : template,
    fields: mode === 'empty' ? [] : fields.map((field) => ({ ...field })),
    values: {
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { POSITION: 'Head of Research', PHONE: '+44 20 7946 0001' },
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': {},
    },
    mailbox: { enabled: mode !== 'mailbox-off', agentIdentity: mode === 'agent' ? 'agent' : 'person',
      contactUserId: mode === 'nobody' ? null : 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', agentSubtitle: null },
    writes: [],
  }
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
  const unexpected = []
  const routeFixture = async (route) => {
    if (route.request().isNavigationRequest()) return route.fulfill({
      contentType: 'text/html',
      body: await fetch(`${ADMIN_URL}/e2e/email-signatures/index.html`).then((r) => r.text()),
    })
    return route.continue()
  }
  await context.route('**/signature-tab', routeFixture)
  await context.route('**/mailbox', routeFixture)
  await context.route('**/mailbox?*', routeFixture)
  await context.route('**/mine', routeFixture)
  await context.route('**/mine?*', routeFixture)
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const respond = (data, meta) => route.fulfill({ json: { data, ...(meta ? { meta } : {}) } })
    if (path === '/api/email-signature' && method === 'GET') return respond({
      template: { bodyMarkdown: state.template, updatedAt: state.template ? stamp : null },
      fields: state.fields, canManage: mode !== 'reader',
    })
    if (path === '/api/email-signature/template' && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      state.template = body.bodyMarkdown
      // The live route answers with the template alone.
      return respond({ bodyMarkdown: state.template, updatedAt: stamp })
    }
    if (path === '/api/email-signature/fields' && method === 'POST') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      const key = body.label.toUpperCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
      const field = { id: `f3333333-3333-4333-8333-${String(state.fields.length).padStart(12, '0')}`,
        key, label: body.label, position: state.fields.length }
      state.fields.push(field)
      return respond(field)
    }
    const fieldWrite = path.match(/^\/api\/email-signature\/fields\/([^/]+)$/)
    if (fieldWrite && method === 'PATCH') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      const field = state.fields.find((row) => row.id === fieldWrite[1])
      Object.assign(field, body)
      return respond(field)
    }
    if (fieldWrite && method === 'DELETE') {
      state.writes.push({ method, path })
      state.fields = state.fields.filter((row) => row.id !== fieldWrite[1])
      return respond({ ok: true })
    }
    const values = path.match(/^\/api\/email-signature\/values\/([^/]+)$/)
    if (values && method === 'GET') return respond({ userId: values[1], values: state.values[values[1]] ?? {} })
    if (values && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      state.values[values[1]] = body.values
      return respond({ userId: values[1], values: body.values })
    }
    const mailbox = path.match(/^\/api\/accounts\/([^/]+)\/signature$/)
    if (mailbox && method === 'GET') return respond(state.mailbox)
    if (mailbox && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      Object.assign(state.mailbox, body)
      return respond(state.mailbox)
    }
    if (path === '/api/users') return respond(users)
    if (path === '/api/team/members') return respond({ items: users.map((user, index) => ({
      userId: user.id, uoaSub: `subject-${index}`, displayName: index === 0 ? null : user.displayName,
      email: null, status: 'ACTIVE', orgRole: 'member', teams: [],
    })), permissions: {} }, { hasMore: false, nextCursor: null, prevCursor: null })
    // Avatars fall back to initials; the picture bytes are not this suite's subject.
    if (/^\/api\/users\/[^/]+\/avatar/.test(path)) return errorResponse(route, 404)
    if (path.startsWith('/api/auth/')) return errorResponse(route, 401)
    unexpected.push(`${method} ${path}`)
    return errorResponse(route)
  })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  active = { context, errors, page, state, unexpected }
  return active
}
const screenshot = async (page, name) => {
  if (capture) await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false,
    'no horizontal page overflow')
}
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then((r) => r.text())).includes('@vite/client'))
  if (capture) await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    // The company template: editor, raw mode, insert field, fields manager, preview.
    const panel = await open(browser, width)
    const { page, state } = panel
    await page.goto(`${ADMIN_URL}/signature-tab`)
    await page.getByRole('button', { name: 'Save signature' }).waitFor()
    await page.getByText('Ada Lovelace Head of Research', { exact: false }).first().waitFor()
    await screenshot(page, `template-${width}`)
    // Raw mode shows the Markdown source; inserting a field drops a {KEY} token.
    await page.getByRole('radio', { name: 'Raw text', exact: true }).click()
    const raw = page.getByRole('textbox', { name: 'Company signature template' })
    assert.ok((await raw.inputValue()).includes('{FULL_NAME}'))
    await page.getByRole('button', { name: 'Insert field', exact: true }).click()
    await page.getByRole('menuitem', { name: /Phone/ }).click()
    assert.ok((await raw.inputValue()).includes('{PHONE}'))
    await screenshot(page, `template-raw-${width}`)
    // Save sends the edited Markdown.
    await page.getByRole('button', { name: 'Save signature' }).click()
    await page.getByRole('button', { name: 'Save signature' }).and(page.locator(':disabled')).waitFor()
    assert.equal(state.writes.at(-1).path, '/api/email-signature/template')
    // A new field's key is previewed as it is typed, then created.
    await page.getByRole('textbox', { name: 'New field name' }).fill('Mobile phone')
    await page.getByText('The template will use {MOBILE_PHONE}.').waitFor()
    await screenshot(page, `field-key-preview-${width}`)
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    await page.getByText('{MOBILE_PHONE}', { exact: true }).waitFor()
    // Removing a field asks first and says what is lost.
    await page.getByRole('button', { name: 'Remove the field Mobile phone' }).click()
    await page.getByText(/everyone's answers to it are deleted/).waitFor()
    await screenshot(page, `field-remove-confirm-${width}`)
    await page.getByRole('button', { name: 'Remove field', exact: true }).click()
    await page.getByText('{MOBILE_PHONE}', { exact: true }).waitFor({ state: 'detached' })
    assert.deepEqual(panel.errors, [])
    assert.deepEqual(panel.unexpected, [])
    await panel.context.close()

    // The mailbox section: switch, person identity with avatar dropdown, details form.
    const mailbox = await open(browser, width)
    await mailbox.page.goto(`${ADMIN_URL}/mailbox`)
    const use = mailbox.page.getByRole('switch', { name: 'Use the company signature' })
    await use.waitFor()
    assert.equal(await use.isChecked(), true)
    await mailbox.page.getByRole('button', { name: /Ada Lovelace/ }).waitFor()
    await mailbox.page.getByText(/Ada Lovelace's own signature details/).waitFor()
    await mailbox.page.getByText('Head of Research', { exact: false }).first().waitFor()
    await screenshot(mailbox.page, `mailbox-person-${width}`)
    // The avatar dropdown lists people with faces and picks one.
    await mailbox.page.getByRole('button', { name: /Ada Lovelace/ }).click()
    await mailbox.page.getByRole('option', { name: /Grace Hopper/ }).waitFor()
    await screenshot(mailbox.page, `mailbox-person-picker-${width}`)
    await mailbox.page.getByRole('option', { name: /Grace Hopper/ }).click()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { contactUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })
    // Switching to the agent identity offers the subtitle with its default.
    await mailbox.page.getByRole('radio', { name: 'Sign as the agent' }).click()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { agentIdentity: 'agent' })
    const subtitle = mailbox.page.getByRole('textbox', { name: "Line under the agent's name" })
    await subtitle.waitFor()
    assert.equal(await subtitle.getAttribute('placeholder'), 'Your AI colleague — yes, really')
    await subtitle.fill('Our AI colleague (it never sleeps)')
    await mailbox.page.getByRole('button', { name: 'Save line' }).click()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { agentSubtitle: 'Our AI colleague (it never sleeps)' })
    await screenshot(mailbox.page, `mailbox-agent-${width}`)
    // The switch saves when pressed; everything below folds away with it.
    await use.click()
    await use.and(mailbox.page.locator('[aria-checked="false"]')).waitFor()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { enabled: false })
    await mailbox.page.getByRole('radio', { name: 'Sign as the agent' }).waitFor({ state: 'detached' })
    await screenshot(mailbox.page, `mailbox-off-${width}`)
    assert.deepEqual(mailbox.errors, [])
    assert.deepEqual(mailbox.unexpected, [])
    await mailbox.context.close()

    // Your settings: the person's own answers save as typed values.
    const mine = await open(browser, width)
    await mine.page.goto(`${ADMIN_URL}/mine`)
    const position = mine.page.getByRole('textbox', { name: 'Position', exact: true })
    await position.waitFor()
    assert.equal(await position.inputValue(), 'Head of Research')
    await position.fill('Countess of Computing')
    await mine.page.getByRole('button', { name: 'Save details' }).click()
    await mine.page.getByText('Saved.', { exact: true }).waitFor()
    assert.deepEqual(mine.state.writes.at(-1).body.values.POSITION, 'Countess of Computing')
    await screenshot(mine.page, `mine-${width}`)
    assert.deepEqual(mine.errors, [])
    assert.deepEqual(mine.unexpected, [])
    await mine.context.close()

    // A UOA-bound person with no asserted profile still appears in the picker.
    // Previewing their signature never borrows a stale local profile name.
    const uoa = await open(browser, width, 'uoa')
    await uoa.page.goto(`${ADMIN_URL}/mailbox?uoa=1`)
    await uoa.page.getByRole('button', { name: /Unnamed member/ }).waitFor()
    await screenshot(uoa.page, `mailbox-uoa-unnamed-${width}`)
    assert.equal(await uoa.page.getByText('Ada Lovelace').count(), 0)
    assert.deepEqual(uoa.errors, [])
    assert.deepEqual(uoa.unexpected, [])
    await uoa.context.close()

    const uoaMine = await open(browser, width, 'uoa')
    await uoaMine.page.goto(`${ADMIN_URL}/mine?uoa=1`)
    await uoaMine.page.getByRole('textbox', { name: 'Position', exact: true }).waitFor()
    await screenshot(uoaMine.page, `mine-uoa-unnamed-${width}`)
    assert.equal(await uoaMine.page.getByText('Ada Lovelace').count(), 0)
    assert.deepEqual(uoaMine.errors, [])
    assert.deepEqual(uoaMine.unexpected, [])
    await uoaMine.context.close()

    // An empty install explains itself instead of showing a blank editor.
    const empty = await open(browser, width, 'empty')
    await empty.page.goto(`${ADMIN_URL}/signature-tab`)
    await empty.page.getByText('Nothing to show yet — write the signature above.').waitFor()
    await screenshot(empty.page, `template-empty-${width}`)
    await empty.context.close()
  }
  console.log(capture ? `Email signatures journey passed; screenshots: ${output}`
    : 'Email signatures journey passed; screenshot capture disabled')
} catch (error) {
  console.error(active?.errors, active?.unexpected, active?.state.writes.slice(-6))
  console.error(await active?.page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
