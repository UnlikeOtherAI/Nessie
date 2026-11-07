import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { settleChatRail } from './header-doorway.mjs'

const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!directory) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the checkout')
const before = process.env.SITE_AGENT_LOCALE_BEFORE === '1'
const publicId = '78000000-0000-4000-8000-000000000011'
const server = await startSiteAgentFixture({ entries: ['global', 'frame'] })
let browser
try {
  await mkdir(directory, { recursive: true })
  const documents = await Promise.all(['global', 'frame'].map(async (name) =>
    (await fetch(ADMIN_URL + '/e2e/site-agent-pilot/' + name + '.html')).text()))
  const greetings = {}
  for (const language of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    greetings[language] = JSON.parse(await readFile(resolve(REPO_ROOT,
      'admin/src/i18n/locales/' + language + '/common.json'), 'utf8')).siteAgent.intro
  }
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.language', 'en-GB')
    })
    const requests = []
    const errors = []
    await context.route(ADMIN_URL + '/admin/site-agents**', (route) =>
      route.fulfill({ contentType: 'text/html', body: documents[0] }))
    await context.route('**/site-agent/embed/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: documents[1] }))
    await context.route('**/__site-agent-fixture/auth', (route) =>
      route.fulfill({ json: { signedIn: true, teamId: '78000000-0000-4000-8000-000000000003' } }))
    await context.route('**/api/auth/debug-login/*', (route) => route.fulfill({ json: { data:
      route.request().url().endsWith('/issue') ? { token: 'nessie-site-session-v1.fixture', url: ADMIN_URL }
        : { token: 'fixture-redeemed-token', frameRefreshToken: 'f'.repeat(43) } } }))
    await context.route('**/api/site-agent/**', (route) => {
      const path = new URL(route.request().url()).pathname
      const config = { installationPublicId: publicId, hostOrigin: ADMIN_URL, frameOrigin: ADMIN_URL,
        framePath: '/site-agent/embed/' + publicId }
      const reply = (data) => route.fulfill({ json: { data } })
      if (path.endsWith('/bootstrap')) return reply(config)
      if (path.endsWith('/config')) return reply({ ...config, enabled: true, canTeach: false })
      const input = route.request().postDataJSON()
      if (path.endsWith('/page')) return reply({ pageEpoch: input.pageEpoch })
      assert.ok(path.endsWith('/chat'))
      requests.push(input)
      return reply({ pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId,
        observationId: crypto.randomUUID(), canTeach: false, reply: 'はい、お手伝いします。', turnState: 'complete' })
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(ADMIN_URL + '/admin/site-agents?fixtureLocale=1')
    const select = page.getByRole('combobox', { name: 'App language' })
    await select.waitFor()
    await page.getByRole('button', { name: 'Assistant', exact: true }).click()
    await page.getByRole('tab', { name: 'Assistant', exact: true }).click()
    await page.waitForFunction(() => Boolean(document.querySelector('[data-nessie-embed-host]')))
    const frame = page.frames().find((value) => value.url().includes('/site-agent/embed/'))
      ?? await page.waitForEvent('framenavigated', (value) => value.url().includes('/site-agent/embed/'))
    await frame.locator('textarea').waitFor().catch(async (error) => {
      console.error({ errors, frames: await Promise.all(page.frames().map(async (value) =>
        ({ url: value.url(), body: (await value.locator('body').innerText()).slice(-1600) }))) })
      throw error
    })
    const identity = await frame.evaluate(() => window.__frameFixtureId)
    await settleChatRail(page)
    await frame.getByText(greetings['en-GB'], { exact: true }).waitFor()
    await frame.locator('textarea').fill('Keep this unsent draft')
    await page.screenshot({ path: resolve(directory, 'en-GB-' + width + '.png'), animations: 'disabled' })
    // A phone drawer covers the selector; close it through the real panel button first.
    for (const language of ['cs', 'de', 'fr', 'it', 'es', 'en-US', 'en-GB']) {
      if (width === 390) await page.getByTestId('help-rail').getByRole('button').first().click()
      await select.selectOption(language)
      await page.waitForFunction((locale) => document.documentElement.lang === locale, language)
      if (width === 390) {
        const labels = JSON.parse(await readFile(resolve(REPO_ROOT,
          'admin/src/i18n/locales/' + language + '/common.json'), 'utf8'))
        await page.getByRole('button', { name: labels.siteAgent.chat, exact: true }).click()
      }
      await settleChatRail(page)
      if (!before) await frame.getByText(greetings[language], { exact: true }).waitFor().catch(async (error) => {
        console.error({ language, errors, body: await frame.locator('body').innerText(),
          identity: await frame.evaluate(() => window.__frameFixtureId) })
        throw error
      })
      assert.equal(await frame.locator('textarea').inputValue(), 'Keep this unsent draft')
      if (language === 'cs') await page.screenshot({ path: resolve(directory, 'cs-' + width + '.png'),
        animations: 'disabled' })
    }
    if (!before) {
      await frame.locator('textarea').fill('日本語で答えてください')
      await frame.locator('button[type="submit"]').click()
      await frame.getByText('はい、お手伝いします。', { exact: true }).waitFor()
      assert.equal(requests.at(-1).locale, 'en-GB')
      assert.equal(requests.at(-1).messages.at(-1).content, '日本語で答えてください')
      assert.equal(await frame.evaluate(() => window.__frameFixtureId), identity)
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log('Passed app locale and unrestricted human language at ' + width)
  }
} finally { await browser?.close(); await server.close() }
