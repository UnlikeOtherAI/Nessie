import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkDictationLaunchers } from './dictation-launcher.mjs'

const output = path.resolve(process.env.DICTATION_EVIDENCE_DIR ?? path.join(homedir(), '.nessie/testing/local-dictation'))
await assertFreshServersAvailable()
const server = await startAdmin({ reuseExisting: false, configFile: 'e2e/models-home/vite.config.ts' })
const browser = withShellBoot(await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
}))
try {
  await mkdir(output, { recursive: true })
  await checkDictationLaunchers(browser, ADMIN_URL, output)
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ['microphone'] })
    const page = await context.newPage()
    page.setDefaultTimeout(45_000)
    page.setDefaultNavigationTimeout(120_000)
    const capture = async (name, fullPage = false) => {
      if (process.env.DICTATION_CAPTURE === '0' || !['first-use', 'downloading', 'settings', 'sharing'].includes(name)) return
      // Visibility alone permits opacity-zero entrance frames. Wait for the
      // dialog and all its ancestors before Playwright settles animations.
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"]')].every((dialog) => {
        for (let node = dialog; node; node = node.parentElement) {
          if (Number(getComputedStyle(node).opacity) < 1) return false
        }
        return true
      }))
      await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage, animations: 'disabled' })
    }
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    // No real credentials or hosted service in this fixture.
    await page.route('**/api/voice/capability', (route) => route.fulfill({
      json: { data: { available: false } },
    }))
    const open = async (state, pageName = 'dictation') => page.goto(
      `${ADMIN_URL}/e2e/models-home/index.html?page=${pageName}&dictation=${state}&help=0&desktop=${width === 1280 ? 1 : 0}`,
    )
    if (width === 1280) {
      await page.addInitScript(() => {
        const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = (...args) => {
          document.documentElement.dataset.micStarted = '1'
          return getUserMedia(...args)
        }
      })
      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=ready&systemWide=ask&desktop=1&help=0`)
      await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.dictationOpened === '1')
      assert.equal(await page.evaluate(() => document.documentElement.dataset.micStarted), undefined)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.sampleCount), undefined)
      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=ready&systemWide=off&desktop=1&help=0`)
      await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
      await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.dataset.dictationOpened), undefined)
      await page.getByRole('button', { name: 'Cancel voice recording', exact: true }).click()
    }
    await open('missing')
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Download free model', exact: true }).waitFor()
    await capture('first-use')
    await dialog.getByRole('button', { name: 'Download free model', exact: true }).click()
    await page.getByText(/Downloading ·/u).waitFor()
    const before = await page.locator('progress').getAttribute('value')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await page.getByText(/Downloading ·/u).waitFor()
    assert.ok(Number(await page.locator('progress').getAttribute('value')) >= Number(before))
    await page.waitForFunction(() => {
      const progress = document.querySelector('progress')
      return progress && progress.value / progress.max >= 0.1
    })
    await capture('downloading')
    await page.getByText('English dictation is ready. It runs on this device, free, and your recording stays here. Press the microphone to start.', { exact: true }).waitFor()
    await capture('ready')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).waitFor()
    // Wait for actual synthetic AudioWorklet samples, not an arbitrary recording fixture.
    await page.waitForFunction(() => document.querySelector('[aria-label*="1 second"]'))
    await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Meet me tomorrow at ten.')
    assert.equal(await page.getByRole('textbox').inputValue(), 'Meet me tomorrow at ten.')
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=missing&serverAvailable=1&help=0&desktop=${width === 1280 ? 1 : 0}`)
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await dialog.getByRole('button', { name: 'Download free model', exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Use configured model', exact: true }).click()
    await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel voice recording', exact: true }).click()
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=ready&slowRecognition=1&help=0&desktop=${width === 1280 ? 1 : 0}`)
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[aria-label*="1 second"]'))
    await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).click()
    await page.getByRole('button', { name: 'Transcribing voice recording', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel voice recording', exact: true }).click()
    await page.waitForFunction(() => document.documentElement.dataset.transcriptionFinished === '1')
    assert.equal(await page.getByRole('textbox').inputValue(), '')
    assert.equal(await page.evaluate(() => document.documentElement.dataset.transcriptRetained), undefined)
    if (width === 1280 && process.env.DICTATION_LONG !== '0') {
      // A dictation keeps going past the old 55-second stop: segments are recognized
      // while recording, and Stop inserts their joined text with the tail once.
      const recordPast = async (minutes, seconds) => {
        await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
        await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).waitFor()
        await page.waitForFunction(
          (label) => document.querySelector(`[aria-label="${label}"]`),
          `Recording voice, ${minutes} min ${seconds} s`, { timeout: 90_000 },
        )
        await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).click()
      }
      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=ready&help=0&desktop=1`)
      await recordPast(1, 2)
      await page.waitForFunction(() => /Meet me tomorrow at ten\.$/u
        .test(document.querySelector('textarea')?.value ?? ''))
      const local = await page.getByRole('textbox').inputValue()
      const parts = Number(await page.evaluate(() => document.documentElement.dataset.segments))
      assert.ok(parts >= 2, `expected at least two closed segments, saw ${parts}`)
      assert.equal(local, `${Array.from({ length: parts }, (_, index) => `Part ${index + 1}.`).join(' ')} Meet me tomorrow at ten.`)
      // The final core session is admitted for the whole recording, not the last segment.
      assert.ok(Number(await page.evaluate(() => document.documentElement.dataset.sampleCount)) >= 62 * 16_000)

      await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=dictation&dictation=missing&serverAvailable=1&help=0&desktop=1`)
      await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
      await dialog.getByRole('button', { name: 'Use configured model', exact: true }).click()
      await page.getByRole('button', { name: 'Stop and transcribe voice recording', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Cancel voice recording', exact: true }).click()
      await recordPast(1, 2)
      await page.waitForFunction(() => /Cloud \d+\.$/u.test(document.querySelector('textarea')?.value ?? ''))
      const requests = Number(await page.evaluate(() => document.documentElement.dataset.cloudRequests))
      assert.ok(requests >= 3, `expected segment requests plus the tail, saw ${requests}`)
      assert.equal(await page.getByRole('textbox').inputValue(),
        Array.from({ length: requests }, (_, index) => `Cloud ${index + 1}.`).join(' '))
    }
    await open('unsupported')
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await page.getByText(/Local dictation needs a 64-bit device/u).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Download free model', exact: true }).count(), 0)
    await capture('unsupported')
    await open('failed')
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await dialog.getByRole('button', { name: 'Download free model', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    await capture('failed')
    await dialog.getByRole('button', { name: 'Try again', exact: true }).click()
    await page.getByText('English dictation is ready. It runs on this device, free, and your recording stays here. Press the microphone to start.', { exact: true }).waitFor()
    await open('ready', 'home')
    assert.equal(await page.getByRole('button', { name: 'Turn off local dictation', exact: true }).count(), 0)
    const selectTab = async (name) => {
      const tab = page.getByRole('tab', { name, exact: true })
      await tab.or(page.getByRole('button', { name: 'AI model settings', exact: true })).first().waitFor()
      if (await tab.isVisible()) await tab.click()
      else {
        await page.getByRole('button', { name: 'AI model settings', exact: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    const historyLength = await page.evaluate(() => history.length)
    await selectTab('Voice and audio')
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'audio')
    assert.equal(await page.evaluate(() => history.length), historyLength)
    await page.reload()
    await page.getByRole('button', { name: 'Turn off local dictation', exact: true }).waitFor()
    assert.equal(await page.getByText('Where models run', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Turn off local dictation', exact: true }).click()
    await page.getByText('Local dictation is turned off.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Turn on local dictation', exact: true }).click()
    await page.getByText('English dictation is ready. It runs on this device, free, and your recording stays here. Press the microphone to start.', { exact: true }).waitFor()
    await capture('settings', true)
    if (width === 1280) {
      // Sharing is a switch that saves when pressed; it starts on, as the native app does.
      const share = page.getByRole('switch', { name: 'Share with other apps', exact: true })
      await page.getByText('http://127.0.0.1:17861/v1/audio/transcriptions', { exact: true }).waitFor()
      assert.equal(await share.getAttribute('aria-checked'), 'true')
      await capture('sharing', true)
      await page.getByRole('button', { name: 'Show access key', exact: true }).click()
      await page.getByText('fixture-token-not-a-credential', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Make a new key', exact: true }).click()
      await page.getByText('New key made.', { exact: true }).waitFor()
      assert.equal(await page.getByText('fixture-token-not-a-credential', { exact: true }).count(), 0)
      await share.click()
      await page.getByRole('switch', { name: 'Share with other apps', exact: true, checked: false }).waitFor()
      assert.equal(await page.getByText('http://127.0.0.1:17861/v1/audio/transcriptions', { exact: true }).count(), 0)
      await share.click()
      await page.getByText('http://127.0.0.1:17861/v1/audio/transcriptions', { exact: true }).waitFor()
    }
    // Shortcuts are configured in the shared native window, from this doorway.
    assert.equal(await page.getByLabel('Shortcut to dictate from any app', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Open dictation and history', exact: true }).click()
    await page.waitForFunction(() => document.documentElement.dataset.dictationOpened === '1')
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=home&tab=audio&dictation=ready&nativeOpenError=1`
      + `&help=0&desktop=${width === 1280 ? 1 : 0}`)
    await page.getByRole('button', { name: 'Open dictation and history', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Could not open or read dictation settings.' }).waitFor()
    await page.getByRole('button', { name: 'Open dictation and history', exact: true }).click()
    await page.waitForFunction(() => document.documentElement.dataset.dictationOpened === '2')
    await page.getByRole('alert').waitFor({ state: 'hidden' })
    // The popup doorway opens the device tab; neither tab unmounting nor
    // organisation scope changes own the native download's lifetime.
    await open('missing')
    await page.getByRole('button', { name: 'Record voice message', exact: true }).click()
    await dialog.getByRole('button', { name: 'Download free model', exact: true }).click()
    await page.locator('progress').waitFor()
    await dialog.getByRole('button', { name: 'Dictation settings', exact: true }).click()
    assert.equal(new URL(page.url()).pathname, '/admin/models')
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'audio')
    await page.locator('progress').waitFor()
    const tabProgress = Number(await page.locator('progress').getAttribute('value'))
    await selectTab('Models')
    await page.locator('progress').waitFor({ state: 'hidden' })
    assert.equal(await page.locator('progress').count(), 0)
    await selectTab('Voice and audio')
    await page.locator('progress').waitFor()
    assert.ok(Number(await page.locator('progress').getAttribute('value')) >= tabProgress)
    await page.goto(`${ADMIN_URL}/e2e/models-home/index.html?page=home&tab=audio&help=0`)
    await page.getByText('Open Nessie’s native app on a supported device to download the free English model.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Download free model', exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('Dictation UI: setup, persistent progress, insertion, eligibility, sharing, shortcuts, native open recovery and deep links passed.')
} finally {
  await browser.close()
  await stopProcess(server)
}
