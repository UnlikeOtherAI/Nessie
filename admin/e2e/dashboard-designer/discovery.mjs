import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createDashboardFixture, ids } from './fixtures.mjs'

const server = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_SETUP_E2E_FIXTURE: '1' } })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const fixture = createDashboardFixture()
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'dashboard-eval')
      localStorage.setItem('nessie.theme.choice', 'nebula')
      localStorage.setItem('nessie.theme.applied', 'nebula')
    })
    const auditEntry = {
      id: 'audit-entry', actorId: ids.user, actorType: 'user', action: 'team.member_added',
      createdAt: '2026-11-12T09:00:00.000Z', channelId: null, ipAddress: null, metadata: null,
      outcome: 'success', projectId: ids.project, reason: null, requestId: 'audit-request',
      resourceId: ids.team, resourceType: 'team', teamId: ids.team, userAgent: null,
    }
    let added
    let failPreview = true
    await context.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/v1/workflows/audit-log/audit-entry') return route.fulfill({ json: { data: auditEntry } })
      if (path === '/api/v1/workflows/audit-log') return route.fulfill({ json: { data: [auditEntry] } })
      if (path === '/api/v1/workflows/audit-log/summary') {
        const groupBy = new URL(request.url()).searchParams.get('groupBy')
        return route.fulfill({ json: { data: { groupBy, entries: [{ count: 1,
          key: groupBy === 'actorId' ? ids.user : auditEntry.action }] } } })
      }
      if (path === '/api/v1/workflows/secrets'  || path === '/api/auth/sessions' || path.includes('/agent-access/credentials')) {
        return route.fulfill({ json: { data: [] } })
      }
      if (path === `/api/v1/integrations/dashboards/${ids.dashboard}` && failPreview) {
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
      }
      if (path === '/api/v1/integrations/dashboards') {
        let response
        await fixture.respond({ request: () => request, fulfill: value => { response = value } })
        if (request.method() === 'POST' && response.json?.data) {
          added = { ...response.json.data, id: '33333333-3333-4333-8333-000000000099',
            title: request.postDataJSON().title, widgets: [] }
          return route.fulfill({ json: { data: added } })
        }
        if (added && Array.isArray(response.json?.data)) response.json.data.push(added)
        return route.fulfill(response)
      }
      if (added && path === `/api/v1/integrations/dashboards/${added.id}`) return route.fulfill({ json: { data: added } })
      return fixture.respond(route)
    })
    await context.routeWebSocket('**/api/v1/messaging/activity*', fixture.connect)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const selectSecurity = async name => {
      const tab = page.getByRole('tab', { name, exact: true })
      if (await tab.isVisible()) return tab.click()
      await page.getByRole('button', { name: 'Security sections', exact: true }).click()
      await page.getByRole('option', { name, exact: true }).click()
    }
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/projects/${ids.project}/dashboards`, { waitUntil: 'domcontentloaded' })
    await page.getByPlaceholder('Search dashboards').waitFor()
    await page.getByText('Failed to load this dashboard.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Delivery overview', exact: true }).waitFor()
    failPreview = false
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    {
      const tile = page.getByRole('button', { name: 'Open Delivery overview', exact: true })
      await tile.waitFor()
      await page.getByText('Delivered tickets', { exact: true }).first().waitFor()
      if (width === 1280) {
        const collapse = page.getByRole('button', { name: 'Hide dashboards', exact: true })
        await collapse.click()
        await page.getByRole('button', { name: 'Show dashboards', exact: true }).click()
        await page.getByRole('link', { name: 'Delivery overview', exact: true }).waitFor()
      }
      await page.getByPlaceholder('Search dashboards').fill('absent')
      assert.equal(await page.locator('[data-dashboard="true"]').count(), 0)
      await page.getByPlaceholder('Search dashboards').fill('')
    }
    {
      await page.locator('[data-dashboard="true"] button').first().click()
      await page.getByTestId('dashboard-detail').waitFor()
      await page.goBack()
      await page.getByPlaceholder('Search dashboards').waitFor()
      await page.getByRole('button', { name: 'Blank dashboard', exact: true }).click()
      await page.getByTestId('dashboard-detail').waitFor()
      assert.ok(added, 'the normal create action reaches the API')
      if (width === 1280) await page.getByRole('link', { name: added.title, exact: true }).waitFor()
      await page.goBack()
      await page.locator('[data-dashboard="true"]').nth(1).waitFor()
      if (width === 1280) await page.getByRole('link', { name: added.title, exact: true }).waitFor()
    }
    await page.goto(`${ADMIN_URL}/admin/keys`, { waitUntil: 'domcontentloaded' })
    await page.waitForURL(url => url.pathname === '/admin/security')
    await page.getByRole('button', { name: 'Add a key', exact: true }).waitFor()
    {
      const tabs = page.getByRole('tablist', { name: 'Security sections', exact: true })
      if (await tabs.isVisible()) {
        assert.deepEqual(await tabs.getByRole('tab').allTextContents(),
          ['Access keys', 'Nessie MCP', 'Single sign-on', 'Audit log'])
      } else {
        await page.getByRole('button', { name: 'Security sections', exact: true }).click()
        const menu = page.getByRole('listbox', { name: 'Security sections', exact: true })
        await menu.waitFor()
        assert.deepEqual(await menu.getByRole('option').allTextContents(),
          ['Access keys', 'Nessie MCP', 'Single sign-on', 'Audit log'])
        await page.keyboard.press('Escape')
      }
    }
    {
      await selectSecurity('Nessie MCP')
      assert.equal(new URL(page.url()).searchParams.get('tab'), 'programs')
      await selectSecurity('Audit log')
      assert.equal(new URL(page.url()).searchParams.get('tab'), 'audit')
      await page.goto(`${ADMIN_URL}/admin/personal/keys?status=revoked`)
      await page.waitForURL(url => url.pathname === '/admin/personal/security')
      assert.equal(new URL(page.url()).searchParams.get('status'), 'revoked')
      await page.getByRole('tab', { name: /Revoked/ }).waitFor()
      await selectSecurity('Nessie MCP')
      await selectSecurity('Access keys')
      await page.getByRole('button', { name: 'Add a key', exact: true }).click()
      await page.getByRole('dialog').waitFor()
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    }
    for (const [linkName, filter, value, apiFilter] of [
      [/^Everything .* did$/, 'actor', ids.user, 'actorId'],
      [/^Every .* entry$/, 'action', auditEntry.action, 'action'],
    ]) {
      await page.goto(`${ADMIN_URL}/admin/security/audit/audit-entry`)
      const link = page.getByRole('link', { name: linkName })
      await link.waitFor()
      await Promise.all([
        page.waitForResponse(response => {
          const url = new URL(response.url())
          return url.pathname === '/api/v1/workflows/audit-log' && url.searchParams.get(apiFilter) === value
        }),
        link.click(),
      ])
      const destination = new URL(page.url())
      assert.equal(destination.searchParams.get('tab'), 'audit')
      assert.equal(destination.searchParams.get(filter), value)
      assert.equal(await page.getByRole('button', { name: 'Add a key', exact: true }).count(), 0)
    }
    let releaseComputer
    let accessReads = 0
    await context.route('**/api/v1/executors/loading-computer/access', async route => {
      accessReads += 1
      if (accessReads === 1) await new Promise(resolve => {
        releaseComputer = resolve
      })
      await route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Unavailable' } } })
    })
    await Promise.all([
      page.waitForRequest(request => request.url().endsWith('/loading-computer/access')),
      page.goto(`${ADMIN_URL}/admin/computers/loading-computer`),
    ])
    const computerLoading = page.getByRole('status', { name: 'Loading computer…', exact: true })
    await computerLoading.waitFor()
    assert.equal(await computerLoading.getAttribute('data-skeleton'), 'detail')
    assert.equal(await page.getByText('Loading computer…', { exact: true }).count(), 0)
    assert.ok(releaseComputer, 'the computer read is held while its skeleton is visible')
    releaseComputer()
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.waitFor()
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/loading-computer/access')),
      retry.click(),
    ])
    assert.ok(accessReads >= 2, 'error recovery still reaches the computer API')
    assert.deepEqual(errors, [], 'no uncaught browser errors')
    console.log(`Dashboard, Security and computer loading ${width}: passed`)
    await context.close()
  }
} finally {
  await browser?.close()
  await stopProcess(server)
}
