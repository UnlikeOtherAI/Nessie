import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { makeMe, project } from './data.ts'

const parent = resolve(process.env.LIVE_ENTITLEMENTS_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie/testing/live-entitlements-delivery-20261015'))
await mkdir(parent, { recursive: true })
const output = await mkdtemp(resolve(parent, 'run-'))
console.log(`Evidence: ${output}`)
let role = 'owner', holdProjects = true, projectReads = 0, projectResponses = 0
const held = new Set(), unexpected = [], results = []
const json = (response, data, status = 200) => {
  if (response.destroyed) return
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(status < 400 ? { data } : { error: { message: 'Unexpected fixture request' } }))
}
const releaseProjects = () => {
  holdProjects = false
  for (const release of held) release()
  held.clear()
}
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://fixture').pathname
  if (path === '/api/auth/me' && request.method === 'GET') return json(response, makeMe(role))
  if (path === '/api/projects' && request.method === 'GET') {
    projectReads += 1
    if (holdProjects) await new Promise((done) => { held.add(done) })
    projectResponses += 1
    return json(response, role === 'owner' ? [project] : [])
  }
  unexpected.push({ method: request.method, path })
  return json(response, null, 404)
})
await assertFreshServersAvailable()
let admin, browser
try {
  await new Promise((done) => server.listen(API_PORT, '127.0.0.1', done))
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const health = await fetch(ADMIN_URL), html = await health.text()
  assert.equal(health.status, 200); assert(html.includes('@vite/client'))
  await writeFile(resolve(output, 'health.json'), JSON.stringify({ status: health.status, viteClient: true }))
  for (const width of [1280, 390]) {
    role = 'owner'; holdProjects = true; projectReads = 0; projectResponses = 0
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      reducedMotion: 'reduce', timezoneId: 'UTC' })
    let page
    const errors = []
    try {
      await context.addInitScript(() => {
        const token = 'local-entitlement-fixture'
        localStorage.setItem('nessie.admin.token', token)
        localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token, mode: 'imported' }))
      })
      page = await context.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(`${ADMIN_URL}/e2e/live-entitlements/index.html`, { waitUntil: 'domcontentloaded' })
      const visibleProject = page.getByText(project.name, { exact: true })
      const generation = page.getByRole('status', { name: 'Content generation', exact: true })
      await visibleProject.waitFor()
      await page.getByLabel('StrictMode effect passes', { exact: true }).getByText('2', { exact: true }).waitFor()
      await page.getByLabel('Project query', { exact: true }).getByText('refreshing', { exact: true }).waitFor()
      assert.equal(await visibleProject.isVisible(), true, 'restored content survives actual StrictMode effect replay')
      assert.equal(projectResponses, 0, 'StrictMode restored the project before any held HTTP read could respond')
      assert.equal(await page.getByRole('status', { name: 'Session state' }).innerText(), 'authenticated')
      const originalGeneration = await generation.innerText()
      await page.screenshot({ path: resolve(output, `${width}-strict-restoration.png`), fullPage: true })
      releaseProjects()
      await page.getByLabel('Project query', { exact: true }).getByText('settled', { exact: true }).waitFor()
      const originalReads = projectReads
      const refresh = page.getByRole('button', { name: 'Refresh permissions', exact: true })
      await refresh.click()
      await page.getByRole('status', { name: 'Completed refreshes' }).getByText('1', { exact: true }).waitFor()
      await page.waitForTimeout(150)
      assert.equal(await generation.innerText(), originalGeneration, 'unchanged entitlements retain their generation')
      assert.equal(projectReads, originalReads, 'unchanged permissions do not retire or refetch project content')
      assert.equal(await visibleProject.isVisible(), true)
      await page.screenshot({ path: resolve(output, `${width}-unchanged-permissions.png`), fullPage: true })
      role = 'member'
      await refresh.click()
      await page.getByLabel('Current role', { exact: true }).getByText('member', { exact: true }).waitFor()
      assert.equal(await visibleProject.count(), 0)
      assert.notEqual(await generation.innerText(), originalGeneration, 'role revocation retires actual content')
      assert.equal(await page.getByRole('status', { name: 'Session state' }).innerText(), 'authenticated')
      await page.waitForTimeout(1100)
      const persisted = await page.evaluate(() => Object.keys(localStorage)
        .filter((key) => key.includes('read-cache')).map((key) => localStorage.getItem(key)))
      assert.equal(persisted.some((raw) => raw?.includes(project.name)), false,
        'delayed cache persistence never saves revoked project content')
      assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
      await page.screenshot({ path: resolve(output, `${width}-revoked-permissions.png`), fullPage: true })
      results.push({ width, originalGeneration, revokedGeneration: await generation.innerText(),
        projectReads, persisted, errors })
      console.log(`PASS ${width}: StrictMode restoration, unchanged permissions and live revocation`)
    } catch (error) {
      await page?.screenshot({ path: resolve(output, `${width}-failure.png`), fullPage: true }).catch(() => {})
      await writeFile(resolve(output, `${width}-failure.json`), JSON.stringify({
        error: String(error), errors, unexpected, role, projectReads, projectResponses,
        body: await page?.locator('body').innerText().catch(() => null), serverOutput: admin.output(),
      }, null, 2))
      throw error
    } finally { releaseProjects(); await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`Live entitlement browser journey passed at both widths: ${output}`)
} finally {
  releaseProjects()
  try { await browser?.close() }
  finally {
    try { if (admin) await stopProcess(admin) }
    finally { await new Promise((done) => server.close(done)) }
  }
}
