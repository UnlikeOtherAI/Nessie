import assert from 'node:assert/strict'
import { verifyCardOperations } from './card-operations.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.SITE_AGENT_CANVAS_EVIDENCE_DIR ?? '')
const fromRepo = relative(REPO_ROOT, evidence)
assert.ok(process.env.SITE_AGENT_CANVAS_EVIDENCE_DIR && fromRepo
  && (fromRepo.startsWith('..') || isAbsolute(fromRepo)), 'Set evidence outside the worktree')
await mkdir(evidence, { recursive: true })
const records = []
let stage = 'startup'
let currentWidth = null
let activePage = null
const workflowGeometry = (page) => page.evaluate(() => [...document.querySelectorAll('[data-workflow-connection]')]
  .slice(0, 20).map((connection) => {
    const path = connection.querySelector('path')
    const length = path?.getTotalLength() ?? 0
    const start = path?.getPointAtLength(0), end = path?.getPointAtLength(length)
    const rect = connection.getBoundingClientRect()
    return { start: start ? { x: start.x, y: start.y } : null, end: end ? { x: end.x, y: end.y } : null,
      box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
  }))
const settledDashboard = async (page) => {
  // react-grid-layout animates transforms and sizes; an in-flight screenshot is not the final arrangement.
  await page.waitForTimeout(300)
  await page.waitForFunction(() => {
    const rects = [...document.querySelectorAll('[data-dashboard-widget-id]')].map((element) => element.getBoundingClientRect())
    return rects.every((rect, index) => rects.slice(index + 1).every((other) =>
      Math.min(rect.right, other.right) - Math.max(rect.left, other.left) <= 0.5
      || Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) <= 0.5))
  }, undefined, { timeout: 3000 })
}
const inspect = async (page) => {
  await page.locator('[data-ready], [data-testid="workflow-canvas"], [data-testid="workflow-designer-unavailable"]').first().waitFor()
  return page.evaluate(async () => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const snapshot = await window.__siteAgentCanvasTools.inspect()
    if (snapshot.status === 'observed' && snapshot.value.capabilityStatus === 'ready') return snapshot.value
    await new Promise((done) => setTimeout(done, 50))
  }
  throw new Error('current_capability_index_not_ready')
  })
}
const invoke = async (page, name, args = {}) => {
  const snapshot = await inspect(page)
  const capability = snapshot.capabilities.find((candidate) => candidate.name === name)
  assert.ok(capability, `Missing ${name}`)
  const result = await page.evaluate(([ref, capabilityFingerprint, arguments_]) =>
    window.__siteAgentCanvasTools.execute('page_tool_execute', { ref, capabilityFingerprint, arguments: arguments_ }),
  [capability.ref, snapshot.capabilityFingerprint, args])
  assert.equal(result.status, 'dispatched', `${name}: ${JSON.stringify(result)}`)
  await page.waitForTimeout(100)
  return result.value
}
const semantic = async (page, name) => {
  const result = await invoke(page, name)
  assert.equal(result.status, 'observed')
  return result
}
const clickObserved = async (page, role, name) => {
  const snapshot = await inspect(page)
  const matches = snapshot.controls.filter((control) =>
    control.role === role && control.name === name && !control.disabled)
  assert.equal(matches.length, 1, `Expected one observed ${role}: ${name}`)
  const result = await page.evaluate((ref) => window.__siteAgentCanvasTools.execute('page_click', { ref }), matches[0].ref)
  assert.equal(result.status, 'dispatched', JSON.stringify(result))
}
const dispatched = (value) => assert.equal(value.status, 'dispatched', JSON.stringify(value))
const fixtureState = (page) => page.evaluate(() => window.__canvasFixture)
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    currentWidth = width
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    activePage = page
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=dashboard`)
    stage = 'dashboard-private-observation'
    await page.locator('[data-dashboard-widget-id]').first().waitFor()
    let dashboard = await semantic(page, 'dashboard_inspect')
    assert.ok(dashboard.widgets.length >= 1)
    const first = dashboard.widgets.find((widget) => widget.label === 'First widget')
    assert.ok(first)
    await page.locator('[data-dashboard-widget-id]').first().evaluate((element) => element.setAttribute('data-nessie-private', ''))
    assert.equal((await semantic(page, 'dashboard_inspect')).widgets.some((widget) => widget.label === 'First widget'), false)
    assert.equal((await invoke(page, 'dashboard_resize', { ref: first.ref, w: 3, h: 4 })).status, 'failed')
    await page.locator('[data-dashboard-widget-id]').first().evaluate((element) => element.removeAttribute('data-nessie-private'))
    await page.locator('[data-dashboard-widget-title]').first().evaluate((element) => element.setAttribute('data-nessie-private', ''))
    const nestedPrivate = await semantic(page, 'dashboard_inspect')
    assert.equal(nestedPrivate.widgets.some((widget) => widget.label === 'First widget'), false)
    assert.ok(nestedPrivate.widgets.some((widget) => widget.label === 'Second widget'))
    await page.locator('[data-dashboard-widget-title]').first().evaluate((element) => element.removeAttribute('data-nessie-private'))
    const before = (await fixtureState(page)).calls.filter((call) => call.kind === 'commit').length
    stage = 'dashboard-resize'
    dispatched(await invoke(page, 'dashboard_resize', { ref: first.ref, w: 3, h: 4 }))
    let state = await fixtureState(page)
    assert.equal(state.calls.filter((call) => call.kind === 'commit').length, before + 1)
    assert.equal((await invoke(page, 'dashboard_resize', { ref: first.ref, w: 3, h: 4 })).status, 'failed',
      'A mutation must retire its old entity lease')
    dashboard = await semantic(page, 'dashboard_inspect')
    const resized = dashboard.widgets.find((widget) => widget.label === 'First widget')
    assert.equal(resized.w, 3); assert.equal(resized.h, 4)
    const commits = state.calls.filter((call) => call.kind === 'commit').length
    stage = 'dashboard-size-constraints'
    assert.equal((await invoke(page, 'dashboard_resize', { ref: resized.ref, w: 1, h: 1 })).status, 'failed')
    assert.equal((await fixtureState(page)).calls.filter((call) => call.kind === 'commit').length, commits)
    stage = 'dashboard-move-and-rendered-layout'
    dispatched(await invoke(page, 'dashboard_move', { ref: resized.ref, x: width === 1280 ? 8 : 0, y: 0 }))
    state = await fixtureState(page)
    assert.equal(state.calls.filter((call) => call.kind === 'commit').length, commits + 1)
    await settledDashboard(page)
    await page.screenshot({ path: resolve(evidence, `dashboard-edited-${width}.png`) })
    await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=dashboard&readonly=1`)
    const readOnly = await inspect(page)
    assert.ok(readOnly.capabilities.some((capability) => capability.name === 'dashboard_inspect'))
    assert.equal(readOnly.capabilities.some((capability) => capability.name === 'dashboard_move'), false)

    await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban`)
    stage = 'kanban-private-observation'
    await page.locator('[data-kanban-card]').first().waitFor()
    let board = await semantic(page, 'kanban_inspect')
    const source = board.tickets.find((ticket) => ticket.label === 'First ticket')
    const second = board.tickets.find((ticket) => ticket.label === 'Second ticket')
    assert.ok(source && second)
    await page.locator('[data-kanban-card]').first().evaluate((element) => element.setAttribute('data-nessie-private', ''))
    assert.equal((await semantic(page, 'kanban_inspect')).tickets.some((ticket) => ticket.label === 'First ticket'), false)
    assert.equal((await invoke(page, 'kanban_move', { ref: source.ref, targetRef: second.ref, placement: 'after' })).status, 'failed')
    await page.locator('[data-kanban-card]').first().evaluate((element) => element.removeAttribute('data-nessie-private'))
    stage = 'kanban-reorder'
    dispatched(await invoke(page, 'kanban_move', { ref: source.ref, targetRef: second.ref, placement: 'after' }))
    state = await fixtureState(page)
    assert.equal(state.calls.at(-1).kind, 'move')
    assert.equal(state.calls.at(-1).position, 1)
    assert.equal((await invoke(page, 'kanban_move', { ref: source.ref, targetRef: second.ref,
      placement: 'before' })).status, 'failed')
    board = await semantic(page, 'kanban_inspect')
    const current = board.tickets.find((ticket) => ticket.label === 'First ticket')
    const group = board.groups[0]
    assert.ok(group)
    stage = 'kanban-group'
    dispatched(await invoke(page, 'kanban_move', { ref: current.ref, targetRef: group.ref, placement: 'inside' }))
    state = await fixtureState(page)
    assert.ok(state.calls.some((call) => call.path?.endsWith('/group')))
    assert.ok(state.tasks.find((task) => task.title === 'First ticket').parentTaskId)
    // Scroll to inspect the destination while retaining the already observed source in this same page.
    board = await semantic(page, 'kanban_inspect')
    const nested = board.tickets.find((ticket) => ticket.label === 'First ticket')
    assert.ok(nested)
    if (width === 390) {
      await page.locator('[data-kanban-board-viewport]').evaluate((element) => { element.scrollLeft = element.clientWidth })
      await page.waitForTimeout(150)
      board = await semantic(page, 'kanban_inspect')
    }
    const destination = board.columns.find((column) => column.name === 'Doing')
    assert.ok(destination)
    stage = 'kanban-detach-and-move-column'
    dispatched(await invoke(page, 'kanban_move', { ref: nested.ref, targetRef: destination.ref, placement: 'after' }))
    state = await fixtureState(page)
    assert.equal(state.tasks.find((task) => task.title === 'First ticket').parentTaskId, null)
    assert.equal(state.calls.at(-1).columnId, state.tasks.find((task) => task.title === 'First ticket').columnId)
    assert.equal((await invoke(page, 'kanban_move', { ref: 'guessed-business-id', targetRef: destination.ref,
      placement: 'after' })).status, 'failed')
    await page.screenshot({ path: resolve(evidence, `kanban-edited-${width}.png`) })
    await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban&managed=1`)
    stage = 'kanban-managed-refusal'
    board = await semantic(page, 'kanban_inspect')
    assert.equal((await invoke(page, 'kanban_move', { ref: board.tickets[0].ref, targetRef: board.tickets[1].ref,
      placement: 'after' })).status, 'failed')
    assert.equal((await fixtureState(page)).calls.length, 0)
    await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban&readonly=1`)
    assert.equal((await inspect(page)).capabilities.some((capability) => capability.name === 'kanban_move'), false)
    stage = 'kanban-open-and-independent-scroll'
    await verifyCardOperations({ page, width, inspect, invoke, semantic, clickObserved,
      url: `${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban` })
    records.push({ width, cardOpenAndColumnScroll: true, dashboard: true, kanbanReorderGroupUngroupMove: true, managedRefused: true, readOnly: true })

    await page.goto(`${ADMIN_URL}/e2e/workflow-designer/index.html?scenario=saved`)
    stage = 'workflow-admission'
    if (width === 390) {
      await page.getByTestId('workflow-designer-unavailable').waitFor()
      assert.equal((await inspect(page)).capabilities.some((capability) => capability.name.startsWith('workflow_')), false)
    } else {
      await page.getByTestId('workflow-canvas').waitFor()
      await page.waitForFunction(() => document.querySelectorAll(
        '[data-workflow-node-id]:not([data-workflow-handle-kind])').length === 5)
      await page.getByRole('button', { name: 'Show every step', exact: true }).click()
      let graph = await semantic(page, 'workflow_inspect')
      assert.equal(graph.nodes.length, 5)
      stage = 'workflow-align-horizontal-ports'
      const initialConnection = graph.connections[0]
      assert.ok(initialConnection)
      const initialTarget = graph.nodes.find((node) => node.ref === initialConnection.toRef)
      assert.ok(initialTarget)
      const initialGeometry = (await workflowGeometry(page))[0]
      assert.ok(initialGeometry?.start && initialGeometry.end)
      // Move through the normal graph owner using actual rendered world-port coordinates.
      dispatched(await invoke(page, 'workflow_move', { ref: initialTarget.ref, x: initialTarget.x,
        y: Math.round(initialTarget.y + initialGeometry.start.y - initialGeometry.end.y) }))
      await page.getByRole('button', { name: 'Show every step', exact: true }).click()
      graph = await semantic(page, 'workflow_inspect')
      const alignedGeometry = (await workflowGeometry(page))[0]
      stage = 'workflow-horizontal-painted-connection'
      assert.ok(Math.abs(alignedGeometry.start.y - alignedGeometry.end.y) <= 0.01,
        `Port centers are not aligned: ${JSON.stringify(alignedGeometry)}`)
      assert.ok(alignedGeometry.box.height <= 0.5,
        `A horizontal painted connection should have a subpixel geometric height: ${JSON.stringify(alignedGeometry)}`)
      assert.equal(graph.connections.length, 4, 'Horizontal painted strokes must remain inspectable')
      const horizontal = graph.connections[0]
      const fromLabel = graph.nodes.find((node) => node.ref === horizontal.fromRef).label
      const toLabel = graph.nodes.find((node) => node.ref === horizontal.toRef).label
      stage = 'workflow-remove-horizontal-connection'
      dispatched(await invoke(page, 'workflow_remove_connection', { ref: horizontal.ref }))
      graph = await semantic(page, 'workflow_inspect')
      assert.equal(graph.connections.length, 3)
      stage = 'workflow-reconnect'
      dispatched(await invoke(page, 'workflow_connect', {
        fromRef: graph.nodes.find((node) => node.label === fromLabel).ref,
        toRef: graph.nodes.find((node) => node.label === toLabel).ref,
      }))
      graph = await semantic(page, 'workflow_inspect')
      assert.equal(graph.connections.length, 4)
      const selected = graph.nodes[1]
      stage = 'workflow-select-and-move'
      dispatched(await invoke(page, 'workflow_select', { ref: selected.ref }))
      await page.locator('[data-workflow-node-id][data-selected="true"]').waitFor()
      graph = await semantic(page, 'workflow_inspect')
      const moving = graph.nodes.find((node) => node.selected)
      assert.ok(moving)
      dispatched(await invoke(page, 'workflow_move', { ref: moving.ref, x: moving.x + 30, y: moving.y + 50 }))
      assert.equal((await invoke(page, 'workflow_move', { ref: moving.ref, x: moving.x, y: moving.y })).status, 'failed')
      await page.getByRole('button', { name: 'Show every step', exact: true }).click()
      graph = await semantic(page, 'workflow_inspect')
      const remove = graph.nodes.find((node) => node.label === selected.label)
      stage = 'workflow-confirm-removal'
      const removal = await invoke(page, 'workflow_remove', { ref: remove.ref })
      dispatched(removal); assert.equal(removal.confirmationRequired, true)
      await page.getByRole('dialog').waitFor()
      assert.equal(await page.locator('[data-workflow-node-id]:not([data-workflow-handle-kind])').count(), 5)
      await clickObserved(page, 'button', 'Remove step')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      graph = await semantic(page, 'workflow_inspect')
      assert.equal(graph.nodes.length, 4)
      const addition = await invoke(page, 'workflow_add')
      stage = 'workflow-add-from-menu'
      dispatched(addition); assert.equal(addition.choiceRequired, true)
      await page.getByRole('menu').waitFor()
      // The ordinary menu name includes its visible explanatory detail.
      await clickObserved(page, 'menuitem', 'Transform Reshape an earlier step output (JMESPath)')
      await page.getByRole('menu').waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: 'Show every step', exact: true }).click()
      graph = await semantic(page, 'workflow_inspect')
      assert.equal(graph.nodes.length, 5)
      await page.screenshot({ path: resolve(evidence, `workflow-edited-${width}.png`) })
      await page.goto(`${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=ports`)
      stage = 'workflow-classifier-port-ownership'
      await page.getByTestId('workflow-canvas').waitFor()
      graph = await semantic(page, 'workflow_inspect')
      const firstClassifier = graph.nodes.find((node) => node.label === 'First classifier')
      const otherClassifier = graph.nodes.find((node) => node.label === 'Second classifier')
      const target = graph.nodes.find((node) => node.label === 'Visible target')
      assert.ok(firstClassifier?.ports[0] && otherClassifier?.ports[0] && target)
      assert.equal((await invoke(page, 'workflow_connect', { fromRef: firstClassifier.ref,
        toRef: target.ref, portRef: otherClassifier.ports[0].ref })).status, 'failed')
      assert.equal((await invoke(page, 'workflow_add', { afterRef: firstClassifier.ref,
        portRef: otherClassifier.ports[0].ref })).status, 'failed')
      assert.equal((await page.evaluate(() => window.__graphFixture)).connections.length, 0)
      assert.equal((await page.evaluate(() => window.__graphFixture)).calls.length, 0)
      await page.locator('[data-workflow-node-id="classifier-a"]').first()
        .evaluate((element) => element.setAttribute('data-nessie-private', ''))
      stage = 'workflow-private-node'
      assert.equal((await semantic(page, 'workflow_inspect')).nodes.some((node) => node.label === 'First classifier'), false)
      assert.equal((await invoke(page, 'workflow_select', { ref: firstClassifier.ref })).status, 'failed')
      await page.locator('[data-workflow-node-id="classifier-a"]').first()
        .evaluate((element) => element.removeAttribute('data-nessie-private'))
      graph = await semantic(page, 'workflow_inspect')
      const currentFirst = graph.nodes.find((node) => node.label === 'First classifier')
      dispatched(await invoke(page, 'workflow_connect', { fromRef: currentFirst.ref,
        toRef: target.ref, portRef: currentFirst.ports[0].ref }))
      assert.equal((await page.evaluate(() => window.__graphFixture)).connections.length, 1)
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ source: 'actual components; controlled API', records }, null, 2))
  console.log(JSON.stringify({ status: 'passed', records, evidence }))
} catch (error) {
  console.error(error)
  console.error(admin.output().slice(-4000))
  const geometry = activePage ? await workflowGeometry(activePage).catch(() => null) : null
  const layout = activePage ? await activePage.evaluate(() => ({
    layout: window.__canvasFixture?.layout ?? null,
    widgets: [...document.querySelectorAll('[data-dashboard-widget-id]')].map((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }),
  })).catch(() => null) : null
  await writeFile(resolve(evidence, 'failure.json'), JSON.stringify({ status: 'failed', stage, width: currentWidth,
    error: { name: error.name, message: error.message.slice(0, 2000) },
    completed: records, geometry, layout }, null, 2))
  await activePage?.screenshot({ path: resolve(evidence, `failure-${currentWidth}.png`) }).catch(() => undefined)
  process.exitCode = 1
} finally {
  await browser?.close()
  await stopProcess(admin)
}
