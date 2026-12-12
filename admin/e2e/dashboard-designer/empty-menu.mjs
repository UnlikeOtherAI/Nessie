import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createDashboardFixture, dashboardPath, ids } from './fixtures.mjs'

const baseline = process.env.DASHBOARD_MENU_BASELINE === '1'
const output = join(homedir(), '.nessie/testing/dashboard-empty-menu')
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_SETUP_E2E_FIXTURE: '1' } })
let browser
try {
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const fixture = createDashboardFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 },
      hasTouch: width === 390, locale: 'en-GB', reducedMotion: 'reduce' })
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'dashboard-menu-eval'))
    let created = false
    let readOnly = false
    let failCreation = true
    let releaseCreation
    await context.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (readOnly && path === '/api/auth/me') {
        let response
        await fixture.respond({ request: () => request, fulfill: value => { response = value } })
        response.json.data.user.roleIds = ['member']
        return route.fulfill(response)
      }
      if (readOnly && path === `/api/v1/tasks/projects/${ids.project}/members`) return route.fulfill({ json: { data: [] } })
      if (path === '/api/v1/integrations/dashboards') {
        if (request.method() !== 'POST' && !created) return route.fulfill({ json: { data: [] } })
        if (request.method() === 'POST') {
          assert.deepEqual(request.postDataJSON(), { projectId: ids.project, title: 'Untitled dashboard' })
          await new Promise(resolve => { releaseCreation = resolve })
          if (failCreation) {
            failCreation = false
            return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Please try again.' } } })
          }
          created = true
        }
      }
      return fixture.respond(route)
    })
    await context.routeWebSocket('**/api/v1/messaging/activity*', fixture.connect)
    await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204,
      headers: { 'access-control-allow-origin': '*' } }))
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
    page.on('response', response => { if (response.status() >= 500) console.error(response.status(), response.url()) })
    try {
      await page.goto(`${ADMIN_URL}${width === 390 ? '/projects' : `/projects/${ids.project}/dashboards`}`,
        { waitUntil: 'domcontentloaded' })
      await page.getByRole('link', { name: 'Delivery', exact: true }).waitFor()
      const expandProject = page.getByRole('button', { name: 'Expand Delivery sections', exact: true })
      if (await expandProject.isVisible()) await expandProject.click()
      const create = page.getByRole('button', { name: 'New dashboard', exact: true })
      const menu = page.locator('[data-sidebar-menu="projects"]:visible')
      await (baseline ? menu.getByText('No dashboards in this project yet', { exact: true }) : create).waitFor()
      await page.evaluate(() => document.fonts.ready)
      await menu.screenshot({ path: join(output, `${baseline ? 'before' : 'after'}-${width}.png`) })
      if (!baseline) {
        assert.equal(await menu.getByText('No dashboards in this project yet', { exact: true }).count(), 0)
        assert.equal(await create.locator('svg').count(), 1, 'the action has a plus icon')
        await Promise.all([
          page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/integrations/dashboards'),
          create.click(),
        ])
        await page.waitForFunction(() => [...document.querySelectorAll('button')]
          .some(button => button.textContent.trim() === 'New dashboard' && button.disabled))
        releaseCreation()
        await page.getByText('The service is temporarily unavailable. Try again in a moment.', { exact: true }).waitFor()
        await create.waitFor({ state: 'visible' })
        await page.waitForFunction(() => [...document.querySelectorAll('button')]
          .some(button => button.textContent.trim() === 'New dashboard' && !button.disabled))
        assert.equal(await page.getByText('The service is temporarily unavailable. Try again in a moment.',
          { exact: true }).count(), 1, 'the failure is shown once')
        await Promise.all([
          page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/integrations/dashboards'),
          create.click(),
        ])
        releaseCreation()
        await page.waitForURL(url => url.pathname === dashboardPath)
        await page.getByTestId('dashboard-detail').waitFor()
        assert.equal(fixture.creations.length, 1)
        await page.goBack()
        const expand = page.getByRole('button', { name: 'Expand Delivery sections', exact: true })
        if (await expand.isVisible()) await expand.click()
        await page.getByRole('link', { name: 'Delivery overview', exact: true }).waitFor()
        assert.equal(await create.count(), 0, 'the created dashboard replaces the empty action')
        created = false
        readOnly = true
        await page.reload({ waitUntil: 'domcontentloaded' })
        await menu.getByText('No dashboards in this project yet', { exact: true }).waitFor()
        assert.equal(await create.count(), 0, 'read-only viewers are not offered a create action')
        assert.deepEqual(errors, [], 'no uncaught browser errors')
      }
      console.log(`Dashboard empty menu ${baseline ? 'before' : 'after'} ${width}: passed`)
    } catch (error) {
      await page.screenshot({ path: join(output, `failure-${width}.png`) })
      console.error({ url: page.url(), errors, body: (await page.locator('body').innerText()).slice(0, 3500) })
      throw error
    } finally { await context.close() }
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
