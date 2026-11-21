import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DOCUMENT_PUBLIC_LINK_PATHS, DOCUMENT_PUBLIC_LINKS_SETTING_KEY } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { documentPublicLinkManagementPaths as managementPaths } from '../../src/facades/knowledge/public-link-paths.ts'
import { PAGE, TEAM, TITLE } from './fixtures.ts'
import { video } from './media.mjs'
import { fixtureFiles, mockSharedDocuments } from './mock-api.mjs'

const adminOrigin = `http://localhost:${ADMIN_PORT}`
const publicOrigin = `http://harbour.localhost:${ADMIN_PORT}`
const fixture = `${adminOrigin}/e2e/shared-document/index.html`
const evidence = resolve(process.env.SHARED_DOCUMENT_EVIDENCE_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/shared-document'))
const adminFixture = path => `${fixture}?path=${encodeURIComponent(path)}`
const unavailable = 'This link is not available'
const switchName = 'Anyone with the link can view'
const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const see = (page, label) => page.getByText(label, { exact: true }).first().waitFor()
const visit = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180_000 })
const checked = (control, value) => control.locator(`xpath=self::*[@aria-checked="${value}"]`).waitFor()
const dialog = page => page.getByRole('dialog', { name: `Sharing ${TITLE}` })
const shareAction = page => page.getByRole('button', { name: 'Sharing…', exact: true })
const requestStatus = (page, path, options) => page.evaluate(async ({ path, options }) => {
  const response = await fetch(path, options)
  return response.status
}, { path, options })
const authorization = { authorization: 'Bearer shared-document-fixture' }
const openShare = async page => {
  if (await shareAction(page).isVisible()) await shareAction(page).click()
  else {
    await page.getByRole('button', { name: 'More page actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Sharing…', exact: true }).click()
  }
  await dialog(page).waitFor()
}

await mkdir(evidence, { recursive: true })
await assertFreshServersAvailable()
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_SHARED_DOCUMENT_E2E_FIXTURE: '1', VITE_API_BASE_URL: '' } })
let browser
let currentPage
try {
  browser = await launchBrowser()
  const files = fixtureFiles(await video(browser))
  for (const width of [1280, 390]) {
    const api = mockSharedDocuments({ files, adminOrigin, publicOrigin })
    const viewport = { width, height: 870 }
    const errors = []
    const options = { viewport, hasTouch: width === 390, acceptDownloads: true, locale: 'en-GB', serviceWorkers: 'block' }
    const signedIn = await browser.newContext(options)
    const recipient = await browser.newContext(options)
    await signedIn.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: adminOrigin })
    await signedIn.route('**/api/**', api.handle(true))
    await recipient.route('**/api/**', api.handle(false))
    const pageIn = async context => {
      const page = await context.newPage()
      page.setDefaultTimeout(90_000)
      page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
      return page
    }
    const admin = await pageIn(signedIn)
    const out = await pageIn(recipient)
    const publicUrl = (name, origin = publicOrigin) => `${origin}${DOCUMENT_PUBLIC_LINK_PATHS.page(api.tokens[name])}`
    const shot = async (page, name) => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${name} overflows the ${width}px viewport`)
      await page.screenshot({ path: resolve(evidence, `${width}-${name}.png`), animations: 'disabled' })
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
      await see(out, 'Harbour Studio')
      await out.locator('header img').evaluate(img => img.decode())
      assert.equal(await out.locator('head meta[name="robots"]').getAttribute('content'), 'noindex')
      assert.equal(await out.getByRole('navigation').count(), 0)
      if (viewer === 'markdown') {
        await see(out, 'Internal workshop notes')
        assert.equal(await out.getByRole('link', { name: 'Internal workshop notes' }).count(), 0)
        assert.equal(await out.locator('#raw-source').count(), 0)
        await out.getByAltText('Printmaking studio').evaluate(img => img.decode())
      }
      if (viewer === 'pdf') {
        await out.waitForFunction(() => {
          const canvas = document.querySelector('canvas')
          return canvas?.width > 300 && canvas.getContext('2d').getImageData(5, 5, 1, 1).data[3] > 0
        })
        await out.getByRole('button', { name: 'Zoom in' }).click()
        await out.getByRole('button', { name: 'Fit to width' }).click()
      }
      if (viewer === 'image') await out.getByAltText(file.title).evaluate(img => img.decode())
      if (viewer === 'audio' || viewer === 'video') {
        await out.waitForFunction(tag => document.querySelector(tag)?.readyState >= 2, viewer)
        await out.locator(viewer).evaluate(async player => { await player.play(); player.pause() })
      }
      await shot(out, `public-${viewer}`)
      if (viewer === 'download') {
        const received = out.waitForEvent('download')
        await out.getByRole('button', { name: 'Download', exact: true }).click()
        const download = await received
        assert.equal(download.suggestedFilename(), file.title)
        assert.deepEqual(await readFile(await download.path()), file.body())
      }
    }
    assert.equal(await requestStatus(out, DOCUMENT_PUBLIC_LINK_PATHS.content(api.tokens.video), {
      headers: { range: 'bytes=999999999-' },
    }), 416)
    await visit(out, `${publicOrigin}${DOCUMENT_PUBLIC_LINK_PATHS.page('invalid-token')}`)
    await heading(out, unavailable).waitFor()
    await visit(out, publicUrl('unavailable'))
    await heading(out, unavailable).waitFor()
    await see(out, 'Ask the person who sent it for help.')
    await shot(out, 'public-unavailable')
    await visit(out, publicUrl('content-gone'))
    await heading(out, unavailable).waitFor()
    await visit(out, publicUrl('markdown', adminOrigin))
    await heading(out, TITLE).waitFor()
    assert.equal(await out.getByText('Harbour Studio', { exact: true }).count(), 0)
    assert.equal(await out.getByText('Local organisation', { exact: true }).count(), 0)
    await shot(out, 'public-unbranded')
    await visit(out, publicUrl('long-markdown'))
    const end = heading(out, 'End of the schedule')
    await end.scrollIntoViewIfNeeded()
    const reader = out.getByRole('main')
    assert.equal(await reader.evaluate(main => getComputedStyle(main).overflowY), 'auto')
    assert.ok(await reader.evaluate(main => main.scrollTop > 0))

    const openDocument = async () => {
      currentPage = admin
      await visit(admin, fixture)
      await heading(admin, TITLE).waitFor()
      await openShare(admin)
    }
    for (const [state, label, createStatus] of [
      ['policy', 'An organisation administrator has turned off sharing by link.', 403],
      ['kind', 'This kind of document can’t be shared by link yet.', 409],
      ['sensitivity', 'This document is marked sensitive and can’t be shared by link.', 409],
      ['read-only', 'Sharing by link is off', 403],
    ]) {
      api.setAudience(state)
      await openDocument()
      await dialog(admin).getByText(label, { exact: state !== 'policy' }).waitFor()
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
    assert.equal(await requestStatus(admin, `/api/settings/scoped?scope=team&teamId=${TEAM}`
      + `&keys=${DOCUMENT_PUBLIC_LINKS_SETTING_KEY}`, { headers: authorization }), 403)
    const allow = dialog(admin).getByRole('switch', { name: switchName })
    await checked(allow, false)
    await shot(admin, 'share-off')
    await allow.click()
    await checked(allow, true)
    await see(admin, 'Shared by link')
    await shot(admin, 'share-on')
    await dialog(admin).getByRole('button', { name: 'Copy', exact: true }).click()
    await see(admin, 'Link copied.')
    const copied = await admin.evaluate(() => navigator.clipboard.readText())
    assert.equal(copied, await dialog(admin).getByRole('textbox', { name: 'Public link' }).inputValue())
    await visit(out, copied)
    await heading(out, TITLE).waitFor()
    await see(out, 'Morning programme')
    await dialog(admin).getByRole('button', { name: 'Stop sharing', exact: true }).click()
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
      await shareAction(admin).click()
      const modal = admin.getByRole('dialog')
      await checked(modal.getByRole('switch', { name: switchName }), true)
      await shot(admin, `share-finder-${audience}`)
    }
    api.setAudience('read-only')
    await openDocument()
    await dialog(admin).getByText(switchName, { exact: true }).waitFor()
    assert.equal(await dialog(admin).getByRole('switch').count(), 0)
    await shot(admin, 'share-read-only-on')
    api.setAudience('manage')

    await visit(admin, adminFixture('/admin/security?tab=document-sharing'))
    const org = admin.locator('section').filter({ has: heading(admin, 'Organisation') }).last()
    const team = admin.locator('section').filter({ has: heading(admin, 'This team') }).last()
    const allowName = 'Allow sharing documents by link'
    await org.getByRole('switch', { name: allowName }).waitFor()
    await see(admin, 'This link isn’t opening right now.')
    await shot(admin, 'settings')
    await admin.getByRole('button', { name: `Open ${TITLE}`, exact: true }).click()
    await heading(admin, TITLE).waitFor()
    await visit(admin, adminFixture('/admin/security?tab=document-sharing'))
    await team.getByRole('switch', { name: allowName }).click()
    await checked(team.getByRole('switch', { name: allowName }), false)
    await visit(out, newer)
    await heading(out, unavailable).waitFor()
    await org.getByRole('switch', { name: 'Use this choice for all teams' }).click()
    await checked(org.getByRole('switch', { name: 'Use this choice for all teams' }), true)
    await team.locator('[inert]').waitFor()
    assert.equal(await requestStatus(admin, `/api/settings/scoped/${DOCUMENT_PUBLIC_LINKS_SETTING_KEY}`, {
      method: 'PUT', headers: { ...authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'team', teamId: TEAM, value: 'off', locked: true }),
    }), 409)
    await shot(admin, 'settings-locked')
    const row = admin.getByRole('row').filter({ hasText: TITLE })
    await row.getByRole('button', { name: 'Stop sharing' }).click()
    await row.waitFor({ state: 'detached' })
    await admin.getByRole('row').filter({ hasText: 'Workshop budget' }).getByRole('button', { name: 'Stop sharing' }).click()
    await see(admin, 'No documents are shared by link in this team.')
    await shot(admin, 'settings-empty')
    await visit(out, newer)
    await heading(out, unavailable).waitFor()
    await signedIn.close()
    await recipient.close()
    assert.deepEqual(api.failures, [])
    assert.deepEqual(errors, [])
    console.log(`${width}px: all public viewers, copy and signed-out read, revocation, policy and lock passed.`)
  }
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    console.error((await currentPage.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 500))
  }
  console.error(server.output().slice(-4000))
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
