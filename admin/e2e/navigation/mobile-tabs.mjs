// Production router, phone ledger and menus; HTTP is the only fixture boundary.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage as createBaseCommsPage } from '../comms/browser-context.mjs'

const createCommsPage = async (...args) => {
  const result = await createBaseCommsPage(...args)
  await result.context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
    headers: { 'access-control-allow-origin': '*' } }))
  return result
}
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { waitForStackSettled } from './lib/freeze.mjs'

const output = process.env.MOBILE_TABS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'mobile-web-more')
const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const assertMenuRowHeight = async (menu) => {
  const heights = await menu.getByRole('menuitem').evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().height))
  assert.ok(heights.length > 0 && heights.every((height) => height >= 44), `More row heights: ${heights}`)
}
const navigationFixture = () => {
  const clients = createCommsFixtures()
  return { respond: (route, request) => {
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/workflows/secrets' || path === '/api/v1/knowledge/spaces') {
      return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    if (path === '/api/v1/knowledge/root') return route.fulfill({ json: { data: {
      myDocuments: { spaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'My documents',
        canWrite: true, canManageAccess: true, visibility: 'private', writeRestricted: false,
        ownerAgentId: null, projectId: '33333333-3333-4333-8333-333333333333', projectName: 'Launch',
        updatedAt: '2026-09-30T10:00:00.000Z' },
      projects: [], agentHomes: [], agentHomesTruncated: false,
      shared: [], sharedTruncated: false, sharedWithMeCount: 0,
    } } })
    return clients.respond(route, request)
  } }
}
await mkdir(output, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms')
  for (const locale of locales) {
    const { navigation: copy } = JSON.parse(await readFile(new URL(`../../src/i18n/locales/${locale}/shell.json`, import.meta.url)))
    const sections = [
      copy.channels, copy.comms, copy.finance, copy.projects, copy.dev, copy.knowledgeRail, copy.admin, copy.search,
    ]
    const { context, page } = await createCommsPage(browser, navigationFixture(), 320, 844)
    await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      await page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
      const bar = page.locator('.mobile-tabbar')
      const more = bar.getByRole('button', { name: copy.more, exact: true })
      const menu = page.getByRole('menu', { name: copy.more, exact: true })
      const selected = async (label) => {
        if (await page.locator('[data-phone-navigation-viewport]').count()) await waitForStackSettled(page)
        await page.waitForFunction((text) =>
          document.querySelector('.mobile-tabbar > button[aria-current="page"]')?.textContent.trim() === text, label)
        assert.equal(await bar.locator(':scope > button.active').count(), 1)
      }
      const screenshot = async (name) => {
        await page.waitForTimeout(220) // Capture settled menu and selection paint, beyond their reveal/fade.
        await page.screenshot({ path: join(output, name) })
      }
      await more.waitFor()
      assert.deepEqual(await bar.locator(':scope > button').allTextContents(),
        [...sections.slice(0, 4), copy.more])
      assert.equal(await bar.getByRole('button', { name: copy.comms, exact: true }).getAttribute('aria-current'), 'page')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)

      await more.click()
      await menu.waitFor()
      await assertMenuRowHeight(menu)
      assert.equal(await more.getAttribute('aria-expanded'), 'true')
      assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), sections.slice(4))
      const menuBox = await menu.boundingBox()
      const barBox = await bar.boundingBox()
      assert.ok(menuBox && barBox && menuBox.y + menuBox.height <= barBox.y + 1, 'More opens above the bottom bar')
      await screenshot(`${locale}-320-more.png`)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      assert.equal(await more.getAttribute('aria-expanded'), 'false')
      assert.equal(await more.evaluate((node) => node === document.activeElement), true)

      await more.click()
      await more.click()
      await menu.waitFor({ state: 'hidden' })
      await more.click()
      await menu.getByRole('menuitem', { name: copy.admin, exact: true }).click()
      await page.waitForURL((url) => url.pathname === '/admin')
      await menu.waitFor({ state: 'hidden' })
      await selected(copy.more)
      assert.equal(await more.getAttribute('aria-current'), 'page')
      await more.click()
      await menu.getByRole('menuitem', { name: copy.search, exact: true }).click()
      await page.waitForURL((url) => url.pathname === '/search')
      await menu.waitFor({ state: 'hidden' })
      await selected(copy.more)
      assert.equal(await more.getAttribute('aria-current'), 'page')

      await more.click()
      const clients = bar.getByRole('button', { name: copy.comms, exact: true })
      await clients.click()
      await menu.waitFor({ state: 'hidden' })
      assert.equal(new URL(page.url()).pathname, '/search', 'The first outside tap only dismisses More')
      await clients.click()
      await page.waitForURL((url) => url.pathname === '/comms')
      await selected(copy.comms)
      assert.equal(await more.getAttribute('aria-current'), null)

      // Probe stays intrinsic across both shapes. Check the exact fit boundary
      // in each language, including repeated crossings that could oscillate.
      const fit = await bar.locator('.mobile-tabbar-measure > div').evaluateAll((items) =>
        Math.ceil(Math.max(...items.map((item) => item.getBoundingClientRect().width)) * items.length))
      for (const width of [fit + 2, fit - 2, fit + 2, 740]) {
        await page.setViewportSize({ height: 844, width })
        const expected = width >= fit ? sections.length : 5
        await page.waitForFunction((count) => document.querySelectorAll('.mobile-tabbar > button').length === count, expected)
        await page.waitForTimeout(150)
        assert.equal(await bar.locator(':scope > button').count(), expected, `${locale}/${width}: stable fit`)
      }
      assert.deepEqual(await bar.locator(':scope > button').allTextContents(), sections)
      await bar.getByRole('button', { name: copy.admin, exact: true }).click()
      await page.waitForURL((url) => url.pathname === '/admin')
      await selected(copy.admin)
      assert.equal(await bar.getByRole('button', { name: copy.admin, exact: true }).getAttribute('aria-current'), 'page')
      await screenshot(`${locale}-740-tabs.png`)
      await page.setViewportSize({ height: 844, width: 320 })
      await more.waitFor()
      await selected(copy.more)
      assert.equal(await more.getAttribute('aria-current'), 'page', 'Active Admin survives a collapse')
      await more.click()
      await menu.waitFor()
      await page.setViewportSize({ height: 844, width: 390 })
      await menu.waitFor({ state: 'hidden' })
      await screenshot(`${locale}-390-tabs.png`)

      if (locale === 'en-GB') {
        for (const [label, path] of [[copy.channels, '/channels'], [copy.projects, '/projects'],
          [copy.knowledgeRail, '/knowledge-base']]) {
          const tab = bar.getByRole('button', { name: label, exact: true })
          const direct = await tab.isVisible()
          if (direct) await tab.click()
          else {
            await more.click()
            await menu.getByRole('menuitem', { name: label, exact: true }).click()
          }
          await page.waitForURL((url) => url.pathname === path)
          await selected(direct ? label : copy.more)
        }
        await page.setViewportSize({ height: 844, width: 320 })
        await more.click()
        await menu.getByRole('menuitem', { name: copy.admin, exact: true }).click()
        await page.waitForURL((url) => url.pathname === '/admin')
        await selected(copy.more)
        const security = page.getByRole('link', { name: 'Security', exact: true })
        const securityPath = new URL(await security.getAttribute('href'), page.url()).pathname
        await security.click()
        await page.waitForURL((url) => url.pathname === securityPath)
        await selected(copy.more)
        await more.click()
        await menu.getByRole('menuitem', { name: copy.admin, exact: true }).click()
        await page.waitForURL((url) => url.pathname === '/admin')
        await selected(copy.more)
        await menu.waitFor({ state: 'hidden' })
        await more.click()
        await menu.waitFor()
        await page.mouse.click(2, 2)
        await menu.waitFor({ state: 'hidden' })
        assert.equal(new URL(page.url()).pathname, '/admin', 'Outside dismissal does not navigate')
      }
      assert.deepEqual(errors, [], `${locale}: no application errors`)
      console.log(`mobile tabs ${locale}: all sections reachable, More dismissal/reselect and measured fit ${fit}px passed`)
    } catch (error) {
      await page.screenshot({ path: join(output, `${locale}-failure.png`) })
      if (errors.length) console.error(errors.join('\n'))
      throw error
    } finally { await context.close() }
  }

  for (const platform of ['ios', 'android']) {
    const { context, page } = await createCommsPage(browser, navigationFixture(), 390, 844, false, true)
    await context.addInitScript((platform) => {
      window.__nessieNativeShell = { platform, formFactor: 'phone',
        screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] }
      window.creationSuspensions = []
      window.ReactNativeWebView = { postMessage: (raw) => {
        const message = JSON.parse(raw)
        if (message.type === 'nessie:creation-options') window.creationSuspensions.push(message.suspended)
      } }
      localStorage.setItem('nessie.language', 'en-GB')
    }, platform)
    try {
      await page.goto(`${adminUrl}/channels`, { waitUntil: 'domcontentloaded' })
      await page.locator('[data-sidebar-menu="channels"]').waitFor()
      await page.waitForFunction(() => typeof window.__nessieToggleTabMenu === 'function'
        && window.creationSuspensions.at(-1) === false)
      assert.equal(await page.locator('.mobile-tabbar').count(), 0)
      await page.evaluate(() => window.__nessieToggleTabMenu())
      const menu = page.getByRole('menu', { name: 'More', exact: true })
      await menu.waitFor()
      await page.waitForFunction(() => window.creationSuspensions.at(-1) === true)
      assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Dev', 'Admin', 'Search'])
      await assertMenuRowHeight(menu)
      await page.waitForTimeout(220)
      await page.screenshot({ path: join(output, `native-${platform}-more.png`) })
      await page.mouse.click(2, 2)
      await menu.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.creationSuspensions.at(-1) === false)
      await page.evaluate(() => window.__nessieToggleTabMenu())
      await menu.getByRole('menuitem', { name: 'Search', exact: true }).click()
      await page.waitForURL((url) => url.pathname === '/search')
      await menu.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.creationSuspensions.at(-1) === false)
    } finally { await context.close() }
  }
  console.log(`Mobile web tabs and iOS/Android hosted More regression passed. Screenshots: ${output}`)
} finally {
  await browser.close()
  await admin.stop()
}
