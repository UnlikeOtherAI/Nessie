import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

const output = process.env.PROJECT_SHORTCUT_EVIDENCE
if (!output) throw Error('Set PROJECT_SHORTCUT_EVIDENCE outside the checkout')
await mkdir(output, { recursive: true })
const before = process.env.PROJECT_SHORTCUT_BASELINE === '1'
const server = await startAdmin({ workspaceSources: true })
const browser = await chromium.launch({ headless: true })
try {
  await warmAdmin(browser, `/projects/${ids.project}/settings`)
  for (const device of ['desktop', 'tablet', 'phone', 'native-phone']) {
    const width = device === 'desktop' ? 1280 : device === 'tablet' ? 820 : 390
    const base = createReadCacheFixtures()
    let pinned = []
    let fail = false
    let accessible = true
    let identity = 'emoji'
    const attachment = '99999999-9999-4999-8999-999999999999'
    const fixture = { respond: async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/themes') return route.fulfill({ json: { data: { themes: [], effectiveDefault: 'nessie',
        organizationDefault: null, teamDefault: null, canManageOrganization: false, canManageTeam: false } } })
      if (path === `/api/attachments/${attachment}`) return route.fulfill({ contentType: 'image/svg+xml', body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2563eb"/></svg>' })
      if (path === '/api/auth/me/preferences' && request.method() === 'PATCH') {
        if (fail) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        pinned = request.postDataJSON().navigationProjects ?? pinned
      }
      return base.respond({ request: () => request, fulfill: (options) => {
        const body = options.json ?? (options.body ? JSON.parse(options.body) : null)
        if (body && path.startsWith('/api/auth/me')) body.data.user.preferences.navigationProjects = pinned
        if (body && path === '/api/projects') {
          if (!accessible) body.data = []
          else for (const project of body.data) {
            project.avatarEmoji = identity === 'folder' ? null : '🚀'
            project.avatarAttachmentId = identity === 'image' ? attachment : null
          }
        }
        return route.fulfill(body ? { ...options, body: undefined, json: body } : options)
      } })
    } }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    if (device === 'tablet' || device === 'native-phone') await context.addInitScript((phone) => {
      window.__messages = []
      window.__nessieNativeShell = { platform: 'ios', formFactor: phone ? 'phone' : 'ipad',
        navigation: phone ? 'tabs' : 'sidebar', tabletToolbar: !phone, projectShortcuts: true }
      window.ReactNativeWebView = { postMessage: message => window.__messages.push(JSON.parse(message)) }
    }, device === 'native-phone')
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('console', message => { if (message.type() === 'error') console.log('CONSOLE', message.text()) })
    page.on('response', response => { if (response.status() >= 400) console.log('HTTP', response.status(), response.url()) })
    page.on('pageerror', error => errors.push(String(error)))
    const settings = `${adminUrl}/projects/${ids.project}/settings`
    await page.goto(settings)
    const toggle = page.getByRole('switch', { name: 'Add to sidebar/tab bar', exact: true })
    if (before) {
      await page.getByText('Name and description', { exact: true }).waitFor()
      await page.screenshot({ path: `${output}/${device}-general-before.png`, animations: 'disabled' })
      await context.close()
      continue
    }
    await toggle.waitFor().catch(async error => {
      console.log('PAGE', await page.locator('body').innerText(), errors)
      await page.screenshot({ path: output + '/failure.png' }); throw error
    })
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Add to sidebar/tab bar"]')
      ?.getAttribute('aria-checked') === 'true')
    const shortcut = page.locator(device === 'phone' ? '.mobile-tabbar' : '.admin-sidebar-rail')
      .getByRole(device === 'phone' ? 'button' : 'link', { name: 'Delivery', exact: true })
    if (device === 'native-phone') {
      await page.waitForFunction(() => window.__messages.some(message => message.type === 'nessie:project-shortcuts'
        && message.shortcuts.some(project => project.image?.startsWith('data:image/png;base64,'))))
      await page.evaluate(() => window.__nessieToggleTabMenu())
      await page.getByRole('menu').getByRole('menuitem', { name: 'Docs', exact: true }).waitFor()
      await page.keyboard.press('Escape')
    } else {
      await shortcut.waitFor()
      assert.ok((await shortcut.textContent()).includes('🚀'))
    }
    await page.screenshot({ path: `${output}/${device}-general-after.png`, animations: 'disabled' })
    await page.reload()
    await toggle.waitFor().catch(async error => {
      console.log('PAGE', await page.locator('body').innerText(), errors)
      await page.screenshot({ path: output + '/failure.png' }); throw error
    })
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    if (device !== 'native-phone') {
      await shortcut.click()
      await page.waitForURL(url => url.pathname === `/projects/${ids.project}`)
      await page.goto(settings)
      await toggle.waitFor().catch(async error => {
      console.log('PAGE', await page.locator('body').innerText(), errors)
      await page.screenshot({ path: output + '/failure.png' }); throw error
    })
      identity = 'image'
      await page.reload()
      await shortcut.locator('img').waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('.admin-sidebar-rail img, .mobile-tabbar img')]
        .some(image => image.complete && image.naturalWidth > 0))
      await page.screenshot({ path: `${output}/${device}-image-after.png`, animations: 'disabled' })
      identity = 'folder'
      await page.reload()
      await shortcut.locator('svg').waitFor()
    }
    fail = true
    await toggle.click()
    await page.getByText('Could not save the shortcut. Please try again.', { exact: true }).waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    fail = false
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Add to sidebar/tab bar"]')
      ?.getAttribute('aria-checked') === 'false')
    pinned = [ids.project]
    accessible = false
    await page.reload()
    await page.locator('.admin-frame').waitFor()
    await page.waitForFunction(() => ![...document.querySelectorAll('.admin-sidebar-rail a, .mobile-tabbar button')]
      .some(element => element.getAttribute('aria-label') === 'Delivery'))
    assert.equal(await page.locator('.admin-sidebar-rail, .mobile-tabbar').getByRole('link', { name: 'Delivery', exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    console.log(`PASS ${device}: switch, persistence, picture, emoji, default, retry and access filtering`)
    await context.close()
  }
} finally { await browser.close(); await server.stop() }
