import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..', '..')
const port = Number(process.env.WEB_E2E_PORT ?? 5494)
const origin = `http://127.0.0.1:${port}`
const shots = process.env.TEAM_LINKS_SCREENSHOTS
if (!shots) throw new Error('Set TEAM_LINKS_SCREENSHOTS to an evidence directory.')
const captureBefore = process.env.TEAM_LINKS_CAPTURE_BEFORE === '1'
const teams = ['Design', 'Sales', 'Support', 'Engineering', 'Operations', 'Finance'].map((label, i) => ({
  label, orgName: i < 3 ? 'Acme' : 'Example', active: i === 0,
  href: `https://team-${i}.example.test/channels`,
  entryHref: `https://nessie.example.test/login?return=${encodeURIComponent(`https://team-${i}.example.test/channels`)}#nessie-entry=fixture-${i}`,
}))
const viewports = [
  { width: 1280, height: 900 },
  { width: 1440, height: 1600 },
  { width: 2560, height: 2160 },
  { width: 900, height: 1200 },
  { width: 390, height: 844 },
]
const server = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'),
  '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: resolve(root, 'web'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, VITE_NESSIE_API_ORIGIN: 'https://api.example.test' },
})
let serverLog = ''
server.stdout.on('data', (chunk) => { serverLog += chunk })
server.stderr.on('data', (chunk) => { serverLog += chunk })
let browser
const reports = []
try {
  let ready = false
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) throw new Error(serverLog)
    try {
      const response = await fetch(origin)
      ready = response.ok && (await response.text()).includes('/@vite/client')
      if (ready) break
    } catch { /* Wait for this worktree's Vite server. */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  assert.ok(ready, `Vite did not start: ${serverLog}`)
  await mkdir(shots, { recursive: true })
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
  for (const viewport of viewports) {
    const name = `${viewport.width}x${viewport.height}`
    const context = await browser.newContext({ viewport, hasTouch: viewport.width === 390,
      reducedMotion: 'reduce' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie-cookie-consent', JSON.stringify({ analytics: false }))
    })
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      if (url.pathname === '/api/auth/landing-teams') {
        return route.fulfill({ json: { data: { teams } } })
      }
      // This suite owns pointer/keyboard hit targets. The combined real-admin
      // journey separately proves account restoration beyond this entry link.
      const team = teams.find((item) => item.entryHref.split('#')[0] === url.href)
      if (team) return route.fulfill({ contentType: 'text/html', body: `<h1>Opened ${team.label}</h1>` })
      return route.fulfill({ status: 404, body: '' })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const loadHome = async () => {
      await page.goto(origin)
      await page.locator('.n-teams-entry').last().waitFor()
      await page.evaluate(() => document.fonts.ready)
    }
    await loadHome()
    await page.screenshot({ path: resolve(shots, `${name}-teams.png`), animations: 'disabled' })
    const blocked = []
    for (let i = 0; i < teams.length; i += 1) {
      const link = page.locator('.n-teams-entry').nth(i)
      await link.scrollIntoViewIfNeeded()
      const rect = await link.boundingBox()
      assert.ok(rect && rect.height >= 44 && rect.width >= 44)
      for (const x of [12, rect.width / 2, rect.width - 12]) {
        for (const y of [12, rect.height / 2, rect.height - 12]) {
          await page.mouse.move(rect.x + x, rect.y + y)
          const hit = await link.evaluate((element, point) => {
            const target = document.elementFromPoint(point.x, point.y)
            return { inside: element.contains(target), hovered: element.matches(':hover'),
              blocker: target?.className }
          }, { x: rect.x + x, y: rect.y + y })
          if (!hit.inside || !hit.hovered) blocked.push({ team: teams[i].label, x, y, ...hit })
        }
      }
    }
    const last = page.locator('.n-teams-entry').last()
    const lastRect = await last.boundingBox()
    await page.mouse.move(lastRect.x + lastRect.width / 2, lastRect.y + lastRect.height / 2)
    await page.screenshot({ path: resolve(shots, `${name}-last-card-hover.png`), animations: 'disabled' })
    await page.mouse.move(0, 0)
    await last.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    assert.ok(await last.evaluate((element) => element.matches(':focus-visible')))
    await page.screenshot({ path: resolve(shots, `${name}-last-card-keyboard.png`), animations: 'disabled' })
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Opened Finance' }).waitFor()
    if (!captureBefore) {
      for (let i = 0; i < teams.length; i += 1) {
        await loadHome()
        const link = page.locator('.n-teams-entry').nth(i)
        if (viewport.width === 390) await link.tap()
        else await link.click()
        await page.getByRole('heading', { name: `Opened ${teams[i].label}` }).waitFor()
        assert.equal(page.url(), teams[i].entryHref)
      }
    }
    reports.push({ viewport, blocked, navigation: captureBefore ? 'keyboard' : 'all cards and keyboard' })
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`${name}: ${blocked.length} blocked points`)
  }
  await writeFile(resolve(shots, 'results.json'), JSON.stringify(reports, null, 2))
  if (captureBefore) assert.ok(reports.some((report) => report.blocked.length > 0), 'Baseline must reproduce overlap')
  else assert.ok(reports.every((report) => report.blocked.length === 0), 'Every point on every card must receive input')
} finally {
  await browser?.close()
  server.kill()
}
