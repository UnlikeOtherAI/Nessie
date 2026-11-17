import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { withShellBoot } from './lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createProjectShortcutFixtures, ids, otherTeam } from './project-shortcut-fixtures.mjs'

const output = process.env.PROJECT_SHORTCUT_EVIDENCE
if (!output) throw Error('Set PROJECT_SHORTCUT_EVIDENCE outside the checkout')
await mkdir(output, { recursive: true })
const before = process.env.PROJECT_SHORTCUT_BASELINE === '1'
const server = await startAdmin({ workspaceSources: process.env.PROJECT_SHORTCUT_REUSE_SERVER !== '1' })
const browser = withShellBoot(await chromium.launch({ headless: true }))
try {
  await warmAdmin(browser, `/projects/${ids.project}/settings`)
  for (const device of ['desktop', 'tablet', 'phone', 'native-phone', 'native-android']
    .filter(device => !process.env.PROJECT_SHORTCUT_DEVICE || device === process.env.PROJECT_SHORTCUT_DEVICE)) {
    const width = device === 'desktop' ? 1280 : device === 'tablet' ? 820 : 390
    const fixture = createProjectShortcutFixtures(before ? { pinned: [ids.project] } : {})
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    if (device === 'tablet' || device.startsWith('native-')) await context.addInitScript(({ phone, platform }) => {
      window.__messages = []
      window.__nessieNativeShell = { platform, formFactor: phone ? 'phone' : 'ipad',
        navigation: phone ? 'tabs' : 'sidebar', tabletToolbar: !phone, projectShortcuts: true, navigationTabs: true }
      window.ReactNativeWebView = { postMessage: message => window.__messages.push(JSON.parse(message)) }
    }, { phone: device.startsWith('native-'), platform: device === 'native-android' ? 'android' : 'ios' })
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
      if (!device.startsWith('native-')) {
        fixture.state.identity = 'image'
        await page.reload()
        await page.getByText('Name and description', { exact: true }).waitFor()
        await page.waitForFunction(() => [...document.images].some(image => image.complete && image.naturalWidth > 0))
        await page.screenshot({ path: `${output}/${device}-image-before.png`, animations: 'disabled' })
      }
      if (device.startsWith('native-')) {
        fixture.state.superAdmin = true
        await page.reload()
        await page.getByText('Name and description', { exact: true }).waitFor()
        await page.evaluate(() => window.__nessieToggleTabMenu())
        await page.getByRole('menuitem', { name: /^(Computers|Dev)$/ }).waitFor()
        await page.screenshot({ path: `${output}/${device}-superuser-more-before.png`, animations: 'disabled' })
      }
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
    if (device.startsWith('native-')) {
      await page.waitForFunction(() => window.__messages.some(message => message.type === 'nessie:project-shortcuts'
        && message.shortcuts.some(project => project.image?.startsWith('data:image/png;base64,'))))
      await page.evaluate(() => window.__nessieToggleTabMenu())
      await page.getByRole('menu').getByRole('menuitem', { name: /^(Docs|Knowledge)$/ }).waitFor()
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
    assert.equal(fixture.state.writes[0]?.teamId, ids.team)
    assert.notEqual(fixture.state.writes[0]?.teamId, otherTeam)
    if (!device.startsWith('native-')) {
      await shortcut.click()
      await page.waitForURL(url => url.pathname === `/projects/${ids.project}`)
      await page.goto(settings)
      await toggle.waitFor().catch(async error => {
      console.log('PAGE', await page.locator('body').innerText(), errors)
      await page.screenshot({ path: output + '/failure.png' }); throw error
    })
      fixture.state.identity = 'image'
      await page.reload()
      await shortcut.locator('img').waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('.admin-sidebar-rail img, .mobile-tabbar img')]
        .some(image => image.complete && image.naturalWidth > 0))
      await page.screenshot({ path: `${output}/${device}-image-after.png`, animations: 'disabled' })
      fixture.state.identity = 'folder'
      await page.reload()
      await shortcut.locator('svg').first().waitFor()
    }
    fixture.state.fail = true
    await toggle.click()
    await page.getByRole('tabpanel', { name: 'General', exact: true }).getByRole('alert').waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    if (device === 'desktop' || device === 'phone') {
      await page.screenshot({ path: `${output}/${device}-save-error-after.png`, animations: 'disabled' })
    }
    fixture.state.fail = false
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Add to sidebar/tab bar"]')
      ?.getAttribute('aria-checked') === 'false')
    fixture.state.pinned = [ids.project]
    fixture.state.accessible = false
    await page.reload()
    await page.locator('.admin-frame').waitFor()
    await page.waitForFunction(() => ![...document.querySelectorAll('.admin-sidebar-rail a, .mobile-tabbar button')]
      .some(element => element.getAttribute('aria-label') === 'Delivery'))
    assert.equal(await page.locator('.admin-sidebar-rail, .mobile-tabbar').getByRole('link', { name: 'Delivery', exact: true }).count(), 0)
    if (device.startsWith('native-')) {
      fixture.state.superAdmin = true
      fixture.state.accessible = true
      for (const pinned of [[], [ids.project]]) {
        fixture.state.pinned = pinned
        await page.goto(settings)
        await toggle.waitFor()
        await page.evaluate(() => window.__nessieToggleTabMenu())
        const menu = page.getByRole('menu')
        await menu.getByRole('menuitem', { name: /^(Computers|Dev)$/ }).waitFor()
        assert.equal(await menu.getByRole('menuitem', { name: /^(Docs|Knowledge)$/ }).count(), 1)
        await page.screenshot({ path: `${output}/${device}-superuser-more-${pinned.length}-after.png`, animations: 'disabled' })
        await menu.getByRole('menuitem', { name: /^(Computers|Dev)$/ }).click()
        await page.waitForURL(url => url.pathname === '/dev')
      }
    }
    if (device === 'phone') {
      fixture.state.accessible = true
      fixture.state.extraProjects = 19
      fixture.state.pinned = [ids.project, ...Array.from({ length: 19 }, (_, index) =>
        `11111111-1111-4111-8111-${String(index + 200).padStart(12, '0')}`)]
      await page.goto(settings)
      await toggle.waitFor()
      await page.locator('.mobile-tabbar').getByRole('button', { name: 'More', exact: true }).click()
      const last = page.getByRole('menuitem', { name: 'Delivery 20', exact: true })
      await last.scrollIntoViewIfNeeded()
      assert.ok(await last.isVisible())
      const menu = page.getByRole('menu')
      const box = await menu.boundingBox()
      assert.ok(box.y >= 0 && box.y + box.height <= 900)
      await page.screenshot({ path: `${output}/phone-overflow-after.png`, animations: 'disabled' })
      await last.click()
      await page.waitForURL(url => url.pathname.endsWith('/11111111-1111-4111-8111-000000000218'))
    }
    fixture.state.accessible = true
    fixture.state.superAdmin = false
    fixture.state.extraProjects = 0
    fixture.state.pinned = []
    const customOrder = ['admin', 'channels', 'comms', 'projects', 'knowledge', 'search']
    fixture.state.order = customOrder
    await page.goto(settings)
    await toggle.waitFor()
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Add to sidebar/tab bar"]')
      ?.getAttribute('aria-checked') === 'true')
    await page.waitForFunction(() => !document.querySelector('[aria-label="Add to sidebar/tab bar"]')?.disabled)
    assert.deepEqual(fixture.state.writes.at(-1).order.slice(0, 3), ['admin', 'channels', `project:${ids.project}`])
    await toggle.click()
    await page.waitForFunction(() => document.querySelector('[aria-label="Add to sidebar/tab bar"]')
      ?.getAttribute('aria-checked') === 'false')
    await page.waitForFunction(() => !document.querySelector('[aria-label="Add to sidebar/tab bar"]')?.disabled)
    assert.deepEqual(fixture.state.writes.at(-1).order, customOrder)
    assert.deepEqual(errors, [])
    console.log(`PASS ${device}: switch, persistence, picture, emoji, default, retry and access filtering`)
    await context.close()
  }
} finally { await browser.close(); await server.stop() }
