// Local-only: the two Nessie doorways render the same real connection control.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.CHATGPT_MODEL_SCREENSHOTS
const admin = await startAdmin({ reuseExisting: process.env.CHATGPT_MODEL_REUSE_SERVER === '1',
  env: { NESSIE_LOCAL_OLLAMA_AGENTS_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
const path = '/e2e/local-ollama-agents/index.html?chatgpt-model='
try {
  const health = await fetch(ADMIN_URL)
  assert.equal(health.status, 200)
  assert.ok((await health.text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    const pending = new Set()
    page.on('request', request => pending.add(request.url()))
    page.on('requestfinished', request => pending.delete(request.url()))
    page.on('requestfailed', request => pending.delete(request.url()))
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    for (const doorway of ['connections', 'computer']) {
      await page.goto(ADMIN_URL + path + doorway, { waitUntil: 'domcontentloaded' })
      await page.getByText('ChatGPT OR Main · Online', { exact: true }).waitFor({ timeout: 120_000 }).catch(async cause => {
        throw new Error('Connection fixture failed: ' + JSON.stringify({ errors, pending: [...pending].slice(0, 20),
          stage: await page.evaluate(() => window.chatgptFixtureStage) }) + '\n'
          + await page.locator('body').innerText() + '\n' + admin.output().slice(-3000), { cause })
      })
      await page.getByText('Study Mac', { exact: true }).waitFor()
      const model = page.getByLabel('Model', { exact: true })
      await model.waitFor()
      assert.deepEqual(await model.locator('option:not([disabled])').allTextContents(),
        ['GPT-6.1 Sol', 'GPT-6.1 Terra', 'GPT-6.1 Luna'])
      if (output && doorway === 'connections') {
        await mkdir(output, { recursive: true })
        await page.screenshot({ path: resolve(output, 'connection-model-' + width + '.png') })
      }
      const value = 'chatgpt:opaque-profile:gpt-6.1-terra/' + 'e'.repeat(64)
      await model.selectOption(value)
      await page.waitForFunction(() => window.localOllamaFixtureCalls.some(call => call.path.endsWith('/chatgpt-model')))
      await page.waitForFunction(() => document.querySelector('select')?.value.includes('terra'))
      const saved = await page.evaluate(() => window.localOllamaFixtureCalls.filter(call => call.path.endsWith('/chatgpt-model')))
      assert.deepEqual(saved[0].body, { expectedRevision: 0,
        modelName: 'chatgpt:opaque-profile:gpt-6.1-terra', manifestDigest: 'e'.repeat(64) })
      await page.reload()
      // The fixture resets at reload; persisted real state is checked by the PostgreSQL suite.
      await page.getByLabel('Model', { exact: true }).waitFor()
    }
    await page.goto(ADMIN_URL + path + 'connections&model-error=1', { waitUntil: 'domcontentloaded' })
    const model = page.getByLabel('Model', { exact: true })
    await model.selectOption('chatgpt:opaque-profile:gpt-6.1-luna/' + 'f'.repeat(64))
    const error = page.getByRole('alert')
    await error.filter({ hasText: 'Wait for tasks using this connection to finish, then choose the model again.' }).waitFor()
    assert.equal(await model.getAttribute('aria-invalid'), 'true')
    assert.ok((await model.getAttribute('aria-describedby')).length > 0)
    if (output) await page.screenshot({ path: resolve(output, 'connection-model-error-' + width + '.png') })
    await model.selectOption('chatgpt:opaque-profile:gpt-6.1-luna/' + 'f'.repeat(64))
    await error.waitFor({ state: 'hidden' })
    assert.equal(await model.inputValue(), 'chatgpt:opaque-profile:gpt-6.1-luna/' + 'f'.repeat(64))
    for (const scenario of ['connections&model-error=conflict', 'computer&model-error=changed',
      'computer&model-error=changed&fail-refresh']) {
      await page.goto(ADMIN_URL + path + scenario, { waitUntil: 'domcontentloaded' })
      await model.selectOption('chatgpt:opaque-profile:gpt-6.1-luna/' + 'f'.repeat(64))
      await page.waitForFunction(() => window.chatgptFixtureStage === 'refresh')
      await page.getByText('Saving model…', { exact: true }).waitFor()
      assert.equal(await model.isDisabled(), true)
      await page.getByRole('button', { name: 'Finish mock refresh' }).click()
      if (scenario.endsWith('&fail-refresh')) {
        const retry = page.getByRole('button', { name: 'Retry', exact: true })
        await retry.waitFor()
        assert.equal(await model.count(), 0)
        await retry.click()
        await model.waitFor()
      } else {
        await error.filter({ hasText: 'The connection or model list changed. Choose again from the updated list.' }).waitFor()
        assert.equal(await error.count(), 1)
      }
      assert.equal(await model.inputValue(), 'chatgpt:opaque-profile:gpt-6.1-sol/' + 'd'.repeat(64))
      assert.equal(await model.locator('option:not([disabled])').count(), scenario.startsWith('computer') ? 2 : 3)
      const revisions = () => page.evaluate(() => window.localOllamaFixtureCalls
        .filter(call => call.method === 'PUT').map(call => call.body.expectedRevision))
      assert.deepEqual(await revisions(), [0])
      await model.selectOption('chatgpt:opaque-profile:gpt-6.1-terra/' + 'e'.repeat(64))
      await page.waitForFunction(() => document.querySelector('select')?.value.includes('terra'))
      await error.waitFor({ state: 'hidden' })
      assert.deepEqual(await revisions(), [0, 3])
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await context.close()
  }
  for (const locale of ['en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultNavigationTimeout(120_000)
    await page.goto(ADMIN_URL + path + 'connections&locale=' + locale, { waitUntil: 'domcontentloaded' })
    const model = page.locator('select').first()
    await model.waitFor()
    assert.equal(await model.isEnabled(), true)
    assert.equal(await model.locator('option:not([disabled])').count(), 3)
    await model.selectOption('chatgpt:opaque-profile:gpt-6.1-terra/' + 'e'.repeat(64))
    await page.waitForFunction(() => document.querySelector('select')?.value.includes('terra'))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.doesNotMatch(await page.locator('body').innerText(), /localInference\./)
    await page.close()
  }
  process.stdout.write('Connection model: both doorways, desktop and phone; dynamic catalogue, save, refusal/retry, seven locales.\n')
} finally { await browser.close(); await stopProcess(admin) }
