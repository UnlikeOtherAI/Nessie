import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

const root = resolve(import.meta.dirname, '..', '..', '..')
const port = process.env.NESSIE_ADMIN_PORT ?? '5465'
const windows = process.platform === 'win32'
const server = spawn(windows ? (process.env.ComSpec ?? 'cmd.exe') : 'pnpm',
  windows ? ['/d', '/s', '/c', 'pnpm.cmd --filter @nessie/admin dev'] : ['--filter', '@nessie/admin', 'dev'], {
    cwd: root,
    detached: !windows,
    env: { ...process.env, NESSIE_API_PORT: '5464', NESSIE_ADMIN_PORT: port },
    stdio: 'ignore',
    windowsHide: true,
})
let browser
try {
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('Admin dev server stopped before becoming ready')
    try {
      const response = await fetch(`http://localhost:${port}/e2e/knowledge-html/index.html`)
      if (response.ok && (await response.text()).includes('fixture.tsx')) { ready = true; break }
    } catch { /* wait for Vite */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  if (!ready) throw new Error('Admin dev server did not become ready')
  browser = withShellBoot(await chromium.launch({
    headless: true,
    ...(process.platform === 'darwin' ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } : {}),
  }))
  const page = await browser.newPage({ viewport: { width: 1280, height: 665 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/knowledge-base/pages/**/download', (route) => {
    const css = route.request().url().includes('css-version')
    const image = route.request().url().includes('image-version')
    return route.fulfill({
      status: 200,
      contentType: css ? 'text/css' : image ? 'image/svg+xml' : 'text/html',
      body: css
        ? 'h1 { color: rgb(20, 100, 30); background-image: url("../logo.svg"); }'
        : image ? '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="green"/></svg>'
        : '<!DOCTYPE html><html><head><title>Report</title><link rel="stylesheet" href="assets/report.css"><script>parent.document.body.dataset.injected="yes"</script></head><body><h1>Report title</h1><p>Original text</p></body></html>',
    })
  })
  await mkdir('e2e/screenshots/knowledge-html', { recursive: true })
  await page.goto(`http://localhost:${port}/e2e/knowledge-html/index.html?baseline=1`, { waitUntil: 'domcontentloaded' })
  await page.locator('pre').waitFor()
  await page.screenshot({ path: 'e2e/screenshots/knowledge-html/before.png' })
  await page.goto(`http://localhost:${port}/e2e/knowledge-html/index.html`, { waitUntil: 'domcontentloaded' })
  const detail = page.frameLocator('[data-testid="html-file-detail"]')
  await detail.locator('h1').waitFor({ timeout: 30_000 })
  assert.equal(await detail.locator('h1').evaluate((node) => getComputedStyle(node).color), 'rgb(20, 100, 30)')
  assert.match(await detail.locator('h1').evaluate((node) => getComputedStyle(node).backgroundImage), /^url\("blob:/)
  assert.equal(await page.locator('body').getAttribute('data-injected'), null)
  await page.screenshot({ path: 'e2e/screenshots/knowledge-html/after.png' })
  await page.getByRole('button', { name: 'Preview HTML' }).click()
  await page.frameLocator('[data-testid="html-file-preview"]').locator('h1').waitFor()
  await page.screenshot({ path: 'e2e/screenshots/knowledge-html/preview.png' })
  await page.getByRole('dialog').getByRole('button', { name: /Close/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Edit HTML' }).click()
  await detail.locator('p').fill('Edited visually')
  await page.getByRole('button', { name: 'Save version' }).click()
  const saved = await page.getByTestId('saved-html').textContent()
  assert.match(saved, /assets\/report\.css/)
  assert.match(saved, /Edited visually/)
  await detail.locator('h1').waitFor()
  assert.deepEqual(errors, [])
  await page.screenshot({ path: 'e2e/screenshots/knowledge-html/edited.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'e2e/screenshots/knowledge-html/phone.png' })
  console.log('knowledge-html visual fixture: passed')
} finally {
  await browser?.close()
  if (server.exitCode === null && server.pid) {
    if (windows) {
      await new Promise((done) => spawn('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' }).once('exit', done))
    } else {
      try { process.kill(-server.pid, 'SIGTERM') } catch { server.kill('SIGTERM') }
    }
  }
}
