// Actual homepage before/after evidence, with only API answers supplied by the fixture.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from '../../admin/e2e/navigation/lib/browser.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = resolve(process.env.NESSIE_WEB_ENTRY_ROOT || root)
const before = process.env.NESSIE_WEB_ENTRY_REVISION === 'before'
const port = Number(process.env.WEB_E2E_PORT || 5481)
const origin = `http://127.0.0.1:${port}`
const output = resolve(process.env.NESSIE_WEB_ENTRY_EVIDENCE || resolve(root, 'tmp', 'web-entry-ui'))
const api = 'https://api.nessie.test'
const child = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: resolve(source, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VITE_NESSIE_API_ORIGIN: api },
})
let log = ''
child.stdout.on('data', data => { log += data })
child.stderr.on('data', data => { log += data })
const browser = await launchBrowser()
try {
  const deadline = Date.now() + 120_000
  while (true) {
    try {
      const reply = await fetch(origin)
      if (reply.ok && (await reply.text()).includes('@vite/client')) break
    } catch { /* wait for this fixture's server */ }
    if (Date.now() > deadline || child.exitCode !== null) throw Error(log || 'Website failed to start')
    await new Promise(done => setTimeout(done, 250))
  }
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 800 },
      locale: 'en-GB', reducedMotion: 'reduce' })
    let teams = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/auth/landing-teams') return route.fulfill({ json: { data: { teams } },
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } })
      if (url.origin !== origin && route.request().resourceType() === 'script') {
        return route.fulfill({ contentType: 'application/javascript', body: '' })
      }
      if (url.origin !== origin) return route.fulfill({ json: { data: {} },
        headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } })
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    for (const state of ['signed-out', 'signed-in', 'address-unavailable']) {
      teams = state === 'signed-out' ? [] : [
        { label: 'Design', orgName: 'Acme', active: true,
          href: before ? 'https://design.acme.nessie.works/channels' : 'https://acme.nessie.works/design/channels' },
        { label: 'Operations', orgName: 'Acme', active: false,
          href: state === 'address-unavailable' ? (before ? 'https://app.nessie.works/channels' : null)
            : before ? 'https://operations.acme.nessie.works/channels' : 'https://acme.nessie.works/operations/channels' },
      ]
      teams = teams.map((team, index) => ({ ...team, entryHref: team.href
        ? `https://nessie.works/login?return=${encodeURIComponent(team.href)}#nessie-entry=synthetic-entry-${index}` : null }))
      await page.goto(origin, { waitUntil: 'domcontentloaded' })
      await page.locator('header').waitFor()
      if (teams.length) await page.locator('.n-teams-entry').first().waitFor()
      await page.evaluate(() => document.fonts.ready)
      if (teams.length) {
        assert.equal(await page.locator('.n-teams-entry').first().getAttribute('href'), before ? teams[0].href : teams[0].entryHref)
        assert.equal(await page.locator('.n-teams-entry').nth(1).getAttribute('href'), before ? teams[1].href : teams[1].entryHref)
      }
      if (!before) assert.equal(await page.locator('a[href*="app.nessie.works"]').count(), 0)
      await page.screenshot({ path: resolve(output, `${state}-${width}.png`) })
    }
    await page.locator('#control').scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(output, `control-${width}.png`) })
    await page.goto(`${origin}/site-agents`)
    const setup = page.getByRole('link', { name: 'Set up a site agent', exact: true })
    await setup.waitFor()
    assert.equal(await setup.getAttribute('href'),
      `https://${before ? 'app.' : ''}nessie.works/admin/site-agents`)
    await page.evaluate(() => document.fonts.ready)
    const rejectCookies = page.getByRole('button', { name: /reject non-essential/i })
    if (await rejectCookies.isVisible()) await rejectCookies.click()
    await page.screenshot({ path: resolve(output, `site-agents-${width}.png`), fullPage: true })
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Homepage entry ${before ? 'before' : 'after'}: ${width}px passed.`)
  }
} finally {
  await browser.close()
  if (child.exitCode === null && child.pid) {
    if (process.platform === 'win32') {
      await new Promise(done => {
        const stop = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
        stop.once('exit', done)
      })
    } else child.kill('SIGTERM')
  }
}
