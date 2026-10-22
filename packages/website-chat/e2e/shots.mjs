// Pictures of every widget state in both themes at 1280 × 800 and 390 × 844,
// taken from e2e/demo.html served by Vite on a port of its own. Chromium is
// playwright-core's own download, or CHROMIUM_PATH. The PNGs land outside
// the checkout, beside the primary repository, in
// Nessie-artifacts/website-chat/widget/ (WEBSITE_CHAT_SHOTS_DIR overrides).
import { execFileSync, spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.WEBSITE_CHAT_SHOTS_PORT ?? 5477)
const BASE_ORIGIN = `http://127.0.0.1:${PORT}`
const BASE_URL = `${BASE_ORIGIN}/e2e/demo.html`

const STATES = ['closed', 'form', 'chat', 'handover', 'resolved', 'offline']
const THEMES = ['light', 'dark']
const VIEWPORTS = {
  desktop: { width: 1280, height: 800, hasTouch: false },
  phone: { width: 390, height: 844, hasTouch: true },
}
// A few switches the state matrix does not reach: the pill, the left corner,
// a light accent (the text flips to near-black), a language, an emoji.
const VARIANTS = [
  { name: 'variant-pill-left-yellow-cs', query: 'state=form&shape=pill&corner=bottom-left&accent=ffd400&lang=cs' },
  { name: 'variant-emoji-rounded-large-de', query: 'state=chat&emoji=%F0%9F%91%8B&shape=rounded&size=large&lang=de' },
  { name: 'variant-headset-small-fr', query: 'state=closed&mark=headset&size=small&lang=fr' },
]
const WELCOME_LANGUAGE_CONFIG = {
  key: 'wc_welcome_language',
  appearance: {
    position: 'bottom-right', offset: 24, shape: 'circle', size: 'medium',
    icon: { kind: 'mark', name: 'chat' }, accent: '#0266fa', theme: 'auto',
    label: 'Chat with us', title: 'Chat with Acme', welcome: '', poweredBy: false, language: 'auto',
  },
  intake: { name: 'off', email: 'off', consent: { required: false, text: '', url: null } },
  responder: { displayName: 'Acme Bikes', agent: null },
  availability: 'live',
}

const outputDir = () => {
  if (process.env.WEBSITE_CHAT_SHOTS_DIR) return resolve(process.env.WEBSITE_CHAT_SHOTS_DIR)
  const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8',
  }).trim()
  return resolve(gitDir, '..', '..', 'Nessie-artifacts', 'website-chat', 'widget')
}

const waitForUrl = async (url, timeoutMs) => {
  const deadline = Date.now() + timeoutMs
  let lastError = 'no attempt made'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      await response.arrayBuffer()
      if (response.status < 500) return
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((done) => { setTimeout(done, 250) })
  }
  throw new Error(`Vite never answered at ${url} (${lastError})`)
}

const startVite = async () => {
  // The hoisted linker keeps one vite at the repository root.
  const bin = resolve(PACKAGE_ROOT, '..', '..', 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(bin)) throw new Error(`${bin} is missing — run pnpm install first`)
  const child = spawn(process.execPath, [bin, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: PACKAGE_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const log = []
  child.stdout.on('data', (chunk) => log.push(String(chunk)))
  child.stderr.on('data', (chunk) => log.push(String(chunk)))
  const exited = new Promise((done) => { child.on('exit', done) })
  try {
    await waitForUrl(BASE_URL, 60_000)
  } catch (error) {
    await stopVite({ child, exited })
    throw new Error(`${error.message}\n--- vite output ---\n${log.join('')}`)
  }
  return { child, exited }
}

const stopVite = async ({ child, exited }) => {
  if (child.exitCode !== null) return
  if (process.platform === 'win32') {
    await new Promise((done) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      killer.once('error', done)
      killer.once('exit', done)
    })
  } else {
    child.kill('SIGTERM')
  }
  await Promise.race([exited, new Promise((done) => { setTimeout(done, 5_000) })])
}

const launchBrowser = async () => {
  const executablePath = process.env.CHROMIUM_PATH?.trim() || undefined
  try {
    return await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true })
  } catch (error) {
    const hint = executablePath
      ? `CHROMIUM_PATH=${executablePath} did not launch`
      : 'no CHROMIUM_PATH is set and playwright-core found no downloaded Chromium'
    throw new Error(`${hint}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const shoot = async (browser, { name, query, theme, viewportName, dir }) => {
  const viewport = VIEWPORTS[viewportName]
  const context = await browser.newContext({
    colorScheme: theme,
    deviceScaleFactor: 2,
    hasTouch: viewport.hasTouch,
    viewport: { width: viewport.width, height: viewport.height },
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${BASE_URL}?${query}&theme=${theme}`, { waitUntil: 'load' })
  await page.waitForSelector('[data-nessie-chat]', { state: 'attached', timeout: 30_000 })
  // The open transition is 160 ms; the rest is layout settling.
  await page.waitForTimeout(500)
  if (name === 'chat') {
    const greeting = page.locator('nessie-chat').locator('.timeline > .run.team .msg').first()
    const visitor = page.locator('nessie-chat').locator('.timeline > .run.visitor .msg').first()
    const [greetingBox, visitorBox] = await Promise.all([
      greeting.boundingBox(),
      visitor.boundingBox(),
    ])
    assert.ok(greetingBox && visitorBox, 'chat fixture should render its greeting and first visitor message')
    const gap = visitorBox.y - (greetingBox.y + greetingBox.height)
    assert.ok(gap >= 11.5, `chat runs need a 12 px vertical gap at ${viewport.width}px; got ${gap}px`)
    console.log(`  chat bubbles at ${viewport.width}px: ${gap.toFixed(1)}px gap`)
  }
  const file = resolve(dir, `${name}-${theme}-${viewportName}.png`)
  await page.screenshot({ path: file })
  await context.close()
  if (errors.length > 0) throw new Error(`${name} (${theme}, ${viewportName}) raised: ${errors.join('; ')}`)
  return file
}

const shootTranslatedWelcome = async (browser, { viewportName, dir }) => {
  const viewport = VIEWPORTS[viewportName]
  const context = await browser.newContext({
    colorScheme: 'light',
    deviceScaleFactor: 2,
    locale: 'fr-CA',
    viewport: { width: viewport.width, height: viewport.height },
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', {
      configurable: true,
      get: () => ['fr-CA', 'en'],
    })
  })
  let requestedLanguage = null
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await context.route('**/api/widget/v1/wc_welcome_language/config*', async (route) => {
    const url = new URL(route.request().url())
    requestedLanguage = url.searchParams.get('language')
    const welcome = requestedLanguage === 'fr-CA' ? 'Bienvenue dans notre équipe.' : 'English fallback.'
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...WELCOME_LANGUAGE_CONFIG,
        appearance: { ...WELCOME_LANGUAGE_CONFIG.appearance, welcome },
      }),
    })
  })
  await page.goto(`${BASE_ORIGIN}/e2e/welcome-language.html`, { waitUntil: 'load' })
  await page.waitForFunction(() =>
    document.documentElement.dataset.widgetReady === 'true'
      || document.documentElement.dataset.widgetError !== undefined)
  assert.equal(await page.evaluate(() => JSON.stringify(navigator.languages)), JSON.stringify(['fr-CA', 'en']))
  assert.equal(requestedLanguage, 'fr-CA', 'the real API transport requests the browser primary locale')
  assert.equal(await page.locator('nessie-chat').locator('.timeline').getAttribute('aria-label'),
    WELCOME_LANGUAGE_CONFIG.responder.displayName, 'the product-owned responder brand identifies the timeline')
  assert.equal(await page.locator('nessie-chat').locator('.timeline > .run.team .msg').first().textContent(),
    'Bienvenue dans notre équipe.')
  assert.equal(await page.locator('nessie-chat').getAttribute('data-nessie-chat'), 'wc_welcome_language')
  assert.deepEqual(errors, [])
  const file = resolve(dir, `welcome-language-${viewportName}.png`)
  await page.screenshot({ path: file })
  console.log(`  translated welcome at ${viewport.width}px requested ${requestedLanguage}`)
  await context.close()
  return file
}

const main = async () => {
  const dir = outputDir()
  await mkdir(dir, { recursive: true })
  const vite = await startVite()
  const browser = await launchBrowser()
  const written = []
  try {
    for (const state of STATES) {
      for (const theme of THEMES) {
        for (const viewportName of Object.keys(VIEWPORTS)) {
          written.push(await shoot(browser, { name: state, query: `state=${state}`, theme, viewportName, dir }))
        }
      }
    }
    for (const variant of VARIANTS) {
      written.push(await shoot(browser, { name: variant.name, query: variant.query, theme: 'light', viewportName: 'desktop', dir }))
    }
    for (const viewportName of Object.keys(VIEWPORTS)) {
      written.push(await shootTranslatedWelcome(browser, { viewportName, dir }))
    }
  } finally {
    await browser.close()
    await stopVite(vite)
  }
  console.log(`${written.length} pictures in ${dir}`)
  for (const file of written) console.log(`  ${file}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})
