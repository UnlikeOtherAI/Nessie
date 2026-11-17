import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

const root = resolve(import.meta.dirname, '../../..')
const output = resolve(process.env.CRM_RECOVERY_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/crm-recovery'))
const origin = `http://127.0.0.1:${Number(process.env.CRM_RECOVERY_DOCS_PORT ?? 58382)}`
const before = process.env.CRM_RECOVERY_BEFORE === '1'
const server = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', new URL(origin).port, '--strictPort'], {
  cwd: resolve(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
server.stdout.on('data', chunk => { log += chunk })
server.stderr.on('data', chunk => { log += chunk })
let browser
let activePage
const evidence = []
const errors = []
try {
  let ready = false
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (server.exitCode !== null) throw new Error(log)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
      if (ready) break
    } catch { /* Wait for this checkout's strict-port server. */ }
    await new Promise(done => setTimeout(done, 250))
  }
  assert.ok(ready, `Website did not start: ${log}`)
  await mkdir(output, { recursive: true })
  browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: 'light', locale: 'en-GB' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false }))
      localStorage.setItem('nessie.web.locale', 'en-gb')
    })
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.fulfill({ status: 200, json: { data: { teams: [] } } }))
    const page = await context.newPage()
    activePage = page
    page.on('pageerror', error => errors.push(String(error)))
    for (const [topic, anchor] of [['crm', 'tidy-records'], ['outreach', 'outbox']]) {
      for (const prefix of ['', '/de']) {
        const segments = prefix ? JSON.parse(await readFile(
          resolve(root, `web/src/i18n/locales/${prefix.slice(1)}/routes.json`), 'utf8')) : {}
        const path = ['docs', topic].map(segment => segments[segment] ?? segment).join('/')
        await page.goto(`${origin}${prefix}/${path}`, { timeout: 120_000 })
        const heading = page.locator(`#${anchor}`)
        await heading.waitFor()
        await page.evaluate(() => document.fonts.ready)
        assert.match(await page.locator('.n-lang-trigger').first().getAttribute('aria-label'),
          prefix ? /Deutsch/ : /English \(UK\)/)
        const text = await heading.evaluate(node => {
          let text = ''
          for (let next = node.nextElementSibling; next && next.tagName !== 'H2'; next = next.nextElementSibling)
            text += next.textContent
          return text
        })
        assert.ok(text.includes(topic === 'crm' ? 'Fields' : 'Review in the Outbox'))
        if (!before) assert.ok(text.includes(topic === 'crm' ? 'Check record' : 'On request'))
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        if (!prefix) {
          const clip = await heading.evaluate(node => {
            let bottom = node.getBoundingClientRect().bottom + scrollY
            for (let next = node.nextElementSibling; next && next.tagName !== 'H2'; next = next.nextElementSibling)
              bottom = next.getBoundingClientRect().bottom + scrollY
            const top = node.getBoundingClientRect().top + scrollY
            return { x: 0, y: Math.max(0, top - 16), width: innerWidth, height: bottom - top + 32 }
          })
          await page.screenshot({ path: resolve(output, `${before ? 'before' : 'after'}-${width}-docs-${topic}.png`),
            fullPage: true, clip })
        }
        evidence.push({ width, topic, prefix, url: page.url() })
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, 'docs-evidence.json'), JSON.stringify({
    revision: process.env.CRM_RECOVERY_REVISION, before, evidence,
  }, null, 2))
  console.log(JSON.stringify({ passed: true, docs: evidence.length, before }))
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    console.error(JSON.stringify({ url: activePage.url(), errors, body: await activePage.locator('body').innerText() }))
    await activePage.screenshot({ path: resolve(output, 'docs-failure.png'), fullPage: true })
  }
  throw error
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    if (process.platform === 'win32') {
      await new Promise(done => spawn('taskkill', ['/pid', String(server.pid), '/t', '/f'],
        { windowsHide: true, stdio: 'ignore' }).once('exit', done))
    } else server.kill('SIGTERM')
  }
}
