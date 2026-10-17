import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { createReadCacheFixtures } from '../../../read-cache/fixtures.mjs'
import { channels, installBaselineFixture } from '../perf-00/baseline-fixture.mjs'
import { adminMode, REPO_ROOT } from '../../../navigation/lib/config.mjs'

export const languages = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const signedOutConsoleErrors = [...(adminMode() === 'dev' ? ['/api/auth/me'] : []),
  '/api/auth/me', '/api/auth/refresh'].map((url) => ({ url,
  text: 'Failed to load resource: the server responded with a status of 401 (Unauthorized)' }))
const signedOutResponse = (response) => new URL(response.url()).pathname === '/api/auth/refresh'
  && response.status() === 401
export const picker = (page) => page.locator('select').filter({ has: page.locator('option[value="en-GB"]') }).first()
export const go = (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })

export const observeScripts = (page, fixture) => {
  fixture.scripts = new Map()
  fixture.scriptHeaders = new Map()
  fixture.scriptReads = []
  page.on('response', (response) => {
    const request = response.request()
    if (request.resourceType() !== 'script') return
    fixture.scriptHeaders.set(new URL(response.url()).pathname, response.headers()['content-encoding'] ?? 'identity')
    fixture.scriptReads.push(response.body().then((body) => fixture.scripts.set(new URL(response.url()).pathname, body))
      .catch(() => undefined))
  })
  return fixture
}

const firstLanguageCommit = async (page, fixture) => {
  const trace = await page.evaluate(() => ({ commits: window.__performanceInitialLanguage,
    native: window.__performanceLocaleMessages?.filter(message => message.type === 'nessie:locale') ?? [] }))
  assert.ok(trace.commits.length > 0, 'The first controlled language surface was observed')
  assert.ok(trace.commits.every(commit => commit.value === fixture.language
    && commit.heading === fixture.expectedInitialTitle && commit.htmlLanguage === fixture.language),
  'Every initial picker/title commit uses the product-pinned selected language')
  if (fixture.native) assert.equal(trace.native[0]?.language, fixture.language, 'The first native publication is correct')
  return { productRevision: fixture.productRevision, expectedLanguage: fixture.language,
    expectedTitle: fixture.expectedInitialTitle, commits: trace.commits, firstNative: trace.native[0] ?? null,
    method: 'MutationObserver DOM commits before explicit language interaction; not a paint timestamp.' }
}

export const startupMetrics = async ({ page, fixture, result }) => {
  if (fixture.signedOut) assert.deepEqual(result.requestRecords.filter((row) => row.status === 401)
    .map((row) => row.url), signedOutConsoleErrors.map((row) => row.url), 'Only the deliberately signed-out auth reads fail')
  if (fixture.expectedInitialTitle) {
    result.firstLanguageCommit = fixture.firstLanguageCommit ?? await firstLanguageCommit(page, fixture)
  }
  if (fixture.offlineChoices) {
    assert.deepEqual(fixture.offlineScriptRequests, [], 'Cached offline language choices request no script')
    result.offlineLanguageChoices = { choices: fixture.offlineChoices, scriptRequests: fixture.offlineScriptRequests,
      method: 'Actual offline browser context after all seven catalogs load; no offline-first document claim.' }
  }
  if (!fixture.scripts) return
  await Promise.all(fixture.scriptReads)
  const requested = new Set(result.requestRecords.filter((row) => row.category === 'script'
    && row.startedMs <= result.readyMs).map((row) => row.url))
  const scripts = [...fixture.scripts].filter(([path]) => requested.has(path))
  result.startupJavaScript = { count: scripts.length,
    decodedBytes: scripts.reduce((sum, [, body]) => sum + body.length, 0),
    gzip9Bytes: scripts.reduce((sum, [, body]) => sum + gzipSync(body, { level: 9 }).length, 0),
    paths: scripts.map(([path]) => path),
    responses: result.requestRecords.filter((row) => requested.has(row.url)).map((row) => ({
      path: row.url, decodedBytes: row.decodedBytes, responseBodyBytes: row.responseBodyBytes,
      contentEncoding: fixture.scriptHeaders.get(row.url),
    })),
    method: 'All script requests begun before exact content readiness; response bodies gzip level9 after measurement.' }
}

export const anonymous = async (context, { language = 'en-GB', interfaceLanguages = [language], native = false,
  observeFirstCommit = false } = {}) => {
  const shell = createReadCacheFixtures()
  const fixture = { shell, language, native, signedOut: true, authRestorationResponse: null }
  context.on('response', (response) => { if (signedOutResponse(response)) fixture.authRestorationResponse = response })
  await context.addInitScript(({ language, interfaceLanguages, native, observeFirstCommit }) => {
    if (language) localStorage.setItem('nessie.language', language)
    Object.defineProperty(navigator, 'languages', { configurable: true, value: interfaceLanguages })
    Object.defineProperty(navigator, 'language', { configurable: true, value: interfaceLanguages[0] ?? 'nl-NL' })
    if (native) {
      window.__performanceLocaleMessages = []
      window.ReactNativeWebView = {
        postMessage: (message) => window.__performanceLocaleMessages.push(JSON.parse(message)),
      }
    }
    if (observeFirstCommit) {
      const commits = []
      window.__performanceInitialLanguage = commits
      const observe = () => {
        const select = [...document.querySelectorAll('select')]
          .find(node => node.querySelector('option[value="en-GB"]'))
        if (!select) return
        const commit = { atMs: performance.now(), value: select.value,
          heading: document.querySelector('h1')?.textContent ?? null, htmlLanguage: document.documentElement.lang }
        const previous = commits.at(-1)
        if (commit.value !== previous?.value || commit.heading !== previous?.heading
          || commit.htmlLanguage !== previous?.htmlLanguage) commits.push(commit)
      }
      new MutationObserver(observe).observe(document, { childList: true, subtree: true, attributes: true,
        attributeFilter: ['lang', 'selected'] })
      document.addEventListener('change', observe, true)
    }
  }, { language, interfaceLanguages, native, observeFirstCommit })
  await context.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/providers') return route.fulfill({ json: { data: [] } })
    if (path === '/api/auth/accounts') return route.fulfill({ json: { data: { accounts: [] } } })
    if (path.startsWith('/api/auth/')) return route.fulfill({ status: 401,
      json: { error: { code: 'UNAUTHORIZED', message: 'Synthetic signed-out session' } } })
    return shell.respond(route)
  })
  return fixture
}

const productTitle = (productRevision, language) => {
  assert.match(productRevision ?? '', /^[a-f0-9]{40}$/, 'First-language copy needs the actual built product revision')
  const path = `admin/src/i18n/locales/${language}/auth.json`
  const copy = JSON.parse(execFileSync('git', ['show', `${productRevision}:${path}`], {
    cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true,
  }))
  assert.equal(typeof copy.surface.title, 'string')
  return copy.surface.title
}

const selectedLanguageFixture = async ({ context, productRevision }, language, native = false) => {
  const fixture = await anonymous(context, { language, native, observeFirstCommit: true })
  return Object.assign(fixture, { productRevision, expectedInitialTitle: productTitle(productRevision, language) })
}

const scenario = (id, description, prepare, run, finalize = startupMetrics, expectedConsoleErrors = []) => ({
  id: `perf-01-${id}`, ticket: 'PERF-01', fixtureMode: 'mock-http', description, prepare, finalize, expectedConsoleErrors,
  run: async (input) => {
    await run(input)
    // The picker can paint before startup cookie restoration has settled.
    // Count the deliberately signed-out response before accepting that screen.
    if (input.fixture.signedOut) {
      const response = input.fixture.authRestorationResponse ?? await input.page.waitForResponse(signedOutResponse)
      await response.finished()
    }
  },
})

export const scenarios = [
  scenario('cold-content', 'Cold channel message and composer, counting every startup script chunk',
    async ({ context, page }) => observeScripts(page, await installBaselineFixture(context)),
    async ({ page, baseURL }) => {
      await go(page, baseURL, `/channels/${channels[0].id}`)
      await page.getByText('General saved message', { exact: true }).waitFor()
      await page.locator('[contenteditable="true"]').filter({ visible: true }).first().waitFor()
    }),
  ...languages.flatMap((language) => [false, true].map((native) => scenario(
    `${native ? 'native-first' : 'locale'}-${language.toLowerCase()}`,
    `Cold sign-in with selected ${language} catalog${native ? ' and first native publication' : ''}`,
    async (input) => observeScripts(input.page, await selectedLanguageFixture(input, language, native)),
    async ({ page, baseURL }) => {
      await go(page, baseURL, '/login')
      await picker(page).waitFor()
      await page.waitForFunction((language) => document.documentElement.lang === language, language)
      assert.equal(await picker(page).inputValue(), language)
      assert.doesNotMatch(await page.locator('body').innerText(), /login\.(?:language|title)|messageFeed\.today/)
    }, startupMetrics, signedOutConsoleErrors))),
  scenario('native-language', 'The existing native bridge receives the selected sign-in language',
    async (input) => {
      const fixture = await selectedLanguageFixture(input, 'cs', true)
      fixture.titles = Object.fromEntries(languages.map(language => [language,
        productTitle(input.productRevision, language)]))
      return fixture
    },
    async ({ page, context, baseURL, fixture }) => {
      await go(page, baseURL, '/login')
      await picker(page).waitFor()
      await page.waitForFunction(() => window.__performanceLocaleMessages?.some(
        (message) => message.type === 'nessie:locale' && message.language === 'cs'))
      fixture.firstLanguageCommit = await firstLanguageCommit(page, fixture)
      for (const language of languages) {
        const before = await page.evaluate(() => window.__performanceLocaleMessages.length)
        await picker(page).selectOption(language)
        await page.waitForFunction(({ language, before }) => window.__performanceLocaleMessages.slice(before).some(
          (message) => message.type === 'nessie:locale' && message.language === language), { language, before })
        await page.waitForFunction((language) => document.documentElement.lang === language, language)
        await page.getByRole('heading', { level: 1, name: fixture.titles[language], exact: true }).waitFor()
        assert.equal(await picker(page).inputValue(), language)
        assert.doesNotMatch(await page.locator('body').innerText(), /login\.(?:language|title)/)
      }
      const restored = fixture.authRestorationResponse ?? await page.waitForResponse(signedOutResponse)
      await restored.finished()
      fixture.offlineChoices = []
      fixture.offlineScriptRequests = []
      page.on('request', request => {
        if (request.resourceType() === 'script') fixture.offlineScriptRequests.push(new URL(request.url()).pathname)
      })
      await context.setOffline(true)
      assert.equal(await page.evaluate(() => navigator.onLine), false)
      // This case owns its fresh context. Keep it offline until disposal so a
      // reconnect cannot add unrelated auth work to the measured interaction.
      for (const language of languages) {
        const before = await page.evaluate(() => window.__performanceLocaleMessages.length)
        await picker(page).selectOption(language)
        await page.waitForFunction(({ language, before }) => window.__performanceLocaleMessages.slice(before).some(
          message => message.type === 'nessie:locale' && message.language === language), { language, before })
        await page.waitForFunction(language => document.documentElement.lang === language
          && document.cookie.split(';').some(cookie => cookie.trim() === `nessie.pending_locale=${language}`), language)
        await page.getByRole('heading', { level: 1, name: fixture.titles[language], exact: true }).waitFor()
        assert.equal(await picker(page).inputValue(), language)
        assert.equal(await page.evaluate(() => localStorage.getItem('nessie.language')), language)
        assert.doesNotMatch(await page.locator('body').innerText(), /login\.(?:language|title)/)
        fixture.offlineChoices.push({ language, heading: fixture.titles[language],
          pendingPreference: language, nativePublished: true })
      }
    }, undefined, signedOutConsoleErrors),
  ...['delayed', 'rejected', 'late-choice'].map((mode) => scenario(`geojs-${mode}`,
    `Unsupported browser locale with GeoJS ${mode}`,
    async ({ context }) => {
      const fixture = await anonymous(context, { language: null, interfaceLanguages: ['nl-NL'] })
      fixture.countryRequests = 0
      await context.route('https://get.geojs.io/**', async (route) => {
        fixture.countryRequests += 1
        if (mode === 'rejected') return route.abort('failed')
        await new Promise((resolve) => setTimeout(resolve, mode === 'delayed' ? 1_500 : 2_000))
        await route.fulfill({ json: { country: 'CZ' } }).catch(() => undefined)
      })
      return fixture
    },
    async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, '/login')
      await picker(page).waitFor()
      if (mode === 'late-choice') {
        await picker(page).selectOption('fr')
        await page.waitForFunction(() => document.documentElement.lang === 'fr')
        await page.waitForTimeout(600)
        assert.equal(await picker(page).inputValue(), 'fr')
      }
      assert.equal(fixture.countryRequests, 1)
      fixture.readyLanguage = await page.locator('html').getAttribute('lang')
      if (mode === 'rejected') assert.equal(fixture.readyLanguage, 'en-GB')
    }, async ({ fixture, result }) => {
      await startupMetrics({ fixture, result })
      const requests = result.requestRecords.filter(request => request.url === '/v1/ip/country.json')
      assert.equal(requests.length, 1)
      result.geojs = { mode, timeoutMs: 1_500, readyLanguage: fixture.readyLanguage,
        requests: requests.map(request => ({ startedMs: request.startedMs, endedMs: request.endedMs,
          durationMs: request.endedMs - request.startedMs, state: request.state, status: request.status,
          failure: request.failure ?? null })),
        limitation: 'Controlled country request duration; readyMs also includes scripts, auth restoration and the late-choice interaction.' }
    }, [...(mode === 'rejected' ? [{ url: '/v1/ip/country.json',
      text: 'Failed to load resource: net::ERR_FAILED' }] : []), ...signedOutConsoleErrors])),
]
