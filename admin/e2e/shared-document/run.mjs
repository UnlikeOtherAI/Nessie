import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS as managementPaths, DOCUMENT_PUBLIC_LINK_PATHS,
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
} from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { API_ORIGIN, GRANTEE, ORGANIZATION, PAGE, TEAM, TEAM_NAME, TITLE } from './fixtures.ts'
import { video } from './media.mjs'
import { fixtureFiles, mockSharedDocuments, originalDownloadName } from './mock-api.mjs'
import { checkPagedRoster } from './team-roster.mjs'

const adminOrigin = `http://localhost:${ADMIN_PORT}`
const publicOrigin = `http://harbour.localhost:${ADMIN_PORT}`
const wrongOrigin = `http://victim.localhost:${ADMIN_PORT}`
const fixture = `${adminOrigin}/e2e/shared-document/index.html`
const evidence = resolve(process.env.SHARED_DOCUMENT_EVIDENCE_DIR ?? resolve(REPO_ROOT, '.artifacts/shared-document'))
const adminFixture = path => `${fixture}?path=${encodeURIComponent(path)}`
const unavailable = 'This link isn’t available.'
const temporaryFailure = 'We couldn’t load this right now.'
const switchName = 'Anyone with the link can view'
const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const see = (page, label) => page.getByText(label, { exact: true }).filter({ visible: true }).first().waitFor()
const visit = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180_000 })
const checked = (control, value) => control.locator(`xpath=self::*[@aria-checked="${value}"]`).waitFor()
const dialog = page => page.getByRole('dialog', { name: `Share “${TITLE}”` })
const shareAction = page => page.getByRole('button', { name: 'Sharing…', exact: true })
const requestStatus = (page, path, options) => page.evaluate(async ({ path, options }) => {
  const response = await fetch(path, options)
  return response.status
}, { path, options })
const authorization = { authorization: 'Bearer shared-document-fixture' }
const openShare = async page => {
  const more = page.getByRole('button', { name: 'More page actions', exact: true })
  await shareAction(page).or(more).first().waitFor()
  if (await shareAction(page).isVisible()) await shareAction(page).click()
  else {
    await more.click()
    await page.getByRole('menuitem', { name: 'Sharing…', exact: true }).click()
  }
  await dialog(page).waitFor()
}

const nginx = await readFile(resolve(REPO_ROOT, 'infrastructure/docker/admin-nginx.conf'), 'utf8')
const routePattern = '\\^/shared/\\(\\?:d_\\)\\?\\[A-Za-z0-9_-\\]\\{43\\}/\\?\\$'
const pageLocation = nginx.match(new RegExp(`location ~ "${routePattern}" \\{([^}]+)\\}`))?.[1]
const mediaSources = pageLocation?.match(/media-src ([^;]+);/)?.[1]
assert.ok(mediaSources?.split(' ').includes(API_ORIGIN))
assert.match(pageLocation ?? '', /access_log off;/)
assert.match(pageLocation ?? '', /X-Robots-Tag "noindex" always;/)

await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const server = await startAdmin({ reuseExisting: false,
  env: { NESSIE_SHARED_DOCUMENT_E2E_FIXTURE: '1', VITE_API_BASE_URL: API_ORIGIN } })
let browser
let currentPage
let diagnostics
try {
  browser = await launchBrowser()
  const files = fixtureFiles(await video(browser))
  const captures = []
  for (const width of [1280, 390]) {
    const api = mockSharedDocuments({ files, adminOrigin, publicOrigin })
    diagnostics = { api, browserErrors: [] }
    const viewport = { width, height: 870 }
    const errors = []
    const options = { viewport, hasTouch: width === 390, acceptDownloads: true, locale: 'en-GB', serviceWorkers: 'block' }
    const signedIn = await browser.newContext(options)
    const recipient = await browser.newContext(options)
    await signedIn.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: adminOrigin })
    await signedIn.route('**/api/**', api.handle(true))
    await recipient.route('**/api/**', api.handle(false))
    await recipient.route(/\/shared\/(?:d_)?[A-Za-z0-9_-]{43}\/?$/, async route => {
      try {
        const requestUrl = new URL(route.request().url())
        const response = await route.fetch({ url: `${adminOrigin}${requestUrl.pathname}${requestUrl.search}` })
        // Vite owns script loading here. Enforce the exact media sources from
        // the hosted page while the transport mock uses the real separate origin.
        await route.fulfill({ response, headers: { ...response.headers(),
          'content-security-policy': `media-src ${mediaSources}`, 'x-robots-tag': 'noindex' } })
      } catch (error) {
        await route.abort()
        api.failures.push(String(error))
      }
    })
    await recipient.addInitScript(failingPath => {
      if (location.pathname !== failingPath) return
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (...args) {
        return this.closest('[data-pdf-page="2"]') ? null : getContext.apply(this, args)
      }
    }, DOCUMENT_PUBLIC_LINK_PATHS.page(api.tokens['pdf-page-error']))
    const pageIn = async context => {
      const page = await context.newPage()
      page.setDefaultTimeout(90_000)
      page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
      page.on('console', message => {
        if (message.type() === 'error') diagnostics.browserErrors.push(message.text())
      })
      return page
    }
    const admin = await pageIn(signedIn)
    const out = await pageIn(recipient)
    const publicUrl = (name, origin = publicOrigin) => `${origin}${DOCUMENT_PUBLIC_LINK_PATHS.page(api.tokens[name])}`
    const shot = async (page, name) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${name} overflows the ${width}px viewport`)
      const path = resolve(evidence, `${width}-${name}.png`)
      await page.screenshot({ path, animations: 'disabled' })
      captures.push(path)
    }

    const loading = await pageIn(recipient)
    currentPage = loading
    await visit(loading, publicUrl('loading'))
    await loading.getByRole('status', { name: 'Loading document…' }).waitFor()
    await shot(loading, 'public-loading')
    await loading.close()
    currentPage = out
    for (const [viewer, file] of Object.entries(files)) {
      await visit(out, publicUrl(viewer))
      await heading(out, file.title).waitFor()
      await see(out, ORGANIZATION)
      await out.locator('header img').evaluate(img => img.decode())
      assert.equal(await out.locator('html').getAttribute('data-theme'), 'organization')
      assert.equal(await out.locator('head meta[name="robots"]').getAttribute('content'), 'noindex')
      assert.equal(await out.getByRole('navigation').count(), 0)
      if (viewer === 'markdown') {
        await see(out, 'Internal workshop notes')
        assert.equal(await out.getByRole('link', { name: 'Internal workshop notes' }).count(), 0)
        assert.equal(await out.locator('#raw-source').count(), 0)
        assert.equal(await out.locator('article .admin-message-markdown').evaluate(node => getComputedStyle(node).fontSize),
          '16px')
        await out.getByAltText('Printmaking studio').evaluate(img => img.decode())
      }
      if (viewer === 'pdf') {
        await out.waitForFunction(() => {
          const canvas = document.querySelector('canvas')
          return canvas?.width > 300 && canvas.getContext('2d').getImageData(5, 5, 1, 1).data[3] > 0
        })
        await out.getByRole('button', { name: 'Zoom in' }).click()
        const fit = out.getByRole('button', { name: 'Fit to width' })
        const scale = await out.locator('canvas').first().evaluate(canvas => Math.round(parseFloat(canvas.style.width) / 4))
        assert.equal((await fit.textContent()).trim(), `${scale}%`)
        await fit.click()
        assert.equal((await fit.textContent()).trim(), 'Fit')
      }
      if (viewer === 'image') await out.getByAltText(file.title).evaluate(img => img.decode())
      if (viewer === 'audio' || viewer === 'video') {
        await out.waitForFunction(tag => document.querySelector(tag)?.readyState >= 2, viewer)
        assert.equal(new URL(await out.locator(viewer).getAttribute('src')).origin, API_ORIGIN)
        await out.locator(viewer).evaluate(async player => { await player.play(); player.pause() })
      }
      await shot(out, `public-${viewer}`)
      if (viewer === 'download') {
        const received = out.waitForEvent('download')
        await out.getByRole('link', { name: 'Download', exact: true }).click()
        const download = await received
        assert.equal(download.suggestedFilename(), originalDownloadName)
        assert.deepEqual(await readFile(await download.path()), file.body())
        await see(out, 'ZIP file · 20 KB')
      }
    }
    assert.equal(await requestStatus(out, `${API_ORIGIN}${DOCUMENT_PUBLIC_LINK_PATHS.content(api.tokens.video)}`, {
      headers: { range: 'bytes=999999999-' },
    }), 416)
    await visit(out, `${publicOrigin}${DOCUMENT_PUBLIC_LINK_PATHS.page('0'.repeat(43))}`)
    await heading(out, unavailable).waitFor()
    await visit(out, publicUrl('unavailable'))
    await heading(out, unavailable).waitFor()
    await see(out, 'Ask the person who sent it to you for a new link.')
    await shot(out, 'public-unavailable')
    await visit(out, publicUrl('content-gone'))
    await heading(out, unavailable).waitFor()
    await visit(out, publicUrl('markdown', wrongOrigin))
    await heading(out, unavailable).waitFor()
    assert.ok(api.viewHosts.includes(new URL(wrongOrigin).host))
    assert.equal(await out.getByText('Victim Studio', { exact: true }).count(), 0)
    assert.equal(await heading(out, TITLE).count(), 0)
    await shot(out, 'public-wrong-host')
    await visit(out, publicUrl('shared-address-logo', adminOrigin))
    await heading(out, TITLE).waitFor()
    await see(out, 'Local organisation')
    await out.locator('header img').evaluate(img => img.decode())
    await shot(out, 'public-shared-address-logo')
    await visit(out, publicUrl('shared-address-text', adminOrigin))
    await heading(out, TITLE).waitFor()
    await see(out, 'Local organisation')
    assert.equal(await out.locator('header img').count(), 0)
    await shot(out, 'public-shared-address-text')
    for (const failure of ['view-drop', 'view-429', 'view-503', 'content-503']) {
      await visit(out, publicUrl(failure))
      await heading(out, temporaryFailure).waitFor()
      await shot(out, `public-${failure}`)
      api.restore(failure)
      await out.getByRole('button', { name: 'Try again' }).click()
      await heading(out, TITLE).waitFor()
      await see(out, 'Morning programme')
    }
    await visit(out, publicUrl('broken-picture'))
    await heading(out, TITLE).waitFor()
    await see(out, 'Picture not shown')
    await see(out, 'Entrance plan')
    await see(out, 'Morning programme')
    await shot(out, 'public-broken-picture')
    await visit(out, publicUrl('pdf-page-error'))
    await out.locator('[data-pdf-page="1"] canvas').waitFor()
    await see(out, 'Page 2 couldn’t be shown.')
    await shot(out, 'public-pdf-page-error')
    await visit(out, publicUrl('long-markdown'))
    const end = heading(out, 'End of the schedule')
    await end.scrollIntoViewIfNeeded()
    const reader = out.getByRole('main')
    assert.equal(await reader.evaluate(main => getComputedStyle(main).overflowY), 'auto')
    assert.ok(await reader.evaluate(main => main.scrollTop > 0))

    const openDocument = async () => {
      currentPage = admin
      const reads = api.managementReads()
      await visit(admin, fixture)
      await heading(admin, TITLE).waitFor()
      await shareAction(admin).or(admin.getByRole('button', { name: 'More page actions' })).first().waitFor()
      assert.equal(api.managementReads(), reads, 'the open document should read link controls only in its dialog')
      await openShare(admin)
    }
    for (const [state, label, createStatus] of [
      ['policy', `${ORGANIZATION} has turned off sharing by link.`, 403],
      ['kind', 'Spreadsheets can’t be shared by link yet.', 409],
      ['sensitivity', 'This document is marked sensitive, so it can’t be shared by link.', 409],
      ['read-only', 'Sharing by link is off', 403],
    ]) {
      api.setAudience(state)
      await openDocument()
      await dialog(admin).getByText(label, { exact: state !== 'policy' }).waitFor()
      if (state === 'read-only') await see(admin, 'Ask someone who can edit this document to change this.')
      else await see(admin, 'You can’t share this document by link')
      assert.equal(await dialog(admin).getByRole('switch').count(), 0)
      assert.equal(await requestStatus(admin, managementPaths.page(PAGE), {
        method: 'POST', headers: authorization,
      }), createStatus)
      await shot(admin, `share-${state}`)
    }

    api.setAudience('member')
    await openDocument()
    assert.equal(await requestStatus(admin, managementPaths.page('invalid-id'), { headers: authorization }), 404)
    assert.equal(await requestStatus(admin, managementPaths.list, { headers: authorization }), 403)
    assert.equal(await requestStatus(admin, `/api/v1/workflows/settings/scoped?scope=team&teamId=${TEAM}`
      + `&keys=${DOCUMENT_PUBLIC_LINKS_SETTING_KEY}`, { headers: authorization }), 403)
    const downloadDialog = dialog(admin)
    assert.equal(await downloadDialog.getByLabel('Maximum downloads').inputValue(), '3')
    await downloadDialog.getByLabel('Download access').selectOption('email')
    await downloadDialog.getByLabel('Recipient email').fill('visitor@example.test')
    await downloadDialog.getByRole('button', { name: 'Create download link' }).click()
    await downloadDialog.getByRole('button', { name: 'Email link', exact: true }).click()
    await see(admin, 'Link sent.')
    await visit(out, await downloadDialog.getByLabel('Public link').inputValue())
    await heading(out, 'Private download').waitFor()
    await out.getByRole('button', { name: 'Email me a code' }).click()
    await see(out, 'Check your inbox for a code. It’s valid for ten minutes.')
    await out.getByLabel('Download code').fill('fixture-code')
    const saved = out.waitForEvent('download')
    await out.getByRole('button', { name: 'Download', exact: true }).click()
    assert.equal(await readFile(await (await saved).path(), 'utf8'), 'Workshop notes')
    await downloadDialog.getByRole('button', { name: 'Stop sharing', exact: true }).click()
    const allow = dialog(admin).getByRole('switch', { name: switchName })
    await checked(allow, false)
    assert.ok((await allow.boundingBox()).width > 200)
    assert.ok((await dialog(admin).getByRole('button', { name: 'Close', exact: true }).boundingBox()).height >= 44)
    await shot(admin, 'share-off')
    await allow.getByText(switchName, { exact: true }).click()
    await checked(allow, true)
    await see(admin, 'Shared by link')
    await shot(admin, 'share-on')
    const linkField = dialog(admin).getByRole('textbox', { name: 'Public link' })
    await linkField.click()
    const selection = await linkField.evaluate(input => input.selectionEnd - input.selectionStart)
    assert.equal(selection, (await linkField.inputValue()).length)
    await dialog(admin).getByRole('button', { name: 'Copy', exact: true }).click()
    await see(admin, 'Link copied.')
    const copied = await admin.evaluate(() => navigator.clipboard.readText())
    assert.equal(copied, await dialog(admin).getByRole('textbox', { name: 'Public link' }).inputValue())
    await visit(out, copied)
    await heading(out, TITLE).waitFor()
    await see(out, 'Morning programme')
    assert.equal(await dialog(admin).getByRole('button', { name: 'Stop sharing', exact: true }).count(), 0)
    await allow.click()
    await checked(allow, false)
    await out.reload({ waitUntil: 'domcontentloaded' })
    await heading(out, unavailable).waitFor()
    await shot(out, 'public-revoked')

    await allow.click()
    await checked(allow, true)
    const newer = await dialog(admin).getByRole('textbox', { name: 'Public link' }).inputValue()
    assert.notEqual(newer, copied)
    for (const audience of ['personal', 'team']) {
      await visit(admin, adminFixture(`/fixture/${audience}`))
      await see(admin, 'Shared by link')
      if (audience === 'personal') {
        for (const read of ['shares', 'public-link']) {
          await admin.route(`**/api/v1/knowledge/pages/${PAGE}/${read}`, route =>
            route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } }),
          { times: 1 })
        }
      }
      if (audience === 'team') {
        await admin.getByRole('button', { name: 'Get Info', exact: true }).click()
        await see(admin, 'Everyone on the team can see this, and so can anyone with the link.')
        await admin.getByRole('button', { name: 'Done', exact: true }).click()
      }
      await shareAction(admin).click()
      const modal = admin.getByRole('dialog')
      if (audience === 'personal') {
        await modal.getByRole('button', { name: 'Retry access check', exact: true }).waitFor()
        await modal.getByRole('button', { name: 'Retry link check', exact: true }).click()
      }
      await checked(modal.getByRole('switch', { name: switchName }), true)
      if (audience === 'personal') {
        const add = modal.getByRole('button', { name: 'Add a person…', exact: true })
        await modal.getByText('Couldn’t check who has access.').waitFor()
        assert.equal(await add.isDisabled(), true)
        assert.equal(await modal.getByText(/Only you/).count(), 0)
        await modal.getByRole('button', { name: 'Retry access check', exact: true }).click()
        await see(admin, 'Only you, and anyone with the link.')
        assert.equal(await add.isEnabled(), true)
      }
      await see(admin, audience === 'personal' ? 'Only you, and anyone with the link.'
        : 'Everyone on the team can see this, and so can anyone with the link.')
      await shot(admin, `share-finder-${audience}`)
      if (audience === 'personal') {
        await modal.getByRole('radio', { name: 'Can edit', exact: true }).click()
        await modal.getByRole('button', { name: 'Add a person…', exact: true }).click()
        await admin.getByRole('listbox', { name: 'People to share with' })
          .getByRole('button', { name: 'Sam Patel', exact: true }).click()
        const row = modal.getByTestId('share-row').filter({ hasText: 'Sam Patel' })
        await row.getByRole('button', { name: 'Can edit', exact: true }).click()
        await admin.getByRole('menuitemradio', { name: 'Can view', exact: true }).click()
        const access = row.getByRole('button', { name: 'Can view', exact: true })
        await access.click()
        await admin.route(`**/api/v1/knowledge/pages/${PAGE}/shares/${GRANTEE}`, route =>
          route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Conflict' } } }),
        { times: 1 })
        const remove = admin.getByRole('menuitem', { name: 'Remove', exact: true })
        await remove.click()
        await see(admin, 'Couldn’t change access. Try again.')
        await access.click()
        await remove.click()
        await row.waitFor({ state: 'detached' })
        await see(admin, 'Only you, and anyone with the link.')
        assert.equal(await modal.getByText('Couldn’t change access. Try again.').count(), 0)
      }
    }
    await checkPagedRoster(admin, `${adminFixture('/fixture/personal')}&provider=uoa`)
    api.setAudience('read-only')
    await openDocument()
    await dialog(admin).getByText(switchName, { exact: true }).waitFor()
    assert.equal(await dialog(admin).getByRole('switch').count(), 0)
    await dialog(admin).getByRole('button', { name: 'Copy', exact: true }).click()
    await see(admin, 'Link copied.')
    assert.equal(await admin.evaluate(() => navigator.clipboard.readText()), newer)
    await shot(admin, 'share-read-only-on')
    api.setAudience('manage')

    await visit(admin, adminFixture('/admin/security?tab=document-sharing'))
    const org = admin.locator('section').filter({ has: heading(admin, ORGANIZATION) }).last()
    const team = admin.locator('section').filter({ has: heading(admin, TEAM_NAME) }).last()
    const allowName = 'Allow sharing by link'
    const teamAllow = `Allow sharing by link in ${TEAM_NAME}`
    await org.getByRole('switch', { name: allowName }).waitFor()
    await see(admin, 'Not opening: the document is now marked sensitive')
    await see(admin, 'Not opening: its owner no longer has it')
    assert.equal(await team.getByRole('switch').count(), 1)
    if (width === 1280) await see(admin, 'Opens')
    else {
      const row = admin.getByRole('row').filter({ hasText: TITLE })
      assert.equal(await row.locator('td:visible').count(), 2)
      assert.equal(await row.getByRole('link', { name: TITLE }).evaluate(link => getComputedStyle(link).whiteSpace),
        'nowrap')
    }
    await shot(admin, 'settings')
    await admin.getByRole('link', { name: TITLE, exact: true }).click()
    await heading(admin, TITLE).waitFor()
    await visit(admin, adminFixture('/admin/security?tab=document-sharing'))
    await team.getByRole('switch', { name: teamAllow }).click()
    await checked(team.getByRole('switch', { name: teamAllow }), false)
    await see(admin, 'Not opening: sharing by link is off')
    await shot(admin, 'settings-team-off')
    await visit(out, newer)
    await heading(out, unavailable).waitFor()
    await visit(admin, adminFixture('/fixture/team'))
    await see(admin, 'Shared by link')
    const updatedLink = admin.waitForResponse(response =>
      new URL(response.url()).pathname === managementPaths.page(PAGE))
    await admin.getByRole('button', { name: 'Get Info', exact: true }).click()
    assert.equal((await (await updatedLink).json()).data.blockedBy, 'policy')
    const info = admin.getByRole('dialog', { name: TITLE })
    await info.getByText('Shared by link', { exact: true }).waitFor()
    await info.getByText('This link isn’t available.', { exact: true }).waitFor()
    assert.equal(await info.getByText('Everyone on the team can see this, and so can anyone with the link.').count(), 0)
    await visit(admin, adminFixture('/admin/security?tab=document-sharing'))
    await org.getByRole('switch', { name: 'Same for every team' }).click()
    await checked(org.getByRole('switch', { name: 'Same for every team' }), true)
    await team.locator('[inert]').waitFor()
    assert.equal(await requestStatus(admin, `/api/v1/workflows/settings/scoped/${DOCUMENT_PUBLIC_LINKS_SETTING_KEY}`, {
      method: 'PUT', headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'team', teamId: TEAM, value: 'off', locked: true }),
    }), 409)
    await shot(admin, 'settings-locked')
    const askStop = async title => {
      const row = admin.getByRole('row').filter({ hasText: title })
      await row.getByRole('button', { name: 'Stop sharing' }).click()
      return admin.getByRole('dialog', { name: `Stop sharing “${title}”?` })
    }
    const confirm = await askStop(TITLE)
    await see(admin, 'The link stops working for everyone who has it.')
    await shot(admin, 'settings-confirm-stop')
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await visit(out, newer)
    await heading(out, TITLE).waitFor()
    for (const title of [TITLE, 'Workshop budget', 'Studio plans']) {
      const prompt = await askStop(title)
      await prompt.getByRole('button', { name: 'Stop sharing', exact: true }).click()
      await prompt.waitFor({ state: 'hidden' })
    }
    await see(admin, `No documents are shared by link in ${TEAM_NAME}.`)
    assert.equal(await admin.getByRole('columnheader').count(), 0)
    await shot(admin, 'settings-empty')
    await visit(out, newer)
    await heading(out, unavailable).waitFor()
    await signedIn.close()
    await recipient.close()
    assert.deepEqual(api.failures, [])
    assert.deepEqual(errors, [])
    console.log(`${width}px: all public viewers, copy and signed-out read, revocation, policy and lock passed.`)
  }
  await writeFile(resolve(evidence, 'screenshots.txt'), `${captures.sort().join('\n')}\n`)
} catch (error) {
  if (diagnostics) console.error(...diagnostics.api.failures, ...diagnostics.browserErrors.slice(-8))
  if (currentPage && !currentPage.isClosed()) {
    console.error((await currentPage.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 500))
  }
  console.error(server.output().slice(-4000))
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
