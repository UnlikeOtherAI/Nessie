import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

process.env.NESSIE_EMAIL_SIGNATURES_E2E_FIXTURE = '1'
const stamp = '2026-10-21T12:00:00.000Z'
const organizationId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const pictures = [
  { id: '10000000-0000-4000-8000-000000000001', width: 360, height: 120, name: 'logo' },
  { id: '10000000-0000-4000-8000-000000000002', width: 900, height: 240, name: 'banner' },
]
const presets = [ ['simple', 'Simple'], ['logo-left', 'Logo on the left'], ['banner', 'With a banner'], ['compact', 'Compact'] ]
let pictureBytes
const blankModes = ['empty', 'mailbox-empty', 'compose-admin', 'compose-member']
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
  const canManage = !['reader', 'team-admin', 'named-member', 'compose-member', 'compose-manager-off', 'compose-reader-off'].includes(mode)
  const customAddress = ['mailbox-off', 'compose-manager-off', 'compose-reader-off'].includes(mode)
  const companyId = '11111111-1111-4111-8111-111111111111'
  const hasNamed = ['team-admin', 'named-member'].includes(mode)
  const named = hasNamed ? [{ id: companyId, scope: 'organization', name: 'Acme', bodyMarkdown: '**{FULL_NAME}**\n{POSITION}\n{EMAIL}\n\n**Acme**\n![Acme logo](/api/attachments/' + pictures[0].id + ')',
    design: null, updatedAt: stamp }] : []
  const state = {
    signatureId: null,
    template: blankModes.includes(mode) ? '' : template,
    design: null,
    applyToAll: true,
    images: [],
    failUpload: false,
    fields: fields.map((field) => ({ ...field })),
    values: {
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { POSITION: 'Head of Research',
        ...(mode === 'coverage-unavailable' ? {} : { PHONE: '+44 20 7946 0001' }) },
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb': {},
    },
    mailbox: { enabled: !customAddress, source: customAddress ? 'address' : 'company',
      canManage: mode !== 'compose-reader-off',
      agentIdentity: mode === 'agent' ? 'agent' : 'person',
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
  await context.route('**/compose', routeFixture)
  await context.route('**/admin/email-addresses?tab=signature', routeFixture)
  await context.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const respond = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/comms/email-signature' && method === 'GET') return respond({
      template: { bodyMarkdown: state.template, design: state.design, applyToAll: state.applyToAll,
        updatedAt: state.template ? stamp : null }, images: state.images,
      fields: state.fields, canManage,
      coverage: canManage && mode !== 'coverage-unavailable'
        ? { addresses: 5, signing: state.template ? (state.applyToAll ? 5 : 3) : 0 } : null,
    })
    if (path === '/api/v1/comms/email-signature/catalog' && method === 'GET') return respond({
      canManageOrganization: canManage, canManageTeam: canManage || mode === 'team-admin',
      canChoose: true, templates: named, signatureId: state.signatureId,
      images: hasNamed ? [{ attachmentId: pictures[0].id, imageId: pictures[0].id,
        width: pictures[0].width, height: pictures[0].height }] : [],
    })
    if (path === '/api/v1/comms/email-signature/choice' && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      state.signatureId = body.signatureId
      return respond(body)
    }
    if (path === '/api/v1/comms/email-signature/templates' && method === 'POST') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      const saved = { ...body.template, scope: body.scope, id: '22222222-2222-4222-8222-222222222222', updatedAt: stamp }
      named.push(saved)
      return respond(saved)
    }
    if (path.startsWith('/api/v1/comms/email-signature/templates/') && method === 'DELETE') {
      const id = path.split('/').at(-1)
      state.writes.push({ method, path })
      if (id === state.signatureId) state.signatureId = null
      named.splice(named.findIndex((entry) => entry.id === id), 1)
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/v1/comms/email-signature/template' && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      state.template = body.bodyMarkdown
      state.design = body.design
      state.applyToAll = body.applyToAll
      const published = [state.design?.logo?.attachmentId, state.design?.banner?.attachmentId]
      state.images = pictures.filter(({ id }) => published.includes(id))
        .map(({ id, width, height }) => ({ attachmentId: id, imageId: id, width, height }))
      // The live route answers with the template alone.
      return respond({ ...body, updatedAt: stamp })
    }
    if (path === '/api/v1/knowledge/uploads' && method === 'POST') {
      if (state.failUpload) {
        state.failUpload = false
        return errorResponse(route)
      }
      const index = route.request().postDataBuffer().includes(Buffer.from('filename="logo.png"')) ? 0 : 1
      const picture = pictures[index]
      state.writes.push({ method, path, body: picture.name })
      return respond({ id: picture.id, organizationId, kind: 'image', mime: 'image/png', filename: `${picture.name}.png`,
        sizeBytes: pictureBytes[index].length, width: picture.width, height: picture.height,
        createdAt: stamp, hasThumbnail: false })
    }
    const pictureIndex = pictures.findIndex(({ id }) => ['/api/attachments/', '/api/email-signature/images/']
      .some((prefix) => path === `${prefix}${id}`))
    if (pictureIndex >= 0 && method === 'GET') return route.fulfill({ contentType: 'image/png', body: pictureBytes[pictureIndex] })
    if (path === '/api/v1/comms/email-signature/fields' && method === 'POST') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      const key = body.label.toUpperCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
      const field = { id: `f3333333-3333-4333-8333-${String(state.fields.length).padStart(12, '0')}`,
        key, label: body.label, position: state.fields.length }
      state.fields.push(field)
      return respond(field)
    }
    const fieldWrite = path.match(/^\/api\/v1\/comms\/email-signature\/fields\/([^/]+)$/)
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
    const values = path.match(/^\/api\/v1\/comms\/email-signature\/values\/([^/]+)$/)
    if (values && method === 'GET') return respond({ userId: values[1], values: state.values[values[1]] ?? {} })
    if (values && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      state.values[values[1]] = body.values
      return respond({ userId: values[1], values: body.values })
    }
    const mailbox = path.match(/^\/api\/v1\/identity\/accounts\/([^/]+)\/signature$/)
    if (mailbox && method === 'GET') return respond(state.mailbox)
    if (mailbox && method === 'PUT') {
      const body = route.request().postDataJSON()
      state.writes.push({ method, path, body })
      const { enabled, ...identity } = body
      Object.assign(state.mailbox, identity)
      if (enabled !== undefined) {
        state.mailbox.source = enabled === null ? 'company' : 'address'
        state.mailbox.enabled = enabled ?? state.applyToAll
      }
      return respond(state.mailbox)
    }
    if (path === '/api/v1/identity/users') return respond(users)
    if (path === '/api/v1/identity/team/members') return respond({ items: users.map((user, index) => ({
      userId: user.id, uoaSub: `subject-${index}`, displayName: index === 0 ? null : user.displayName,
      email: null, status: 'ACTIVE', orgRole: 'member', teams: [],
    })), permissions: {} })
    // Avatars fall back to initials; the picture bytes are not this suite's subject.
    if (/^\/api\/v1\/identity\/users\/[^/]+\/avatar/.test(path)) return errorResponse(route, 404)
    if (path.startsWith('/api/auth/')) return errorResponse(route, 401)
    unexpected.push(`${method} ${path}`)
    return errorResponse(route)
  })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(180_000)
  page.setDefaultTimeout(120_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  active = { context, errors, page, state, unexpected }
  return active
}
const screenshot = async (page, name) => {
  await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true, animations: 'disabled' })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false,
    'no horizontal page overflow')
}
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  assert.ok((await fetch(ADMIN_URL).then((r) => r.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  const bitmaps = await browser.newPage()
  pictureBytes = []
  for (const { width, height, name } of pictures) {
    await bitmaps.setContent(`<div style="width:${width}px;height:${height}px;background:${name === 'logo' ? '#18385a' : '#285d9a'};
      color:white;font:600 ${name === 'logo' ? 48 : 60}px Arial;display:grid;place-items:center">${name === 'logo' ? 'Acme' : 'Acme newsletter'}</div>`)
    pictureBytes.push(await bitmaps.locator('div').screenshot())
  }
  await bitmaps.close()
  const signed = process.argv.includes('--signed-evidence')
    ? await import('../../../packages/team-admin/dist/email-signature.js') : null
  for (const width of [1280, 390]) {
    const teamAdmin = await open(browser, width, 'team-admin')
    await teamAdmin.page.goto(`${ADMIN_URL}/signature-tab`)
    const library = teamAdmin.page.getByRole('combobox', { name: 'Email signatures' })
    await library.selectOption({ label: 'Acme' })
    assert.equal(await teamAdmin.page.getByRole('button', { name: 'Delete signature' }).count(), 0)
    assert.equal(await teamAdmin.page.getByRole('button', { name: 'Save signature' }).count(), 0)
    await library.selectOption('team')
    await teamAdmin.page.getByRole('textbox', { name: 'Signature name' }).fill('Support')
    await teamAdmin.page.getByRole('button', { name: 'Simple', exact: true }).click()
    await teamAdmin.page.frameLocator('iframe[title="How it will look"]').getByText('Jana Nováková').waitFor()
    await teamAdmin.page.getByRole('button', { name: 'Save signature' }).click()
    await library.locator('option').filter({ hasText: 'Support' }).waitFor({ state: 'attached' })
    assert.equal(teamAdmin.state.writes.at(-1).body.scope, 'team')
    await library.selectOption({ label: 'Support' })
    await teamAdmin.page.getByRole('button', { name: 'Save signature' }).and(teamAdmin.page.locator(':disabled')).waitFor()
    await screenshot(teamAdmin.page, `named-team-template-${width}`)
    await teamAdmin.page.getByRole('button', { name: 'Delete signature' }).click()
    await teamAdmin.page.getByRole('dialog').getByRole('button', { name: 'Delete signature' }).click()
    await library.locator('option').filter({ hasText: 'Support' }).waitFor({ state: 'detached' })
    assert.deepEqual(teamAdmin.errors, [])
    assert.deepEqual(teamAdmin.unexpected, [])
    await teamAdmin.context.close()

    const member = await open(browser, width, 'named-member')
    await member.page.goto(`${ADMIN_URL}/compose`)
    const choice = member.page.getByRole('combobox', { name: 'My signature for this team' })
    const company = member.page.frameLocator('iframe[title="How it will look"]')
    await choice.selectOption({ label: 'Acme' })
    await company.getByText('Acme', { exact: true }).waitFor()
    await company.getByText('Ada Lovelace').waitFor()
    const logo = company.getByRole('img', { name: 'Acme logo' })
    await logo.waitFor()
    assert.ok(await logo.evaluate((image) => image.decode().then(() => image.naturalWidth > 0)))
    await screenshot(member.page, `named-composer-choice-${width}`)
    await member.page.goto(`${ADMIN_URL}/mine`)
    await choice.waitFor()
    assert.equal(await choice.inputValue(), '11111111-1111-4111-8111-111111111111')
    await choice.selectOption('')
    await company.getByText('Acme', { exact: true }).waitFor({ state: 'detached' })
    await company.getByText('Ada Lovelace').waitFor()
    assert.equal(member.state.signatureId, null)
    assert.deepEqual(member.errors, [])
    assert.deepEqual(member.unexpected, [])
    await member.context.close()

    // The company template: editor, raw mode, insert field, fields manager, preview.
    const panel = await open(browser, width)
    const { page, state } = panel
    await page.goto(`${ADMIN_URL}/signature-tab`)
    await page.getByRole('button', { name: 'Save signature' }).waitFor()
    await page.frameLocator('iframe[title="How it will look"]').getByText('Jana Nováková').waitFor()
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
    assert.equal(state.writes.at(-1).path, '/api/v1/comms/email-signature/template')
    const authored = state.template
    await page.getByRole('button', { name: 'Change design' }).click()
    await screenshot(page, `template-change-design-${width}`)
    await page.getByRole('button', { name: 'Compact', exact: true }).click()
    assert.equal(await raw.inputValue(), authored, 'changing the design preserves existing words')
    await page.getByRole('button', { name: 'Discard changes' }).click()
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

    const unavailable = await open(browser, width, 'coverage-unavailable')
    await unavailable.page.goto(`${ADMIN_URL}/signature-tab`)
    await unavailable.page.getByText('Address count unavailable').waitFor()
    await unavailable.page.frameLocator('iframe[title="How it will look"]')
      .getByText('Tel: +420 212 345 678').waitFor()
    await screenshot(unavailable.page, `template-coverage-unavailable-${width}`)
    await unavailable.page.getByRole('switch', { name: 'Use on every email address' }).click()
    await unavailable.page.getByRole('button', { name: 'Save signature' }).click()
    await unavailable.page.getByRole('button', { name: 'Save signature' })
      .and(unavailable.page.locator(':disabled')).waitFor()
    assert.equal(unavailable.state.applyToAll, false)
    assert.deepEqual(unavailable.errors, [])
    assert.deepEqual(unavailable.unexpected, [])
    await unavailable.context.close()

    // The mailbox section: switch, person identity with avatar dropdown, details form.
    const mailbox = await open(browser, width)
    await mailbox.page.goto(`${ADMIN_URL}/mailbox`)
    const use = mailbox.page.getByRole('switch', { name: 'Use the company signature' })
    await use.waitFor()
    assert.equal(await use.isChecked(), true)
    await mailbox.page.getByRole('button', { name: /Ada Lovelace/ }).waitFor()
    await mailbox.page.getByText(/Ada Lovelace's own signature details/).waitFor()
    await mailbox.page.getByText('Follows the company setting').waitFor()
    await mailbox.page.frameLocator('iframe[title="How it will look"]').getByText('Head of Research').waitFor()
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
    await mailbox.page.getByText('Follows the company setting').waitFor()
    assert.equal(mailbox.state.mailbox.source, 'company')
    const agentPreview = mailbox.page.frameLocator('iframe[title="How it will look"]')
      .getByText('Our AI colleague (it never sleeps)')
    await agentPreview.waitFor()
    await screenshot(mailbox.page, `mailbox-agent-${width}`)
    // The switch saves when pressed; everything below folds away with it.
    await use.click()
    await use.and(mailbox.page.locator('[aria-checked="false"]')).waitFor()
    await mailbox.page.getByText('Set for this address').waitFor()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { enabled: false })
    await mailbox.page.getByRole('radio', { name: 'Sign as the agent' }).waitFor({ state: 'detached' })
    await screenshot(mailbox.page, `mailbox-off-${width}`)
    await mailbox.page.getByRole('button', { name: 'Follow company setting' }).click()
    await use.and(mailbox.page.locator('[aria-checked="true"]')).waitFor()
    await mailbox.page.getByText('Follows the company setting').waitFor()
    assert.deepEqual(mailbox.state.writes.at(-1).body, { enabled: null })
    assert.equal(await subtitle.inputValue(), 'Our AI colleague (it never sleeps)')
    await agentPreview.waitFor()
    await screenshot(mailbox.page, `mailbox-company-reset-${width}`)
    assert.deepEqual(mailbox.errors, [])
    assert.deepEqual(mailbox.unexpected, [])
    await mailbox.context.close()

    const blankAddress = await open(browser, width, 'mailbox-empty')
    await blankAddress.page.goto(`${ADMIN_URL}/mailbox`)
    await blankAddress.page.getByText('No company signature has been written yet.', { exact: false }).waitFor()
    assert.equal(await blankAddress.page.getByRole('switch', { name: 'Use the company signature' }).count(), 0)
    await screenshot(blankAddress.page, `mailbox-empty-${width}`)
    assert.deepEqual(blankAddress.errors, [])
    assert.deepEqual(blankAddress.unexpected, [])
    await blankAddress.context.close()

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

    for (const [key, label] of presets) {
      const journey = await open(browser, width, 'empty')
      const form = journey.page
      await form.goto(`${ADMIN_URL}/signature-tab`)
      await form.getByRole('button', { name: label, exact: true }).click()
      await form.getByRole('switch', { name: 'Use on every email address' }).click()
      for (const [index, picture] of pictures.entries()) {
        const field = index === 0 ? 'Logo' : 'Banner'
        const input = form.locator(`input[type=file][aria-label="${field}"]`)
        const file = { name: `${picture.name}.png`, mimeType: 'image/png', buffer: pictureBytes[index] }
        if (key === 'simple' && index === 0) {
          await input.setInputFiles({ ...file, buffer: Buffer.alloc(500_001) })
          await form.getByText('Choose a picture that is 500 KB or smaller.').waitFor()
          assert.equal(journey.state.writes.length, 0)
          journey.state.failUpload = true
          await input.setInputFiles(file)
          await form.getByText('The picture could not be uploaded. Try again.').waitFor()
          await screenshot(form, `template-upload-retry-${width}`)
          await input.setInputFiles({ ...file, buffer: Buffer.concat([file.buffer], 500_000) })
        } else {
          await input.setInputFiles(file)
        }
      }
      await form.getByRole('textbox', { name: 'Banner link (optional)' }).fill('https://acme.example/news')
      await form.getByRole('textbox', { name: 'Banner description' }).fill('Read the Acme newsletter')
      await form.getByRole('textbox', { name: 'Small print' }).fill('Acme correspondence')
      const preview = form.frameLocator('iframe[title="How it will look"]')
      await preview.getByText('Jana Nováková').waitFor()
      await preview.getByRole('img', { name: 'Read the Acme newsletter' }).waitFor()
      await form.getByRole('button', { name: 'Save signature' }).click()
      await form.getByRole('button', { name: 'On for 3 of 5 addresses' }).waitFor()
      await form.getByRole('button', { name: 'Save signature' }).and(form.locator(':disabled')).waitFor()
      await form.getByRole('button', { name: 'Discard changes' }).waitFor({ state: 'detached' })
      assert.equal(journey.state.writes.at(-1).body.applyToAll, false)
      assert.equal(journey.state.design.layout, key === 'logo-left' ? 'sideBySide' : 'stacked')
      await screenshot(form, `${key}-desktop-preview-${width}`)
      await form.getByRole('radio', { name: 'Phone' }).click()
      await screenshot(form, `${key}-phone-preview-${width}`)
      if (key === 'simple') {
        await form.getByRole('button', { name: 'On for 3 of 5 addresses' }).click()
        await form.waitForURL('**/admin/email-addresses')
      }
      assert.deepEqual(journey.errors, [])
      assert.deepEqual(journey.unexpected, [])
      if (signed && width === 1280) {
        const images = new Map(pictures.map((picture, index) => [picture.id, { ...picture, imageId: picture.id,
          mime: 'image/png', sizeBytes: pictureBytes[index].length }]))
        const signature = signed.renderEmailSignature({
          bodyMarkdown: journey.state.template, design: journey.state.design,
          values: { FULL_NAME: 'Ada Lovelace', EMAIL: 'ada@acme.example', POSITION: 'Head of Research' },
          publishedImages: images, publicApiOrigin: 'https://api.acme.example' })
        const html = signed.appendEmailSignature('Thank you for getting in touch.', signature).html
        await writeFile(resolve(output, `${key}-signed.html`), html)
        for (const viewport of [600, 360]) {
          const email = await browser.newPage({ viewport: { width: viewport, height: 500 } })
          const displayed = signature.inlineImages.reduce((message, image) => message.replace(`cid:${image.cid}`,
            `data:image/png;base64,${pictureBytes[pictures.findIndex(({ id }) => id === image.attachmentId)].toString('base64')}`), html)
          await email.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">${displayed}`)
          await email.getByRole('img', { name: 'Read the Acme newsletter' }).waitFor()
          await screenshot(email, `${key}-signed-${viewport}`)
          await email.close()
        }
      }
      await journey.context.close()
    }

    for (const mode of ['compose-admin', 'compose-member', 'compose-manager-off', 'compose-reader-off']) {
      const doorway = await open(browser, width, mode)
      const read = doorway.page.waitForResponse((response) => response.url().endsWith(
        mode === 'compose-reader-off' ? '/signature' : '/api/v1/comms/email-signature'))
      await doorway.page.goto(`${ADMIN_URL}/compose`)
      await read
      if (mode === 'compose-admin') {
        const add = doorway.page.getByRole('button', { name: 'Add a company signature' })
        await add.waitFor()
        await screenshot(doorway.page, `${mode}-${width}`)
        await add.click()
        await doorway.page.waitForURL('**/admin/email-addresses?tab=signature')
      } else if (mode === 'compose-manager-off') {
        const turnOn = doorway.page.getByRole('button', { name: 'Turn on signature' })
        await turnOn.waitFor()
        await screenshot(doorway.page, `${mode}-${width}`)
        await turnOn.click()
        await doorway.page.frameLocator('iframe[title="How it will look"]').getByText('Ada Lovelace').waitFor()
        assert.equal(doorway.state.mailbox.enabled, true)
      } else {
        assert.equal(await doorway.page.getByRole('button', { name: /Add a company signature|Turn on signature/ }).count(), 0)
        await screenshot(doorway.page, `${mode}-${width}`)
      }
      await doorway.context.close()
    }
  }
  console.log(`Email signatures journey passed; screenshots: ${output}`)
} catch (error) {
  console.error(active?.errors, active?.unexpected, active?.state.writes.slice(-6))
  console.error(await active?.page.locator('body').innerText().catch(() => ''))
  throw error
} finally {
  await browser?.close()
  await stopProcess(admin)
}
