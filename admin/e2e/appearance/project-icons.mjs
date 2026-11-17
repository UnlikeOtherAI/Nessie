import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { exampleCustomTheme, ThemeSettingsSchema } from '@nessie/schemas/custom-theme'
import { createCommsPage } from '../comms/browser-context.mjs'
import { createProjectIconsFixture } from './project-icons-fixture.mjs'

const sourceRoot = resolve(process.env.PROJECT_ICONS_SOURCE_ROOT || '..')
const source = pathToFileURL(resolve(sourceRoot, 'admin/e2e/connected-mail/servers.mjs')).href
const { adminUrl, startAdmin, warmAdmin } = await import(source)
const output = resolve(process.env.PROJECT_ICONS_EVIDENCE_DIR || join(homedir(), '.nessie/testing/project-navigation-icons'))
const baseline = process.env.PROJECT_ICONS_BASELINE === '1'
const phase = baseline ? 'before' : 'after'

const assertNativeBadgePalette = (page, platform) => page.waitForFunction(async platform => {
  const shortcuts = window.__projectIconMessages.filter(message => message.type === 'nessie:project-shortcuts')
    .at(-1)?.shortcuts.slice(0, 3)
  if (shortcuts?.length !== 3 || shortcuts.some(tab => !tab.image)) return false
  const element = document.querySelector(platform === 'android' ? '.admin-frame > .native-chrome-palette' : '.admin-frame')
  const palette = getComputedStyle(element ?? document.documentElement)
  const canvas = document.createElement('canvas'); canvas.width = 72; canvas.height = 72
  const context = canvas.getContext('2d')
  const colour = token => {
    context.clearRect(0, 0, 72, 72)
    context.fillStyle = palette.getPropertyValue(token).trim(); context.fillRect(0, 0, 1, 1)
    return Array.from(context.getImageData(0, 0, 1, 1).data).join(',')
  }
  const background = colour('--panel'), foreground = colour('--tx2')
  for (const shortcut of shortcuts) {
    const image = new Image(); image.src = shortcut.image; await image.decode()
    context.clearRect(0, 0, 72, 72); context.drawImage(image, 0, 0)
    if (Array.from(context.getImageData(52, 60, 1, 1).data).join(',') !== background
      || Array.from(context.getImageData(60, 53, 1, 1).data).join(',') !== foreground) return false
  }
  return true
}, platform)

const changeProjectEmoji = async (page, selectProject, fixture) => {
  await selectProject()
  await page.waitForURL(url => url.pathname === `/projects/${fixture.projectId}`)
  await page.getByRole('navigation', { name: 'Project sections', exact: true })
    .getByRole('link').filter({ hasText: 'Settings' }).click()
  await page.getByRole('button', { name: 'Change emoji', exact: true }).click()
  await page.getByPlaceholder('Search emojis', { exact: true }).fill('glowing star')
  await page.locator('button[data-unified="1f31f"]').click()
  await page.getByText('Saved', { exact: true }).waitFor()
  assert.equal(fixture.state.projects[0].avatarEmoji, '🌟')
}
await mkdir(output, { recursive: true })
const server = await startAdmin({ workspaceSources: true })
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/settings/appearance')
  for (const width of process.env.PROJECT_ICONS_NATIVE_ONLY === '1' ? [] : [1280, 390]) {
    const fixture = await createProjectIconsFixture()
    const { context, page } = await createCommsPage(browser, fixture, width, 900, false, width === 390)
    await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
      headers: { 'access-control-allow-origin': '*' } }))
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('response', async response => {
      if (response.status() >= 500) errors.push(`${response.status()} ${response.url()} ${(await response.text()).slice(0, 1800)}`)
    })
    try {
      await page.goto(`${adminUrl}/settings/appearance?tab=sections`)
      const table = page.getByRole('table', { name: 'Navigation sections' })
      const row = name => table.getByRole('row').filter({ hasText: name })
      const pictureLoaded = locator => locator.evaluate(async image => {
        try { await image.decode(); return image.naturalWidth > 0 } catch { return false }
      })
      await page.getByRole('button', { name: 'Reorder Website launch', exact: true }).waitFor()
      if (!baseline) {
        assert.ok((await row('Website launch').innerText()).includes('🚀'))
        await row('Design system').locator('img').waitFor()
        await page.waitForFunction(() => [...document.querySelectorAll('img')].every(image => image.complete))
        assert.equal(await pictureLoaded(row('Design system').locator('img')), true)
        const arrow = row('Design system').locator('[data-project-shortcut-arrow] svg')
        const box = await arrow.boundingBox()
        assert.equal(box.width, 6); assert.equal(box.height, 6)
        const navigation = page.locator(width === 1280 ? '.admin-sidebar-rail nav' : '.mobile-tabbar')
        const shortcut = navigation.getByRole(width === 1280 ? 'link' : 'button', { name: 'Design system', exact: true })
        assert.equal(await pictureLoaded(shortcut.locator('img')), true)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      }
      await page.mouse.move(width - 1, 1)
      await page.screenshot({ path: resolve(output, `${phase}-sections-${width}.png`) })
      await page.getByRole('button', { name: 'Add project', exact: true }).click()
      await page.getByRole('button', { name: 'Choose a project', exact: true }).click()
      const option = page.getByRole('option', { name: 'Mobile app', exact: true })
      await option.waitFor()
      if (!baseline) assert.equal(await pictureLoaded(option.locator('img')), true)
      await page.screenshot({ path: resolve(output, `${phase}-picker-${width}.png`) })
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
      if (width === 390) {
        for (let step = 0; step < 3; step++) {
          await page.getByRole('button', { name: 'Move Design system down', exact: true }).click()
          await page.getByText('Saved', { exact: true }).waitFor()
        }
        await page.locator('.mobile-tabbar').getByRole('button', { name: 'More', exact: true }).click()
        const menu = page.getByRole('menu', { name: 'More', exact: true })
        await menu.waitFor()
        if (!baseline) assert.equal(await pictureLoaded(menu.getByRole('menuitem', { name: 'Design system' }).locator('img')), true)
        await page.screenshot({ path: resolve(output, `${phase}-more-390.png`) })
        await page.keyboard.press('Escape')
      }
      if (!baseline) {
        assert.ok(fixture.state.pictureRequests.every(request => request.authorization?.startsWith('Bearer ')))
        const navigation = page.locator(width === 1280 ? '.admin-sidebar-rail nav' : '.mobile-tabbar')
        await changeProjectEmoji(page, () => navigation.getByRole(width === 1280 ? 'link' : 'button', {
          name: 'Website launch', exact: true,
        }).click(), fixture)
        assert.ok((await navigation.innerText()).includes('🌟'))
        await page.goto(`${adminUrl}/settings/appearance?tab=sections`)
        await page.getByRole('button', { name: 'Reorder Website launch', exact: true }).waitFor()
        assert.ok((await row('Website launch').innerText()).includes('🌟'))
        fixture.state.failPictures = true
        fixture.state.projects[1].avatarAttachmentId = '55555555-5555-4555-8555-555555555553'
        const refused = page.waitForResponse(response => response.url().endsWith('55555555-5555-4555-8555-555555555553')
          && response.status() === 503)
        await page.reload(); await table.waitFor()
        await refused
        await page.waitForFunction(() => document.querySelectorAll('[data-project-shortcut-arrow]').length >= 3)
        assert.equal(await row('Design system').locator('img').count(), 0)
        assert.deepEqual(errors.filter(error => !error.includes('503')), [])
      }
    } catch (error) {
      console.error({ phase, width, url: page.url(), errors })
      console.error((await page.locator('body').innerText()).slice(0, 3000))
      throw error
    } finally { await context.close() }
  }
  if (!baseline) for (const platform of ['ios', 'android']) {
    const fixture = await createProjectIconsFixture()
    const { context, page } = await createCommsPage(browser, fixture, 390, 900)
    const manifest = exampleCustomTheme(); manifest.name = 'Project icon palette'
    Object.assign(manifest.colors, { sep: '#9ca3af', tx2: '#273449' })
    const themeCatalog = ThemeSettingsSchema.parse({
      themes: [{ id: '33333333-3333-4333-8333-333333333333', scope: 'team', manifest }],
      organizationDefault: null, teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false,
    })
    await context.route('**/api/themes', route => route.fulfill({ json: { data: themeCatalog } }))
    await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
      headers: { 'access-control-allow-origin': '*' } }))
    await context.addInitScript(platform => {
      window.__nessieNativeShell = { platform, formFactor: 'phone', navigation: 'tabs', navigationTabs: true, projectShortcuts: true,
        screenSections: ['channels', 'comms', 'projects', 'finance', 'dev', 'knowledge', 'admin', 'search'] }
      window.__projectIconMessages = []
      window.ReactNativeWebView = { postMessage: raw => window.__projectIconMessages.push(JSON.parse(raw)) }
    }, platform)
    try {
      await page.goto(`${adminUrl}/settings/appearance?tab=sections`)
      await page.waitForFunction(() => window.__projectIconMessages.some(message => message.type === 'nessie:project-shortcuts'
        && message.shortcuts.length >= 3
        && message.shortcuts.slice(0, 3).every(tab => tab.image?.startsWith('data:image/png;base64,'))
        && new Set(message.shortcuts.slice(0, 3).map(tab => tab.image)).size === 3))
      const icons = await page.evaluate(() => window.__projectIconMessages.filter(message =>
        message.type === 'nessie:project-shortcuts').at(-1).shortcuts.slice(0, 3).map(tab => tab.image))
      assert.equal(new Set(icons).size, 3)
      for (const icon of icons) {
        const png = Buffer.from(icon.split(',')[1], 'base64')
        assert.equal(png.readUInt32BE(16), 72); assert.equal(png.readUInt32BE(20), 72)
        assert.ok(icon.length <= 48 * 1024)
      }
      await assertNativeBadgePalette(page, platform)
      await changeProjectEmoji(page, () => page.evaluate(path => window.__nessieSelectTab(path),
        `/projects/${fixture.projectId}`), fixture)
      await page.waitForFunction(previous => window.__projectIconMessages.filter(message =>
        message.type === 'nessie:project-shortcuts').at(-1)?.shortcuts[0].image !== previous, icons[0])
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto(`${adminUrl}/settings/appearance`)
      await page.getByRole('radio', { name: 'System', exact: true }).click()
      await page.waitForFunction(() => window.__projectIconMessages.filter(message =>
        message.type === 'nessie:project-shortcuts').at(-1)?.shortcuts[2].image?.startsWith('data:image/png;base64,'))
      await assertNativeBadgePalette(page, platform)
      const lightFolder = await page.evaluate(() => window.__projectIconMessages.filter(message =>
        message.type === 'nessie:project-shortcuts').at(-1).shortcuts[2].image)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.waitForFunction(previous => {
        const image = window.__projectIconMessages.filter(message =>
          message.type === 'nessie:project-shortcuts').at(-1)?.shortcuts[2].image
        return image?.startsWith('data:image/png;base64,') && image !== previous
      }, lightFolder)
      await assertNativeBadgePalette(page, platform)
      await page.getByRole('radio', { name: manifest.name, exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'custom:33333333-3333-4333-8333-333333333333')
      await assertNativeBadgePalette(page, platform)
    } catch (error) {
      console.error(JSON.stringify({ platform, project: fixture.state.projects[0],
        body: (await page.locator('body').innerText()).slice(0, 700), messages: await page.evaluate(() =>
        window.__projectIconMessages.filter(message => message.type === 'nessie:project-shortcuts').slice(-4)
          .map(message => message.shortcuts.map(tab => ({ id: tab.id, bytes: tab.image?.length })))) }, null, 2))
      throw error
    } finally { await context.close() }
  }
  console.log(`${phase}: configured emoji, picture, default mark, picker and phone overflow checked`)
} finally { await browser.close(); await server.stop() }
