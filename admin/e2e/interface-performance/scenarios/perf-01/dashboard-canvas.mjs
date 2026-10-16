import assert from 'node:assert/strict'
import { DashboardPresentationMessageMetadataSchema, DashboardWidgetProjectionSchema } from '@nessie/schemas'
import { createDashboardFixture, ids } from '../../../dashboard-designer/fixtures.mjs'
import { channels, installIdleActivitySocket } from '../perf-00/baseline-fixture.mjs'
import { go } from './startup.mjs'

const firstWidget = '33333333-3333-4333-8333-000000000010'
export const dashboardRoom = channels[0]
const action = async (page, id, label) => {
  const button = page.locator(`[data-page-header-action="${id}"]:visible`).last()
  if (await button.count()) await button.click()
  else {
    await page.getByRole('button', { name: 'More page actions', exact: true }).last().click()
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }
}

export const scenarios = [{
  id: 'perf-01-dashboard-canvas', ticket: 'PERF-01', fixtureMode: 'mock-http',
  description: 'Shared lazy dashboard canvas: scaled preview, workspace resize, retry and exact layout autosave',
  prepare: async ({ context }) => {
    const fixture = createDashboardFixture()
    fixture.projections = []
    fixture.refreshes = 0
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'dashboard-eval')
      localStorage.setItem('nessie.language', 'en-GB')
    })
    await installIdleActivitySocket(context)
    await context.route('**/api/**', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/announcements/banner') return route.fulfill({ json: { data: null } })
      if (url.pathname === `/api/threads/${dashboardRoom.defaultThreadId}/messages` && route.request().method() === 'GET') {
        return route.fulfill({ json: { data: [{ id: ids.root, threadId: dashboardRoom.defaultThreadId, role: 'assistant',
          agentId: ids.agent, userId: null, content: 'Dashboard ready: Delivery overview',
          createdAt: '2026-10-02T09:00:00.000Z', reactions: [], rootMessageId: null,
          metadata: DashboardPresentationMessageMetadataSchema.parse({
            dashboardPresentation: { dashboardId: ids.dashboard, schemaVersion: 1 },
          }) }], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      if (url.pathname.match(/\/api\/dashboard-widgets\/[^/]+\/data$/)) {
        fixture.projections.push({ compact: url.searchParams.get('compact') === 'true', path: url.pathname })
        if (url.pathname.includes(firstWidget) && !url.searchParams.has('compact') && !fixture.refreshes) {
          return route.fulfill({ json: { data: DashboardWidgetProjectionSchema.parse({
            widgetId: firstWidget, dashboardId: ids.dashboard, projectId: ids.project,
            schemaVersion: 1, kind: 'stat', state: 'error', errorCode: 'SYNTHETIC_REFRESH_REQUIRED',
          }) } })
        }
      }
      if (url.pathname.endsWith('/refresh') && url.pathname.includes(firstWidget)) {
        fixture.refreshes += 1
        return route.fulfill({ json: { data: { enqueued: true } } })
      }
      return fixture.respond(route)
    })
    return fixture
  },
  run: async ({ page, baseURL, fixture, viewport }) => {
    // The dashboard's dedicated designer channel canonicalizes to its full
    // project route. Exercise a presentation in an ordinary conversation.
    await go(page, baseURL, `/channels/${dashboardRoom.id}`)
    const preview = page.getByTestId('dashboard-presentation-preview').filter({ visible: true }).last()
    await preview.getByText('Delivered tickets', { exact: true }).waitFor()
    assert.equal(await preview.locator('[data-dashboard-widget-id]').count(), 6)
    assert.ok(fixture.projections.length && fixture.projections.every((read) => read.compact))
    fixture.scaled = await preview.evaluate((frame) => {
      const canvas = frame.querySelector('.scaled-dashboard-canvas')
      const outer = frame.getBoundingClientRect()
      const inner = canvas.getBoundingClientRect()
      return { width: outer.width, height: outer.height, canvasWidth: inner.width,
        canvasHeight: inner.height, unscaledHeight: canvas.scrollHeight }
    })
    assert.ok(fixture.scaled.height >= 176 && fixture.scaled.height <= 380)
    assert.ok(fixture.scaled.canvasWidth <= fixture.scaled.width + 1)
    assert.ok(fixture.scaled.unscaledHeight > 256, 'ResizeObserver measures the resolved six-widget canvas')
    await preview.getByRole('button', { name: 'Open Delivery overview in workspace', exact: true }).click()
    const panel = page.getByRole('complementary', { name: 'Dashboard workspace', exact: true }).filter({ visible: true }).last()
    await panel.getByRole('button', { name: 'Retry', exact: true }).waitFor()
    await panel.getByRole('button', { name: 'Retry', exact: true }).click()
    await panel.getByText('Delivered tickets', { exact: true }).waitFor()
    assert.equal(fixture.refreshes, 1)
    if (viewport === 'desktop') {
      const before = (await panel.boundingBox()).width
      await panel.getByRole('separator').focus()
      await panel.getByRole('separator').press('ArrowLeft')
      assert.ok((await panel.boundingBox()).width > before)
    }
    await action(page, 'dashboard-edit-layout', 'Edit layout')
    const handle = panel.locator('.dashboard-widget-handle').first()
    const box = await handle.boundingBox()
    assert.ok(box)
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/dashboards/${ids.dashboard}/layout`
      && response.request().method() === 'PUT' && response.status() === 200, { timeout: 10_000 })
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 480, { steps: 16 })
    await page.mouse.up()
    await saved
    assert.equal(fixture.layoutSaves.length, 1)
    assert.equal(fixture.layoutSaves[0].ifMatch, '1')
    await panel.getByText('Saved', { exact: true }).waitFor()
    await action(page, 'dashboard-edit-layout', 'Done')
    await panel.getByRole('button', { name: 'Edit layout', exact: true }).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  },
  finalize: async ({ fixture, result }) => {
    result.dashboardCanvas = { scaled: fixture.scaled, projections: fixture.projections,
      refreshes: fixture.refreshes, layoutSaves: fixture.layoutSaves, sealedRevisions: fixture.seals,
      loadedCanvasModules: result.requestRecords.filter((row) => row.category === 'script'
        && /\/(?:Lazy)?DashboardCanvas[.-]/.test(row.url)).map((row) => row.url) }
  },
}]
