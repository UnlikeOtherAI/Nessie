// Controlled bridge: rendered UI coverage, not physical microphone/OS acceptance.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(fileURLToPath(new URL('../../../..', import.meta.url)))
const { chromium } = createRequire(path.join(root, 'admin/package.json'))('playwright-core')
const base = path.join(root, 'native/dictation/ui')
const files = await Promise.all(['index.html', 'app.css', 'app.js', 'strings.json'].map(name => readFile(path.join(base, name), 'utf8')))
const html = files[0].replace('__NESSIE_DICTATION_STYLE__', files[1])
  .replace('__NESSIE_DICTATION_SCRIPT__', files[2]).replace('__NESSIE_DICTATION_STRINGS__', files[3])
const output = process.env.DICTATION_EVIDENCE_DIR ?? path.join(homedir(), '.nessie/testing/local-dictation/native-redesign')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
const translations = JSON.parse(files[3])
try {
  for (const [width, locale, colorScheme] of [[1020, 'en-GB', 'light'], [620, 'en-GB', 'dark'], [390, 'de-DE', 'light']]) {
    const page = await browser.newPage({ viewport: { width, height: 740 }, locale, colorScheme })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      window.fixture = {
        status: { phase: 'missing', enabled: false, totalBytes: 1000, downloadedBytes: 0 },
        settings: { shortcut: 'Control+Shift+Space', retainHistory: true }, history: [],
      }
      window.__TAURI__ = { core: { invoke: async (_, { action, ...args }) => {
        const f = window.fixture
        if (action in f) return structuredClone(f[action])
        await new Promise(resolve => setTimeout(resolve, 120))
        if (action === 'download') { f.status.phase = 'downloading'; f.status.downloadedBytes = 350 }
        if (action === 'shortcut') {
          if (args.shortcut === 'Control+Shift') throw Error('shortcut')
          f.settings.shortcut = args.shortcut
        }
        if (action === 'enable') f.status.enabled = args.enabled
        if (action === 'retainHistory') f.settings.retainHistory = args.enabled
        if (action === 'clearHistory') f.history = []
        if (action === 'record') f.settings.recording = !f.settings.recording
        if (action === 'cancel') f.settings.recording = false
        if (action === 'service') f.status.serviceUrl = args.enabled ? 'http://127.0.0.1:17861/v1/audio/transcriptions' : null
        if (action === 'token') return { token: 'fixture-key-not-a-credential' }
        if (action === 'copy') {
          if (f.failCopy) throw Error('clipboard')
          f.copied = args.text
        }
        return {}
      } } }
    })
    await page.route('http://dictation.fixture/**', route => route.fulfill({ contentType: 'text/html', body: html }))
    await page.goto('http://dictation.fixture/')
    await page.locator('#download').click()
    await page.waitForFunction(() => document.querySelector('#progress').value === 35)
    await page.locator('#settingsNav').click()
    await page.evaluate(() => { window.fixture.status.downloadedBytes = 750 })
    await page.locator('#homeNav').click()
    await page.waitForFunction(() => document.querySelector('#progress').value === 75)
    await page.evaluate(() => {
      window.fixture.status.phase = 'ready'; window.fixture.status.enabled = true
      window.fixture.history = [
        { id: 3, createdAt: 1794564600, text: 'Let’s move the design review to Thursday morning. I’ll send the updated screens before then.' },
        { id: 2, createdAt: 1794558300, text: 'A few things for tomorrow:\n\nCheck the delivery time, finish the proposal, and send Maya the notes from our call.' },
        { id: 1, createdAt: 1794477600, text: 'Thanks for the feedback. I’ve updated the layout and kept the settings in their own tab.' },
      ]
    })
    await page.locator('#readyCard').waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelectorAll('.transcript').length === 3)
    await page.locator('#record').hover()
    const contrast = await page.locator('#record').evaluate(button => {
      const style = getComputedStyle(button)
      const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number)
        .map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
        .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
      const colors = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => a - b)
      return (colors[1] + .05) / (colors[0] + .05)
    })
    assert.ok(contrast >= 4.5, 'The hovered primary button must remain readable')
    if (width === 1020) await page.screenshot({ path: path.join(output, 'native-home-fixture.png') })
    await page.locator('#search').fill('proposal')
    await page.waitForFunction(() => document.querySelectorAll('.transcript').length === 1)
    await page.locator('.transcript').click()
    await page.locator('#toast').waitFor({ state: 'visible' })
    await page.locator('#toast').waitFor({ state: 'hidden', timeout: 4000 })
    await page.evaluate(() => { window.fixture.failCopy = true })
    await page.locator('.transcript').click()
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#toast').isVisible(), false)
    await page.evaluate(() => { window.fixture.failCopy = false })
    await page.locator('#search').fill('')
    await page.locator('#editShortcut').click()
    await page.locator('#shortcut').fill('Control+Shift')
    await page.locator('#save').click()
    const t = translations[locale.startsWith('de') ? 'de' : 'en']
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#error').textContent(), t[28])
    await page.locator('#shortcut').fill('Control+Shift+D')
    await page.locator('#save').click()
    await page.locator('#error').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => !document.querySelector('#save').disabled)
    if (width === 1020) await page.screenshot({ path: path.join(output, 'native-settings-fixture.png') })
    await page.locator('#privacyTab').click()
    await page.locator('#retain').uncheck()
    await page.locator('#clear').click()
    await page.locator('#deleteDialog').waitFor({ state: 'visible' })
    await page.locator('#deleteCancel').click()
    assert.equal(await page.evaluate(() => window.fixture.history.length), 3)
    await page.locator('#clear').click()
    await page.locator('#deleteConfirm').click()
    await page.locator('#deleteDialog').waitFor({ state: 'hidden' })
    await page.locator('#homeNav').click()
    await page.getByText(t[50], { exact: true }).waitFor()
    await page.locator('#settingsNav').click()
    await page.locator('#sharingTab').click()
    await page.locator('#service').click()
    await page.locator('#reveal').click()
    await page.getByText('fixture-key-not-a-credential', { exact: true }).waitFor()
    await page.locator('#generalTab').click()
    assert.equal(await page.locator('#token').textContent(), '')
    await page.locator('#enabled').uncheck()
    await page.locator('#homeNav').click()
    await page.waitForFunction(() => document.querySelector('#record').disabled)
    assert.equal(await page.locator('#record').isDisabled(), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Native UI fixture passed: setup/progress, navigation, history/search/copy failure, settings, token hiding and narrow layout.')
} finally { await browser.close() }
