#!/usr/bin/env node
// Website chat in Clients, walked in a real browser against the Clients
// fixture (docs/plans/2026-10-16-website-chat/admin.md → "States drawn by
// the fixture"): the Channels list with a website chat, the Add channel
// card and its form, the widget's page in every state with the real widget
// in its preview, the help rail, and the phone's preview sheet — at 1280
// and 390 px. Asserts the screen and the bodies the admin patched.
// Screenshots go to WEBSITE_CHAT_SHOTS_DIR as <viewport>-<screen>-<state>.png.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { NOW, createWebsiteChatFixtures, webIds } from './fixtures.mjs'

const shots = process.env.WEBSITE_CHAT_SHOTS_DIR || join(REPO_ROOT, 'e2e', 'screenshots', 'website-chat')
const PAGE = `/comms/accounts/${webIds.endpoint}`
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844 },
}

const assert = (value, message) => { if (!value) throw new Error(message) }
const waitFor = async (check, message) => {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert(check(), message)
}

const createHarness = async (browser, { height, viewport, width }) => {
  const fixture = createWebsiteChatFixtures('first')
  const context = await browser.newContext({
    deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Europe/London', viewport: { height, width },
  })
  await context.clock.setFixedTime(new Date(NOW))
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    localStorage.setItem('nessie.language', 'en-GB')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('https://unlikeotherai.com/_metrics/**', (route) => route.fulfill({ status: 204 }))
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  await context.route('https://unlikeotherai.com/_metrics/**', (route) => route.fulfill({ status: 204 }))
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  page.setDefaultNavigationTimeout(120_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error}`))
  page.on('requestfailed', (request) => {
    if (request.failure()?.errorText === 'net::ERR_ABORTED') return
    errors.push(`requestfailed: ${request.url()}: ${request.failure()?.errorText}`)
  })
  page.on('response', (response) => {
    if (response.status() < 400 || response.headers()['x-e2e-provoked'] === '1') return
    errors.push(`${response.status()} ${response.url()}`)
  })
  const settle = async () => {
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(500)
  }
  return {
    context, errors, fixture, page, viewport,
    goto: async (path) => { await page.goto(`${adminUrl}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' }) },
    shot: async (screen, state, { fullPage = true } = {}) => {
      await settle()
      if (width <= 800) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
        assert(!overflow, `${viewport} ${screen}-${state}: the page scrolls sideways`)
      }
      await page.screenshot({ path: join(shots, `${viewport}-${screen}-${state}.png`), fullPage })
    },
    close: async () => {
      assert(errors.length === 0, `${viewport} browser errors:\n${errors.join('\n')}`)
      await context.close()
    },
  }
}

/** The header's action, or the More menu it folded into on a narrow bar. */
const headerAction = async (page, name) => {
  const main = page.getByRole('main')
  const direct = main.getByRole('button', { name, exact: true })
  const more = main.getByRole('button', { name: 'More' })
  await direct.or(more).first().waitFor()
  if (await direct.count() > 0) await direct.first().click()
  else {
    await more.click()
    await page.getByRole('menuitem', { name }).click()
  }
}

const openPage = async (h, scenario) => {
  h.fixture.use(scenario)
  await h.goto(PAGE)
  await h.page.getByRole('main').getByText(scenario === 'removed' ? 'was removed' : 'Make it yours').first().waitFor()
}

const walkChannels = async (h) => {
  const { page } = h
  await h.goto(`/comms/inbox?endpoint=${webIds.endpoint}`)
  await page.getByRole('link', { name: 'Channel settings', exact: true }).click()
  await page.getByRole('main').getByText('Make it yours').first().waitFor()
  assert(new URL(page.url()).pathname.endsWith(PAGE), 'the filtered inbox opens its own channel settings')
  await h.goto('/comms/accounts')
  await page.getByRole('main').getByText('No website yet', { exact: true }).first().waitFor()
  await page.getByRole('main').getByText('Waiting for the code on your website').first().waitFor()
  assert(await page.locator('aside [data-provider="web"], aside svg').count() > 0, 'the list draws the web mark')
  await h.shot('channels', 'list')
  await headerAction(page, 'Add channel')
  const dialog = page.getByRole('dialog', { name: 'Add a channel' })
  await dialog.getByText('A chat bubble on your own website').waitFor()
  await h.shot('add-channel', 'catalogue', { fullPage: false })
  await dialog.getByTestId('add-channel-web').click()
  await dialog.getByTestId('add-channel-web-form').waitFor()
  await h.shot('add-channel', 'form', { fullPage: false })
  await dialog.getByPlaceholder('Website').fill('Help centre')
  await dialog.getByPlaceholder('yourcompany.com').fill('help.nessie.works')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await page.getByRole('main').getByText('Make it yours').first().waitFor()
  const created = h.fixture.posted('POST', '/api/comms/website-chat')
  assert(created.length === 1 && created[0].label === 'Help centre' && created[0].domain === 'help.nessie.works',
    `create posted ${JSON.stringify(created)}`)
  await h.shot('page', 'just-created')
}

const walkFirstTime = async (h) => {
  const { fixture, page } = h
  await openPage(h, 'first')
  await page.getByText('Changes save automatically', { exact: true }).waitFor()
  await h.shot('page', 'first')
  const devices = page.getByRole('group', { name: 'Show on', exact: true })
  for (const name of ['Mobile', 'Tablet', 'Desktop']) {
    assert(await devices.getByRole('checkbox', { name, exact: true }).isChecked(), `${name} starts selected`)
    await devices.getByRole('checkbox', { name, exact: true }).uncheck()
  }
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint)
    .some((body) => body.appearance?.devices?.length === 0), 'all three device choices were saved')
  await page.getByRole('status').filter({ hasText: 'The chat is hidden on every screen size.' }).waitFor()
  await h.shot('page', 'devices-hidden')
  await h.goto(PAGE)
  for (const name of ['Mobile', 'Tablet', 'Desktop']) {
    assert(!await devices.getByRole('checkbox', { name, exact: true }).isChecked(), `${name} stays cleared after reload`)
  }
  await devices.getByRole('checkbox', { name: 'Desktop', exact: true }).check()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint)
    .some((body) => JSON.stringify(body.appearance?.devices) === '["desktop"]'), 'desktop-only was saved')
  await h.shot('page', 'devices-desktop')
  // A colour change is saved at once and reaches the preview.
  await page.locator('input[type="color"]').first().fill('#ff2e8b')
  await page.getByRole('status').filter({ hasText: 'Saved automatically' }).first().waitFor()
  const patched = fixture.posted('PATCH', webIds.endpoint)
  assert(patched.some((body) => body.appearance?.accent === '#ff2e8b'), `colour patch: ${JSON.stringify(patched)}`)
  const welcome = 'Welcome to our support team.'
  await page.getByRole('textbox', { name: 'Welcome message' }).fill(welcome)
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint)
    .some((body) => body.appearance?.welcome === welcome), 'the welcome edit was persisted')
  assert(fixture.posted('PATCH', webIds.endpoint).some((body) => body.appearance?.welcome === welcome),
    'the authored welcome is saved without replacing it with a translation')
  const preview = page.getByTestId('website-chat-preview')
  if (await preview.isVisible()) {
    const firstScreen = preview.getByRole('radio', { name: 'First screen' })
    await firstScreen.click()
    await page.waitForFunction(() => {
      const preview = document.querySelector('[data-testid="website-chat-preview"]')
      return preview?.querySelector('[role="radio"][aria-checked="true"]')?.textContent?.includes('First screen')
    })
    await preview.getByText(welcome, { exact: true }).waitFor()
    await preview.getByRole('radio', { name: 'Conversation' }).click()
    await preview.getByText(welcome, { exact: true }).waitFor({ state: 'visible' })
  } else {
    await headerAction(page, 'Preview')
    const sheet = page.getByRole('dialog', { name: 'Preview' })
    const sheetPreview = sheet.getByTestId('website-chat-preview')
    await sheetPreview.getByRole('radio', { name: 'First screen' }).click()
    await sheetPreview.getByText(welcome, { exact: true }).waitFor()
    await h.shot('page', 'welcome-preview-phone', { fullPage: false })
    await sheetPreview.getByRole('radio', { name: 'Conversation' }).click()
    await sheetPreview.getByText(welcome, { exact: true }).waitFor({ state: 'visible' })
    await h.shot('page', 'welcome-conversation-preview-phone', { fullPage: false })
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
  }
  await page.getByRole('button', { name: 'Team AI translation', exact: true }).scrollIntoViewIfNeeded()
  await page.getByRole('textbox', { name: 'Welcome message' }).evaluate((element) => {
    element.scrollIntoView({ block: 'center', inline: 'nearest' })
  })
  await h.shot('page', 'welcome-edited')
  await page.getByRole('button', { name: 'Team AI translation', exact: true }).click()
  await page.getByRole('heading', { name: 'Languages & translation', exact: true }).waitFor()
  await page.getByRole('switch', { name: 'AI translation for this team', exact: true }).waitFor()
  await h.shot('page', 'welcome-translation-settings')
  await page.goBack()
  const welcomeEditor = page.getByRole('textbox', { name: 'Welcome message' })
  await welcomeEditor.waitFor()
  assert(await welcomeEditor.inputValue() === welcome,
    'opening team translation settings preserves the authored welcome')
  await page.getByRole('radio', { name: 'With text' }).click()
  await page.getByRole('radio', { name: 'Sparkle' }).click()
  await h.shot('page', 'first-restyled')
  // One press lets Nessie's Support agent answer.
  await page.getByRole('button', { name: 'Let Support answer automatically' }).click()
  await page.getByTestId('website-chat-support-offer').waitFor({ state: 'detached' })
  const support = fixture.posted('POST', `/website-chat/${webIds.endpoint}/support`)
  assert(support.length === 1, `support enabled once: ${JSON.stringify(support)}`)
  await h.shot('page', 'first-support-added')
  // A website is added by typing it and pressing Enter.
  await page.getByRole('textbox', { name: 'Allowed websites' }).fill('nessie.works')
  await page.keyboard.press('Enter')
  await page.getByTestId('website-chat-domains').getByText('nessie.works').waitFor()
  assert(fixture.posted('PATCH', webIds.endpoint).some((body) => body.limits?.allowedDomains?.includes('nessie.works')),
    'the domain was patched')
  const visibility = page.getByRole('switch', { name: 'Show on your website', exact: true })
  await visibility.click()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint).some((body) =>
    body.limits?.hiddenOnWebsites === true), 'turning off the website chat was saved')
  await visibility.click()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint).some((body) =>
    body.limits?.hiddenOnWebsites === false), 'turning the website chat back on was saved')
  await page.getByRole('textbox', { name: 'Allowed websites' }).fill('not a domain')
  await page.keyboard.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'Enter a hostname' }).waitFor()
  await h.shot('page', 'first-domain-refused')
}

const walkTranslations = async (h) => {
  const { page, fixture } = h
  await openPage(h, 'first')
  const section = page.getByTestId('website-chat-translations')
  await section.locator(':scope > summary').click()
  await section.getByLabel('Language to edit and preview', { exact: true }).selectOption('cs')
  await section.getByLabel('Panel heading', { exact: true }).fill('Zeptejte se nás')
  await section.getByLabel('Panel heading', { exact: true }).blur()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint).some((body) =>
    body.appearance?.localization?.translations?.cs?.title === 'Zeptejte se nás'), 'Czech title was saved')
  await section.locator(':scope > summary').evaluate((element) => {
    element.scrollIntoView({ block: 'start' })
    let parent = element.parentElement
    while (parent && parent.scrollHeight <= parent.clientHeight) parent = parent.parentElement
    parent?.scrollBy(0, -150)
  })
  await h.shot('translations', 'nessie', { fullPage: false })
  await section.getByRole('radio', { name: 'On my website', exact: true }).click()
  await section.getByLabel('Panel heading', { exact: true }).fill('support.title')
  await section.getByLabel('Panel heading', { exact: true }).blur()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint).some((body) =>
    body.appearance?.localization?.mode === 'website' && body.appearance.localization.keys.title === 'support.title'),
  'Website translation key was saved')
  await section.locator('summary').filter({ hasText: 'Connect your website’s translator' }).click()
  await section.locator(':scope > summary').evaluate((element) => {
    element.scrollIntoView({ block: 'start' })
    let parent = element.parentElement
    while (parent && parent.scrollHeight <= parent.clientHeight) parent = parent.parentElement
    parent?.scrollBy(0, -150)
  })
  await h.shot('translations', 'website', { fullPage: false })
  await section.locator('summary').filter({ hasText: 'Buttons, labels and messages' }).click()
  await section.getByRole('textbox', { name: 'Name', exact: true }).fill('form.name')
  await section.getByRole('textbox', { name: 'Name', exact: true }).blur()
  await waitFor(() => fixture.posted('PATCH', webIds.endpoint).some((body) =>
    body.appearance?.localization?.keys?.name === 'form.name'
    && body.appearance.localization.keys.title === 'support.title'), 'Form keys preserve other saved translations')
  await section.getByRole('textbox', { name: 'Name', exact: true }).scrollIntoViewIfNeeded()
  await h.shot('translations', 'website-keys', { fullPage: false })
  if (h.viewport === 'phone') {
    await headerAction(page, 'Preview')
    const sheet = page.getByRole('dialog', { name: 'Preview' })
    await sheet.getByText('Preview: Czech', { exact: true }).waitFor()
    await sheet.getByText(/This preview uses text saved in Nessie/).waitFor()
    await h.shot('translations', 'website-preview', { fullPage: false })
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
  }
}

const walkLive = async (h) => {
  const { page } = h
  await openPage(h, 'live')
  await h.shot('page', 'live')
  const preview = page.getByTestId('website-chat-preview')
  if (await preview.isVisible()) {
    await preview.getByRole('radio', { name: 'First screen' }).click()
    await h.shot('page', 'live-preview-form')
    await preview.getByRole('radio', { name: 'Conversation' }).click()
    await h.shot('page', 'live-preview-chat')
  }
  await page.getByTestId('website-chat-look-more').locator('summary').click()
  await page.getByTestId('website-chat-advanced').locator('summary').click()
  await page.getByTestId('website-chat-fixed-limits').locator('summary').click()
  await h.shot('page', 'live-folds-open')
  assert(await page.getByText('wc_7Qk2mN9vL4xR8sT1wY6zB3cD').count() >= 2, 'the key is in the snippet and under Advanced')
  await headerAction(page, 'Assistant')
  await page.getByTestId('help-rail').waitFor()
  await h.shot('page', 'live-help')
  await page.getByRole('button', { name: 'Hide help' }).click()
}

const walkStates = async (h) => {
  const { fixture, page } = h
  await openPage(h, 'refused')
  await page.getByText('shop.nessie.io').first().waitFor()
  await h.shot('page', 'refused-origin')
  await page.getByRole('button', { name: 'Add shop.nessie.io' }).click()
  await page.getByTestId('website-chat-domains').getByText('shop.nessie.io').waitFor()
  assert(fixture.posted('PATCH', webIds.endpoint).some((body) => body.limits?.allowedDomains?.includes('shop.nessie.io')),
    'the refused origin was added')
  await openPage(h, 'paused')
  await page.getByTestId('website-chat-status').getByText('Automatic replies paused').waitFor()
  await h.shot('page', 'paused')
  await openPage(h, 'nofolders')
  await page.getByText('No folders yet').waitFor()
  await h.shot('page', 'no-folders')
  await openPage(h, 'removed')
  await h.shot('page', 'removed')
}

const walkPhone = async (h) => {
  const { page } = h
  await openPage(h, 'live')
  await headerAction(page, 'Preview')
  const sheet = page.getByRole('dialog', { name: 'Preview' })
  await sheet.getByTestId('website-chat-preview').waitFor()
  await h.shot('page', 'preview-sheet', { fullPage: false })
  await sheet.getByRole('radio', { name: 'Conversation' }).click()
  await h.shot('page', 'preview-sheet-chat', { fullPage: false })
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  await headerAction(page, 'Assistant')
  await page.getByTestId('help-rail').waitFor()
  await h.shot('page', 'help-drawer', { fullPage: false })
}

const pass = async (browser, viewport, walk) => {
  const harness = await createHarness(browser, { ...VIEWPORTS[viewport], viewport })
  try {
    await walk(harness)
    await harness.close()
  } catch (error) {
    await harness.page.screenshot({ path: join(shots, `FAILED-${viewport}.png`), fullPage: true }).catch(() => {})
    process.stderr.write(`${viewport} errors so far:\n${harness.errors.join('\n')}\n`)
    throw error
  }
  process.stdout.write(`  ${viewport} passed\n`)
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  try {
    if (process.env.WEBSITE_CHAT_LOCALIZATION_ONLY === '1') {
      await pass(browser, 'desktop', walkTranslations)
      await pass(browser, 'phone', walkTranslations)
      return
    }
    await pass(browser, 'desktop', async (h) => {
      await walkChannels(h)
      await walkFirstTime(h)
      await walkTranslations(h)
      await walkLive(h)
      await walkStates(h)
    })
    await pass(browser, 'phone', async (h) => {
      await walkChannels(h)
      await walkFirstTime(h)
      await walkTranslations(h)
      await walkStates(h)
      await walkPhone(h)
    })
    process.stdout.write(`Website chat browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
