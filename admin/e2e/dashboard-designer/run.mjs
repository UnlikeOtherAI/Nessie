import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createDashboardFixture, dashboardPath, ids } from './fixtures.mjs'
import { installShell, nativeAction, nativeBack } from './shell.mjs'

const capture = process.argv.includes('--capture')

const selectTab = async (page, drawer, label) => {
  const tab = drawer.getByRole('tab', { name: label, exact: true })
  if (await tab.isVisible()) await tab.click()
  else {
    await drawer.locator('.tabbar-trigger').click()
    await page.getByRole('option', { name: label, exact: true }).click()
  }
}

const headerAction = async (page, id, label) => {
  const button = page.locator(`[data-page-header-action="${id}"]:visible`)
  if (await button.count()) await button.click()
  else {
    await page.getByRole('button', { name: 'More page actions', exact: true }).last().click()
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }
}

const waitUntil = async (condition, label) => {
  const deadline = Date.now() + 20_000
  while (!condition()) {
    assert.ok(Date.now() < deadline, label)
    await new Promise((done) => setTimeout(done, 50))
  }
}

/** Drags the first widget down by its handle: the end of the drag is what edit mode saves. */
const dragFirstWidget = async (page) => {
  const handle = page.locator('[data-testid="dashboard-scroll"]:visible .dashboard-widget-handle').first()
  const box = await handle.boundingBox()
  assert.ok(box, 'the widget handle is on screen')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 480, { steps: 16 })
  await page.mouse.up()
}

const output = resolve(process.env.NESSIE_DASHBOARD_EVIDENCE_DIR
  || resolve(homedir(), '.local/share/nessie/testing/dashboard-designer', new Date().toISOString().replaceAll(/[:.]/g, '-')))
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  if (capture) await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const [name, width, height, mode] of [
    ['desktop', 1680, 1000, 'column'], ['small-desktop', 1100, 820, 'overlay'],
    ['tablet', 820, 1180, 'overlay'], ['phone', 390, 844, 'page'],
    ['desktop-app', 1680, 1000, 'column'], ['ios', 390, 844, 'page'],
    ['android', 412, 915, 'page'], ['ipad', 1024, 1366, 'overlay'],
  ].filter(([name]) => !process.env.NESSIE_DASHBOARD_CASES
    || process.env.NESSIE_DASHBOARD_CASES.split(',').includes(name))) {
    const fixture = createDashboardFixture()
    const nativePhone = name === 'ios' || name === 'android'
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: mode === 'page' || name === 'tablet' || name === 'ipad' })
    await installShell(context, name)
    await context.addInitScript(() => localStorage.setItem('nessie.admin.token', 'dashboard-eval'))
    await context.route('**/api/**', fixture.respond)
    await context.routeWebSocket('**/api/activity*', fixture.connect)
    const page = await context.newPage()
    const errors = []
    const consoleErrors = []
    const interactions = []
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) interactions.push({ route: new URL(frame.url()).pathname })
    })
    await page.exposeFunction('recordDashboardInteraction', value => interactions.push(value))
    await page.addInitScript(() => {
      for (const type of ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend']) document.addEventListener(type, event => {
        const button = event.target.closest?.('button')
        if (!button?.closest('[data-message-id]')) return
        void window.recordDashboardInteraction({ type, trusted: event.isTrusted,
          button: button.getAttribute('aria-label') ?? button.getAttribute('title'),
          layer: button.closest('[data-phone-navigation-layer]')?.dataset.phoneNavigationLayer,
          message: button.closest('[data-message-id]')?.dataset.messageId })
      }, true)
      const prevent = Event.prototype.preventDefault
      Event.prototype.preventDefault = function () {
        if (this.target?.closest?.('button[aria-label="Reply in thread"]')) {
          void window.recordDashboardInteraction({ prevented: this.type, stack: new Error().stack })
        }
        return prevent.call(this)
      }
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    try {
      if (name === 'desktop' || name === 'phone') {
        await page.goto(`${ADMIN_URL}/projects/${ids.project}/dashboards`, { waitUntil: 'domcontentloaded' })
        const ask = page.getByTestId('project-dashboards').getByRole('button', { name: 'Ask Dashboard Designer', exact: true })
        fixture.failNextCreation()
        await ask.click()
        await page.getByTestId('project-dashboards').getByRole('alert').waitFor()
        await ask.click()
        await page.waitForURL((url) => url.pathname === `${dashboardPath}/designer`)
        assert.equal(fixture.creations.length, 1)
        assert.equal(fixture.creations[0].projectId, ids.project)
      }
      await page.goto(`${ADMIN_URL}${dashboardPath}`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Delivered tickets', { exact: true }).first().waitFor()
      await waitForStackSettled(page)
      const current = () => page.locator('[data-phone-navigation-layer="current"]')
      const surface = () => mode === 'page' ? current() : page
      const designerButton = page.getByRole('button', { name: 'Dashboard Designer', exact: true }).last()
      if (nativePhone) await nativeAction(page, 'dashboard-designer')
      else await designerButton.click()
      await waitForStackSettled(page)
      const drawer = surface().locator('[data-testid="workspace-drawer"]:visible').last()
      await drawer.getByText('Track our weekly deliveries here.', { exact: true }).waitFor()
      assert.equal(await drawer.getAttribute('data-mode'), mode, name)
      await drawer.getByText('The delivery overview is ready. We can update it together here.', { exact: true }).waitFor()
      const composer = drawer.locator('.mention-editor[role="textbox"]').last()
      await composer.fill('Uprav prosím týdenní přehled.')
      await composer.press('Enter')
      await page.waitForFunction(() => !document.querySelector('.mention-editor[role="textbox"]')?.textContent)
      assert.deepEqual(fixture.sent, ['Uprav prosím týdenní přehled.'])
      await composer.fill('Keep this dashboard draft')
      await selectTab(page, drawer, 'Triggers')
      await drawer.getByText('Weekly delivery review', { exact: true }).waitFor()
      await drawer.getByText('Review delivery evidence every Monday.', { exact: true }).waitFor()
      assert.equal(await drawer.getByTestId('agent-trigger-create').count(), 0)
      assert.ok(!fixture.requests.includes(`GET /api/agents/${ids.agent}/triggers`))
      // The drawer repeats nothing of the Designer's own page: its header opens that page.
      assert.equal(await drawer.getByTestId('channel-agent-panel').count(), 0)
      assert.equal(await drawer.getByRole('button', { name: 'Add my assistant', exact: true }).count(), 0)
      if (mode !== 'page') await drawer.locator('[data-page-header-action="agent-page"]:visible').waitFor()
      await selectTab(page, drawer, 'Messages')
      await composer.filter({ hasText: 'Keep this dashboard draft' }).waitFor()
      if (nativePhone) await nativeAction(page, 'chat-tool-browser')
      else await drawer.locator('[data-page-header-action="chat-tool-browser"]:visible').click()
      await page.waitForURL((url) => url.pathname === `${dashboardPath}/designer/tools/browser`)
      await waitForStackSettled(page)
      assert.equal(await drawer.getByRole('button', { name: 'Import selected Chrome sign-ins', exact: true }).count(), 0)
      if (nativePhone) await nativeBack(page, name)
      else await page.getByRole('button', { name: 'Back to conversation', exact: true }).last().click()
      await page.waitForURL((url) => url.pathname === `${dashboardPath}/designer`)
      await waitForStackSettled(page)
      await drawer.locator('.mention-editor').filter({ hasText: 'Keep this dashboard draft' }).waitFor()
      const rootMessage = drawer.locator(`[data-message-id="${ids.root}"]`)
      const touch = mode === 'page' || name === 'tablet' || name === 'ipad'
      if (touch) await rootMessage.tap()
      else await rootMessage.hover()
      const reply = rootMessage.getByRole('button', { name: 'Reply in thread', exact: true })
      if (touch) await reply.tap()
      else await reply.click()
      await page.waitForURL((url) => url.pathname === `${dashboardPath}/designer/replies/${ids.root}`, { timeout: 20_000 })
      await drawer.getByTestId('thread-panel-replies').getByText('Track our weekly deliveries here.', { exact: true }).waitFor()
      if (nativePhone) await nativeBack(page, name)
      else await page.goBack()
      await page.waitForURL((url) => url.pathname === `${dashboardPath}/designer`)
      await waitForStackSettled(page)
      await drawer.locator('.mention-editor').filter({ hasText: 'Keep this dashboard draft' }).waitFor()
      if (mode === 'column') {
        const separator = drawer.getByRole('separator')
        const before = (await drawer.boundingBox()).width
        await separator.focus()
        await separator.press('ArrowLeft')
        assert.ok((await drawer.boundingBox()).width > before, 'keyboard resize grows drawer')
        fixture.update()
        await page.getByText('Weekly throughput updated live', { exact: true }).waitFor()
        await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="dashboard-scroll"]')].some((node) => {
          const target = node.querySelector('[data-dashboard-widget-id$="000000000015"]')
          return node.scrollTop > 0 && target
            && target.getBoundingClientRect().bottom <= node.getBoundingClientRect().bottom + 1
        }))
      }
      if (capture) await page.screenshot({ path: resolve(output, `${name}-designer.png`) })
      if (nativePhone) await nativeBack(page, name)
      else await page.goBack()
      await waitForStackSettled(page)
      assert.equal(new URL(page.url()).pathname, dashboardPath)
      assert.equal(await surface().locator('[data-testid="workspace-drawer"]:visible').count(), 0)
      await page.goForward()
      await waitForStackSettled(page)
      await surface().locator('[data-testid="workspace-drawer"]:visible .mention-editor').filter({ hasText: 'Keep this dashboard draft' }).waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await surface().locator('[data-testid="workspace-drawer"]:visible .mention-editor').filter({ hasText: 'Keep this dashboard draft' }).waitFor()
      assert.ok(!fixture.requests.includes('POST /api/global-agents/dashboard-designer/home'))
      assert.deepEqual(errors, [], `${name}: browser errors`)
      if (name === 'phone') assert.equal(await current().getByTestId('workspace-drawer').count(), 1)
      fixture.deny()
      await page.getByText('Failed to load this dashboard.', { exact: false }).first().waitFor()
      assert.equal(await surface().locator('[data-testid="workspace-drawer"]:visible').count(), 0)
      console.log(`${name}: ${mode}, history, send, schedules, Browser/replies/Back, draft, Forward, reload and revocation passed`)
      if (name === 'desktop' || name === 'phone') {
        fixture.allow()
        await page.goto(`${ADMIN_URL}${dashboardPath}`, { waitUntil: 'domcontentloaded' })
        await page.getByText('Delivered tickets', { exact: true }).first().waitFor()
        await waitForStackSettled(page)
        await headerAction(page, 'dashboard-edit', 'Edit')
        // The arrangement saves at the end of each drag with the revision it read, and the one
        // status line says so; Done only leaves edit mode and seals the sitting's version.
        assert.equal(await page.getByRole('button', { name: 'Keep mine', exact: true }).count(), 0)
        const revisionBefore = fixture.revision()
        await dragFirstWidget(page)
        await waitUntil(() => fixture.layoutSaves.length === 1, 'the drag saved the arrangement')
        assert.equal(fixture.layoutSaves[0].ifMatch, String(revisionBefore), 'the save names the revision it read')
        await page.getByText('Saved', { exact: true }).filter({ visible: true }).first().waitFor()
        if (capture) await page.screenshot({ path: resolve(output, `${name}-layout-autosaved.png`) })
        await headerAction(page, 'dashboard-done', 'Done')
        await waitUntil(() => fixture.seals.length === 1, 'Done sealed the arrangement')
        assert.equal(fixture.layoutSaves.length, 1, 'Done saves nothing of its own')
        if (capture) await page.screenshot({ path: resolve(output, `${name}-layout-done.png`) })
        console.log(`${name}: a drag autosaved with If-Match and Done sealed it`)
        await headerAction(page, 'dashboard-edit', 'Edit')
        await headerAction(page, 'dashboard-delete', 'Delete dashboard')
        await page.getByTestId('confirm-dialog-cancel').click()
        assert.equal(fixture.deletions.length, 0)
        await headerAction(page, 'dashboard-delete', 'Delete dashboard')
        fixture.failNextDeletion()
        await page.getByTestId('confirm-dialog-confirm').click()
        await page.getByText('Could not delete the dashboard. Try again.', { exact: true }).waitFor()
        if (capture) await page.screenshot({ path: resolve(output, `${name}-delete-retry.png`) })
        await page.getByTestId('confirm-dialog-confirm').click()
        await page.waitForURL((url) => url.pathname === `/projects/${ids.project}/dashboards`)
        await page.getByTestId('project-dashboards-empty').waitFor()
        assert.deepEqual(fixture.deletions, [ids.dashboard])
        console.log(`${name}: dashboard deletion Cancel, failure, retry and return to empty list passed`)
      }
    } catch (error) {
      if (capture) await page.screenshot({ path: resolve(output, `${name}-failure.png`), fullPage: true })
      console.error('Dashboard route at failure:', name, page.url())
      console.error('Dashboard interactions:', JSON.stringify(interactions.slice(-20)))
      console.error('Browser errors:', errors)
      console.error('Browser console:', consoleErrors)
      console.error('Dashboard scroll state:', await page.locator('[data-testid="dashboard-scroll"]').evaluateAll((nodes) => nodes.map((node) => ({
        height: node.clientHeight, scrollHeight: node.scrollHeight, top: node.scrollTop,
        changed: node.querySelectorAll('.outline').length,
        widgets: [...node.querySelectorAll('[data-dashboard-widget-id]')].map((widget) => ({ id: widget.dataset.dashboardWidgetId, top: widget.getBoundingClientRect().top })),
      }))))
      throw error
    } finally { await context.close() }
  }
  console.log(capture ? `Dashboard evidence: ${output}; fixture dashboard ${ids.dashboard}`
    : 'Dashboard journey passed; screenshot capture disabled')
} finally {
  await browser?.close()
  await stopProcess(server)
}
