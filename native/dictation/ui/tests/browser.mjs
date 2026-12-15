// Controlled bridge: rendered UI coverage, not physical microphone/OS acceptance.
// Fixture state is controlled; real native Notes, Dictionary and Models require separate acceptance.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(fileURLToPath(new URL('../../../..', import.meta.url)))
const { chromium } = createRequire(path.join(root, 'admin/package.json'))('playwright-core')
const base = path.join(root, 'native/dictation/ui')
const files = await Promise.all(['index.html', 'app.css', 'app.js', 'library.js', 'strings.json', 'phone.js']
  .map(name => readFile(path.join(base, name), 'utf8')))
const html = files[0].replace('__NESSIE_DICTATION_STYLE__', () => files[1])
  .replace('__NESSIE_DICTATION_SCRIPT__', () => files[2] + '\n' + files[3] + '\n' + files[5])
  .replace('__NESSIE_DICTATION_STRINGS__', () => files[4])
const output = process.env.DICTATION_EVIDENCE_DIR ?? path.join(homedir(), '.nessie/testing/local-dictation/native-redesign')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
const translations = JSON.parse(files[4])
const splitPalette = `:root {
  color-scheme: light; --nav-scheme: dark;
  --nav-surface: #102433; --nav-text: #fff; --nav-muted: #bfd1e2; --selected: #234861;
  --surface: #f3f8fc; --soft: #e7f0f8; --text: #102433; --muted: #415d72; --line: #d0ddea;
  --button: #24538a; --on-button: #fff; --accent: #24538a;
}`
const darkPalette = `:root {
  color-scheme: dark; --nav-scheme: dark;
  --nav-surface: #201436; --nav-text: #fff; --nav-muted: #dfccec; --selected: #442d61;
  --surface: #241a33; --soft: #302542; --text: #fff; --muted: #dfccec; --line: #563d70;
  --button: #8957b5; --on-button: #fff; --accent: #ad7fd7;
}`
try {
  for (const [width, locale, colorScheme] of [[1020, 'en-GB', 'light'], [620, 'en-GB', 'dark'], [390, 'de-DE', 'light']]) {
    const page = await browser.newPage({ viewport: { width, height: 740 }, locale, colorScheme, reducedMotion: 'reduce' })
    const errors = []
    const shot = name => width === 1020 ? page.screenshot({ path: path.join(output, name + '.png') }) : null
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      window.fixture = {
        status: { phase: 'missing', enabled: false, totalBytes: 731357568, downloadedBytes: 0 },
        settings: { systemWide: JSON.parse(localStorage.getItem('scope') ?? 'null'), shortcut: 'Control+Shift+Space', retainHistory: true, features: ['notes', 'dictionary', 'models', 'phone'], languages: ['en', 'cs'],
          phone: { enabled: false, running: false, error: null, port: null, advertised: false, fingerprint: null, pairing: false, devices: [] } },
        history: [], notes: [], dictionary: [],
        // Illustrative marks for layout only.
        models: [
          { id: 'english', grades: { en: 'A-' }, speed: 'fast', totalBytes: 731357568, downloadedBytes: 731357568, phase: 'ready', active: true },
          { id: 'european', grades: { en: 'A-', de: 'B+', cs: 'C+', fr: 'B+', es: 'A', it: 'A+', pl: 'B', nl: 'B', pt: 'A-', sv: 'B' },
            speed: 'medium', totalBytes: 1144290016, downloadedBytes: 0, phase: 'missing', recommended: true },
          { id: 'large', grades: { en: 'A-', de: 'A-', cs: 'C+' }, speed: 'slow', totalBytes: 1668741440, downloadedBytes: 0,
            minimumMemoryBytes: 17179869184, phase: 'unsupported' },
        ],
      }
      const listeners = new Map()
      window.fixtureUpdated = () => listeners.get('dictation-updated')?.({ payload: null })
      window.fixtureAppearance = css => {
        window.fixture.appearance = css
        return listeners.get('dictation-appearance')?.()
      }
      window.fixtureShortcut = () => listeners.get('dictation-shortcut')?.({ payload: 'Alt+Shift' })
      window.__TAURI__ = { event: { listen: async (name, listener) => {
        listeners.set(name, listener)
        return () => listeners.delete(name)
      } }, core: { invoke: async (_, { action, ...args }) => {
        const f = window.fixture, payload = args.payload ?? {}
        if (action === 'systemWide') {
          if (f.failScope && args.enabled) { f.settings.shortcutConflict = true; throw Error('shortcut_conflict') }
          f.settings.systemWide = args.enabled
          f.settings.shortcutConflict = false
          localStorage.setItem('scope', JSON.stringify(args.enabled))
        }
        if (action === 'accessibilitySettings') f.accessibilityOpened = true
        if (action === 'note') {
          await new Promise(resolve => setTimeout(resolve, f.noteDelay ?? 200))
          return structuredClone(f.fullNotes[payload.id])
        }
        if (action === 'appearance') return f.appearance ?? document.getElementById('appearance')?.textContent ?? ''
        if (action in f) return structuredClone(f[action])
        await new Promise(resolve => setTimeout(resolve, 120))
        if (action === 'download') { f.status.phase = 'downloading'; f.status.downloadedBytes = 255975149 }
        if (action === 'shortcut') {
          if (args.shortcut === 'Control+Alt+X') throw Error('shortcut')
          f.settings.shortcut = args.shortcut
        }
        if (action === 'enable') f.status.enabled = args.enabled
        if (action === 'retainHistory') f.settings.retainHistory = args.enabled
        if (action === 'clearHistory') f.history = []
        if (action === 'record') { f.settings.recording = !f.settings.recording; f.recordCalls = (f.recordCalls ?? 0) + 1 }
        if (action === 'cancel') f.settings.recording = false
        if (action === 'service') f.status.serviceUrl = args.enabled ? 'http://127.0.0.1:17861/v1/audio/transcriptions' : null
        if (action === 'token') return { token: 'fixture-key-not-a-credential' }
        if (action === 'serviceKey') f.keyRenewed = true
        const phone = f.settings.phone
        if (action === 'phoneKeyboard') Object.assign(phone, { enabled: args.enabled, running: args.enabled, advertised: args.enabled,
          port: args.enabled ? 17862 : null, fingerprint: args.enabled ? '3F2A 91C4 0B7E D5A8' : null })
        if (action === 'phonePair') {
          phone.pairing = true
          // A fixed illustrative pattern, not a scannable code.
          const path = Array.from({ length: 21 * 21 }, (_, i) => (i * 7 + (i % 21)) % 3 ? '' : `M${i % 21} ${Math.floor(i / 21)}h1v1h-1z`).join('')
          return { code: '482913', qr: { size: 21, path }, fingerprint: '3F2A 91C4 0B7E D5A8', host: '192.168.1.20', port: 17862, expiresIn: 120 }
        }
        if (action === 'phonePairCancel') phone.pairing = false
        if (action === 'phoneRemove') phone.devices = phone.devices.filter(row => row.id !== payload.id)
        if (action === 'copy') {
          if (f.failCopy) throw Error('clipboard')
          f.copied = args.text
        }
        if (action === 'noteStart') f.settings.note = { seconds: 0, text: '' }
        if (action === 'noteStop') {
          f.settings.note = null
          f.notes = [{ id: 1, createdAt: 1794564600, title: '', durationSeconds: 754, preview: 'First, the download page still shows the old size.' }]
          f.fullNotes = { 1: { ...f.notes[0], text: 'First, the download page still shows the old size.\n\nSecond, the shortcut settings need another pass.' } }
        }
        if (action === 'noteSave') { f.notes[0].title = payload.title; f.fullNotes[1].title = payload.title }
        if (action === 'noteRemove') f.notes = []
        if (action === 'dictionarySave') {
          if (f.dictionary.some(row => row.word === payload.word && row.id !== payload.id)) throw Error('duplicate')
          f.dictionary = [{ id: payload.id ?? f.dictionary.length + 1, word: payload.word, heardAs: payload.heardAs },
            ...f.dictionary.filter(row => row.id !== payload.id)]
        }
        if (action === 'dictionaryRemove') f.dictionary = f.dictionary.filter(row => row.id !== payload.id)
        if (action === 'languages') f.settings.languages = payload.languages
        if (action === 'modelDownload') Object.assign(f.models.find(row => row.id === payload.id), { phase: 'downloading', downloadedBytes: 400000000 })
        return {}
      } } }
    })
    await page.route('http://dictation.fixture/**', route => {
      const palette = new URL(route.request().url()).searchParams.has('surface') ? splitPalette : ''
      return route.fulfill({ contentType: 'text/html', body: html.replace('__NESSIE_DICTATION_APPEARANCE__', palette) })
    })
    await page.goto('http://dictation.fixture/')
    const t = translations[locale.startsWith('de') ? 'de' : 'en']
    await page.locator('#scopeCard').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#download').isVisible(), false)
    await shot('native-first-use-fixture')
    await page.evaluate(palette => window.fixtureAppearance(palette), splitPalette)
    assert.equal(await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(16, 36, 51)')
    assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(243, 248, 252)')
    assert.equal(await page.locator('#scopeEnable').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(36, 83, 138)')
    await shot('native-themed-first-use-fixture')
    await page.evaluate(palette => window.fixtureAppearance(palette), darkPalette)
    assert.equal(await page.locator('html').evaluate(node => getComputedStyle(node).colorScheme), 'dark')
    assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(36, 26, 51)')
    await page.evaluate(() => window.fixtureAppearance(''))
    await page.evaluate(() => { window.fixture.failScope = true })
    await page.locator('#scopeEnable').click()
    await page.locator('#error').filter({ hasText: t[28] }).waitFor()
    assert.equal(await page.evaluate(() => window.fixture.settings.systemWide), null)
    await page.locator('#scopeShortcutChange').waitFor({ state: 'visible' })
    await page.locator('#scopeNessie').click()
    await page.locator('#scopeCard').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.fixture.settings.systemWide), false)
    assert.equal(await page.evaluate(() => window.fixture.recordCalls ?? 0), 0)
    await page.reload()
    await page.locator('#download').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#scopeCard').isVisible(), false)
    await page.locator('#settingsNav').click()
    await page.evaluate(() => { window.fixture.settings.accessibility = false; window.fixtureUpdated() })
    await page.locator('#systemWide').check()
    await page.locator('#accessibilityNotice').waitFor({ state: 'visible' })
    await page.locator('#accessibilitySettings').click()
    await page.waitForFunction(() => window.fixture.accessibilityOpened)
    await page.locator('#homeNav').click()
    await page.locator('#homePermissions #accessibilityNotice').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => window.fixture.recordCalls ?? 0), 0)
    await shot('native-accessibility-fixture')
    await page.evaluate(() => { window.fixture.settings.accessibility = true; window.fixtureUpdated() })
    await page.locator('#accessibilityNotice').waitFor({ state: 'hidden' })
    await page.locator('#download').click()
    await page.waitForFunction(() => document.querySelector('#progress').value === 35)
    assert.equal(await page.locator('#historySection').isVisible(), false)
    await shot('native-setup-fixture')
    await page.locator('#settingsNav').click()
    await page.evaluate(() => { window.fixture.status.downloadedBytes = 548518176; window.fixtureUpdated() })
    await page.locator('#homeNav').click()
    await page.waitForFunction(() => document.querySelector('#progress').value === 75)
    await page.evaluate(() => {
      window.fixture.status.phase = 'ready'; window.fixture.status.enabled = true
      window.fixture.history = [
        { id: 3, createdAt: 1794564600, text: 'Let’s move the design review to Thursday morning. I’ll send the updated screens before then.' },
        { id: 2, createdAt: 1794558300, text: 'A few things for tomorrow:\n\nCheck the delivery time, finish the proposal, and send Maya the notes from our call.' },
        { id: 1, createdAt: 1794477600, text: 'Thanks for the feedback. I’ve updated the layout and kept the settings in their own tab.' },
      ]
      window.fixtureUpdated()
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
    await shot('native-home-fixture')
    await page.locator('#record').click()
    await page.locator('#liveView').waitFor({ state: 'visible' })
    await page.locator('#cancel').click()
    await page.locator('#idleView').waitFor({ state: 'visible' })
    await page.locator('#search').fill('proposal')
    await page.waitForFunction(() => document.querySelectorAll('.transcript').length === 1)
    await page.locator('.transcript').click()
    await page.locator('#toast').waitFor({ state: 'visible' })
    await page.locator('.transcript.copied').waitFor()
    await page.locator('#toast').waitFor({ state: 'hidden', timeout: 4000 })
    await page.evaluate(() => { window.fixture.failCopy = true })
    await page.locator('.transcript').click()
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#toast').isVisible(), false)
    await page.evaluate(() => { window.fixture.failCopy = false })
    await page.locator('#search').fill('')

    // The shortcut is pressed, not typed: a refused chord keeps recording, a good one saves at once.
    await page.locator('#editShortcut').click()
    await page.locator('#shortcut').waitFor({ state: 'visible' })
    await page.keyboard.press('Shift+KeyD')
    assert.equal(await page.evaluate(() => window.fixture.settings.shortcut), 'Control+Shift+Space')
    await page.keyboard.press('Control+Alt+KeyX')
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#error').textContent(), t[28])
    await page.locator('#shortcut').focus()
    await page.keyboard.press('Control+Shift+KeyD')
    await page.locator('#shortcutChange').waitFor({ state: 'visible' })
    await page.locator('#error').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.fixture.settings.shortcut), 'Control+Shift+D')
    // Keys read the way the platform prints them.
    assert.equal(await page.locator('#shortcutShown').textContent(), process.platform === 'darwin' ? '⌃⇧D' : 'CtrlShiftD')
    await page.locator('#shortcutChange').click()
    await page.keyboard.press('Escape')
    await page.locator('#shortcutChange').waitFor({ state: 'visible' })
    await shot('native-settings-fixture')
    await page.locator('#shortcutChange').click()
    await page.locator('#shortcut').waitFor({ state: 'visible' })
    await page.locator('#shortcut').focus()
    await page.keyboard.press('Alt+Shift')
    await page.locator('#shortcutChange').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => window.fixture.settings.shortcut), 'Alt+Shift')
    await page.locator('#shortcutChange').click()
    await page.locator('#shortcut').waitFor({ state: 'visible' })
    await page.evaluate(() => window.fixtureShortcut())
    await page.locator('#shortcutChange').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => window.fixture.settings.shortcut), 'Alt+Shift')
    // Native persistence of the chord is exercised separately on each desktop OS.
    await page.locator('#shortcutChange').click()
    await page.locator('#shortcut').waitFor({ state: 'visible' })
    await page.locator('#shortcut').focus()
    await page.keyboard.press('Shift+Alt')
    await page.locator('#shortcutChange').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => window.fixture.settings.shortcut), 'Alt+Shift')

    await page.locator('#modelsTab').click()
    await page.locator('.model-row').first().waitFor()
    assert.deepEqual(await page.locator('.model-row').first().locator('.grade').allTextContents(), ['ENA-', 'CS—'])
    await shot('native-models-fixture')
    await page.locator('#languageAdd').selectOption('de')
    await page.waitForFunction(() => document.querySelectorAll('#languages .chip').length === 3)
    await page.locator('#languages .chip').first().click()
    await page.waitForFunction(() => window.fixture.settings.languages.join() === 'cs,de')
    await page.locator('.model-row button', { hasText: t[131] }).click()
    await page.locator('.model-row progress').waitFor()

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
    await page.locator('#copyToken').click()
    await page.waitForFunction(() => window.fixture.copied === 'fixture-key-not-a-credential')
    await page.locator('#serviceKey').click()
    await page.waitForFunction(() => window.fixture.keyRenewed === true)
    assert.equal(await page.locator('#token').textContent(), '')
    await shot('native-other-apps-fixture')

    // Phone as keyboard: turn on, pair with the code, see the phone, remove it.
    await page.locator('#phoneTab').click()
    assert.equal(await page.locator('#phoneOn').isVisible(), false)
    await page.locator('#phoneEnabled').check()
    await page.locator('#phonePair').waitFor({ state: 'visible' })
    await page.locator('#phonePair').click()
    await page.locator('#pairing').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#pairingCode').textContent(), '482 913')
    assert.equal(await page.locator('#pairingFingerprint').textContent(), '3F2A 91C4 0B7E D5A8')
    assert.equal(await page.locator('#pairingQr path').count(), 1)
    // Icon strokes would merge the modules into a block no camera can read.
    assert.equal(await page.locator('#pairingQr path').evaluate(node => getComputedStyle(node).stroke), 'none')
    await shot('native-phone-pairing-fixture')
    await page.evaluate(() => {
      Object.assign(window.fixture.settings.phone, { pairing: false, devices: [{ id: 1, createdAt: 1794564600, name: 'Ondrej’s iPhone' }] })
      window.fixtureUpdated()
    })
    await page.locator('#pairing').waitFor({ state: 'hidden' })
    await page.getByText('Ondrej’s iPhone', { exact: true }).waitFor()
    await page.locator('#toast').waitFor({ state: 'visible' })
    await page.locator('#phoneDevices button').click()
    await page.locator('#deleteConfirm').click()
    await page.waitForFunction(() => window.fixture.settings.phone.devices.length === 0)
    await page.locator('#phoneNoDevices').waitFor({ state: 'visible' })
    await page.locator('#phonePair').click()
    await page.locator('#pairing').waitFor({ state: 'visible' })
    await page.locator('#generalTab').click()
    await page.waitForFunction(() => window.fixture.settings.phone.pairing === false)
    assert.equal(await page.locator('#token').textContent(), '')

    // Notes: record, stop, open, rename, delete.
    await page.locator('#notesNav').click()
    await page.getByText(t[93], { exact: true }).waitFor()
    await page.locator('#noteStart').click()
    await page.locator('#noteLive').waitFor({ state: 'visible' })
    await page.evaluate(() => {
      window.fixture.settings.note = { seconds: 754, text: 'First, the download page still shows the old size.' }
      window.fixtureUpdated()
    })
    await page.waitForFunction(() => document.querySelector('#noteClock').textContent.startsWith('12:3'))
    await shot('native-note-recording-fixture')
    await page.locator('#homeNav').click()
    assert.equal(await page.locator('#record').isDisabled(), true)
    await page.locator('#notesNav').click()
    await page.locator('#noteStop').click()
    await page.evaluate(() => { window.fixture.noteDelay = 500 })
    await page.locator('.note-row').click()
    assert.equal(await page.locator('#noteTitle').isDisabled(), true)
    // Filling immediately waits for the note to load; an arriving read must not erase typing.
    await page.locator('#noteTitle').fill('Weekly sync')
    await page.locator('#noteTitle').press('Enter')
    await page.waitForFunction(() => window.fixture.notes[0].title === 'Weekly sync')
    await shot('native-note-fixture')
    await page.locator('#noteDelete').click()
    await page.locator('#deleteConfirm').click()
    await page.getByText(t[93], { exact: true }).waitFor()

    // Dictionary: add, refuse a duplicate, edit, remove.
    await page.locator('#dictionaryNav').click()
    await page.getByText(t[115], { exact: true }).waitFor()
    await page.locator('#word').fill('Nessie')
    await page.locator('#heardAs').fill('nessy, nesi')
    await page.locator('#wordSave').click()
    await page.locator('.word-row').waitFor()
    await page.locator('#word').fill('Kubernetes')
    await page.locator('#word').press('Enter')
    await page.waitForFunction(() => document.querySelectorAll('.word-row').length === 2)
    await page.locator('#word').fill('Nessie')
    await page.locator('#wordSave').click()
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#error').textContent(), t[120])
    await shot('native-dictionary-fixture')
    await page.locator('.word-row .icon-button').first().click()
    assert.equal(await page.locator('#word').inputValue(), 'Kubernetes')
    await page.locator('#wordCancel').click()
    await page.locator('.word-row .icon-button.danger').first().click()
    await page.waitForFunction(() => document.querySelectorAll('.word-row').length === 1)

    await page.locator('#settingsNav').click()
    await page.locator('#enabled').uncheck()
    await page.locator('#homeNav').click()
    await page.locator('#turnOn').waitFor({ state: 'visible' })
    assert.equal(await page.locator('#record').isVisible(), false)
    await page.locator('#turnOn').click()
    await page.locator('#record').waitFor({ state: 'visible' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.setViewportSize({ width: 290, height: 60 })
    await page.goto('http://dictation.fixture/?surface=bar')
    assert.equal(await page.locator('#recordingBar').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(16, 36, 51)')
    await page.evaluate(palette => window.fixtureAppearance(palette), darkPalette)
    assert.equal(await page.locator('#recordingBar').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(32, 20, 54)')
    assert.equal(await page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
    await page.evaluate(() => window.fixtureAppearance(''))
    assert.equal(await page.locator('#recordingBar').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(32, 33, 30)')
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Native UI fixture passed: setup, dictation, history, pressed shortcut, model grades and languages, notes, dictionary, sharing key and narrow layout.')
} finally { await browser.close() }
