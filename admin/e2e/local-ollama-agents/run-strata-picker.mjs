import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { displayName, hostId, manifestDigest, modelName, sourceModelOption } from './source-model-option.mjs'

const output = process.env.STRATA_PICKER_EVIDENCE_DIR
const base = process.env.STRATA_PICKER_BASE_ROOT
assert.ok(output && base, 'Set STRATA_PICKER_EVIDENCE_DIR and STRATA_PICKER_BASE_ROOT outside the checkout')
await mkdir(output, { recursive: true })
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const sourceFiles = async (root, relative = 'admin/src') => {
  const files = {}
  for (const entry of await readdir(resolve(root, relative), { withFileTypes: true })) {
    const path = `${relative}/${entry.name}`
    if (entry.isDirectory()) Object.assign(files, await sourceFiles(root, path))
    else files[path] = hash(await readFile(resolve(root, path)))
  }
  return files
}
const adminSources = await sourceFiles(REPO_ROOT)
assert.deepEqual(adminSources, await sourceFiles(base), 'Before and After must use identical product UI bytes')
const before = await sourceModelOption(base)
const after = await sourceModelOption(REPO_ROOT)
assert.equal(before.option.displayName, modelName)
assert.equal(after.option.displayName, displayName)
assert.deepEqual({ ...before.option, displayName }, after.option,
  'The browser response changes only the friendly label')

const evidence = { baseRoot: base, sourceRoot: REPO_ROOT, before, after,
  adminSourceHashes: adminSources, results: [], screenshots: {}, status: 'failed',
  limits: 'Real source mapper with mocked database/authority dependencies and API client. '
    + 'No UOA, real prepare/PATCH, installed host, server recovery, provider or model request. '
    + 'AgentModelField and usePrepareLocalInferenceBinding are real; Designer Save orchestration is the existing fixture.' }
const serverLogs = []
const admin = await createServer({
  root: resolve(REPO_ROOT, 'admin'),
  configFile: resolve(REPO_ROOT, 'admin/vite.config.ts'),
  optimizeDeps: { entries: ['e2e/local-ollama-agents/index.html'] },
  resolve: { alias: {
    '@nessie/client-core': resolve(REPO_ROOT, 'packages/client-core/src/index.ts'),
    '@nessie/schemas': resolve(REPO_ROOT, 'packages/schemas/src/index.ts'),
    '@nessie/executor-protocol': resolve(REPO_ROOT, 'executor/packages/protocol/src'),
    '@unlikeotherai/billing-statement-protocol': resolve(REPO_ROOT, 'packages/billing-statement-protocol/src/index.ts'),
    '@nessie/screen-bar': resolve(REPO_ROOT, 'packages/screen-bar/src/index.ts'),
  } },
  server: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true },
  plugins: [{ name: 'strata-picker-evidence-log', configureServer(server) {
    for (const level of ['info', 'warn', 'error']) {
      const original = server.config.logger[level].bind(server.config.logger)
      server.config.logger[level] = (message, options) => {
        serverLogs.push({ level, message })
        original(message, options)
      }
    }
  } }],
})
let browser
try {
  await admin.listen()
  const health = await fetch(ADMIN_URL)
  assert.equal(health.status, 200)
  assert.ok((await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  evidence.browserVersion = browser.version()
  evidence.serverPid = process.pid
  for (const [device, viewport] of Object.entries({
    desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 },
  })) {
    for (const [revision, mapped] of Object.entries({ before, after })) {
      const context = await browser.newContext({ viewport, colorScheme: 'light', deviceScaleFactor: 1,
        hasTouch: device === 'phone' })
      const page = await context.newPage()
      page.setDefaultTimeout(20_000)
      page.setDefaultNavigationTimeout(120_000)
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.theme = 'daylight' })
      })
      const errors = []
      const result = { device, viewport, revision, query: 'Qwen', errors, calls: [], result: 'running' }
      evidence.results.push(result)
      page.on('pageerror', error => errors.push(String(error)))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      page.on('requestfailed', request => errors.push(`${request.url()}: ${request.failure()?.errorText}`))
      await page.route('**/*', route => {
        if (new URL(route.request().url()).origin === ADMIN_URL) return route.continue()
        errors.push(`Blocked unexpected network request: ${route.request().url()}`)
        return route.abort()
      })
      await page.route('**/__strata-model-option', route => route.fulfill({ json: mapped.option }))
      await page.goto(`${ADMIN_URL}/e2e/local-ollama-agents/index.html?strata-picker=1`)
      const designer = page.getByTestId('designer')
      await designer.getByRole('heading', { name: 'Agent Designer · Model' }).waitFor()
      const picker = designer.getByRole('combobox')
      await picker.click()
      await picker.press('ControlOrMeta+A')
      await picker.press('Backspace')
      await picker.pressSequentially('Qwen')
      assert.equal(await picker.inputValue(), 'Qwen')
      // The separate Link a plan doorway is also an ARIA option, not a model row.
      const modelOptions = page.locator('div[role="option"]')
      if (revision === 'before') {
        await page.getByText('No models match that search', { exact: true }).waitFor()
        assert.equal(await modelOptions.count(), 0)
      } else {
        await page.getByRole('option', { name: new RegExp('Strata · qwen3.8-flash-next') }).waitFor()
        assert.equal(await modelOptions.count(), 1)
        await page.getByText('OpenAI API', { exact: true }).waitFor()
      }
      await page.evaluate(() => document.fonts.ready)
      const file = `${device}-${revision}.png`
      await page.screenshot({ animations: 'disabled', path: resolve(output, file) })
      evidence.screenshots[file] = hash(await readFile(resolve(output, file)))
      let calls = []
      if (revision === 'before') {
        await picker.fill('')
        await modelOptions.getByText(modelName, { exact: true }).waitFor()
        assert.equal(await modelOptions.count(), 1,
          'Clearing the failed search reveals the opaque base option')
      } else {
        await modelOptions.click()
        assert.equal(await picker.inputValue(), `${displayName} (${modelName})`)
        await designer.getByRole('button', { name: 'Save agent', exact: true }).click()
        await designer.getByText('Saved on binding-openai', { exact: true }).waitFor()
        calls = await page.evaluate(() => window.localOllamaFixtureCalls)
        assert.deepEqual(calls.filter(call => call.path.endsWith('/local-inference/prepare')).map(call => call.body),
          [{ hostId, manifestDigest, modelName }])
        assert.deepEqual(calls.filter(call => call.method === 'PATCH'), [{ method: 'PATCH',
          path: '/api/v1/agents/agent-exact', body: { localInferenceBindingId: 'binding-openai' } }])
      }
      assert.deepEqual(errors, [], `${device}/${revision} browser errors`)
      Object.assign(result, { calls,
        result: revision === 'before' ? 'No matches; clearing recovers opaque option'
          : 'Friendly option selected and exact binding saved' })
      await context.close()
    }
  }
  evidence.status = 'passed'
} finally {
  await browser?.close()
  await admin.close()
  evidence.serverClosed = true
  evidence.serverLogs = serverLogs
  let listening = false
  try { await fetch(ADMIN_URL, { signal: AbortSignal.timeout(1500) }); listening = true } catch { /* stopped */ }
  evidence.serverStillListening = listening
  await writeFile(resolve(output, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  assert.equal(listening, false, 'Owned HMR server must stop')
}
console.log('Strata picker: base/final × desktop/phone passed; exact prepare/PATCH retained; server stopped.')
