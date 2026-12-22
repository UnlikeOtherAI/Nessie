import assert from 'node:assert/strict'
import { createNativeWorkflowLibrary } from '../navigation/native-workflow-library.mjs'

export async function checkWorkflows({ page, fixtures, base, visible, notice, tap, form, command, send }) {
  const path = base + '/admin/automations/workflows/designer'
  const id = n => 'ac446677-0000-4000-8000-' + String(n).padStart(12, '0')
  const reply = (route, data) => route.fulfill({ json: { data } })
  const ticketId = id(41)
  const plan = { ticketId, revisionId: id(42), workUnits: [
    { id: id(1), repository: 'studio/paint', branch: 'paper', workspace: 'draw' },
    { id: id(2), repository: 'studio/paint', branch: 'pen', workspace: 'write' },
  ], dependencies: [{ from: id(1), to: id(2), requiredState: 'merged' }],
  graph: { schemaVersion: 2, monitors: [], loops: [], edges: [],
    nodes: [{ type: 'hold', id: 'check', title: 'Review drawing', reason: 'Awaiting feedback' }] } }
  const library = createNativeWorkflowLibrary()
  const actions = []
  await page.route('**/api/v1/workflows**', route => {
    const request = route.request()
    const address = new URL(request.url()).pathname
    if (address.includes('/workflows/v2/')) {
      const action = address.split('/v2/')[1]
      actions.push(action)
      if (action === 'workflow_context_preview') return reply(route, { ticket: { title: 'Print proofs' } })
      if (action === 'workflow_plan_get') return reply(route, { plan, version: 3 })
      return library.respond(route) ?? route.fallback()
    }
    if (address.endsWith('/install')) return reply(route, { id: id(4), workflowTemplateId: library.templates[0].id })
    if (address.endsWith('/run')) return reply(route, { id: id(5), installationId: id(4) })
    if (address.endsWith('/workflow-runs/' + id(5))) return reply(route, {
      run: { id: id(5), installationId: id(4), status: 'completed' }, steps: [],
    })
    return library.respond(route) ?? route.fallback()
  })
  const screen = () => page.evaluate(() => window.probe.screen)
  const diagram = async () => (await screen()).items.find(item => item.id === 'canvas').diagram
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  const waitLinks = count => page.waitForFunction(count =>
    window.probe.screen.items.find(row => row.id === 'canvas')?.diagram.links.length === count, count)
  await page.goto(path)
  await visible('canvas')
  await form('name-0', { 'name-0': 'Review illustrations' })
  await tap('add')
  await tap('trigger-manual')
  await notice('intro')
  if (await page.evaluate(() => window.__nessieNativeShell.formFactor === 'large-phone-landscape')) {
    const owner = await page.evaluate(() => window.probe.owner)
    for (const formFactor of ['phone', 'large-phone-landscape']) {
      // The installed shell changes its capabilities before the old viewport shrinks.
      await page.evaluate(async formFactor => {
        window.__nessieNativeShell = { ...window.__nessieNativeShell, formFactor,
          nativeStack: formFactor === 'phone' ? 1 : undefined }
        window.dispatchEvent(new Event('nessie:native-shell-info'))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, formFactor)
      assert.equal(page.url(), path)
      assert.equal(await page.evaluate(() => window.probe.owner), owner)
      assert.ok((await screen()).sheet?.items.some(row => row.id === 'intro'))
    }
  }
  await tap('link-out')
  await tap('after')
  await tap('transform-transform')
  await notice('config-expression-0')
  const fields = (await screen()).sheet.items
  assert.equal(fields.find(item => item.id === 'config-expression-0').verbatim, true)
  assert.equal(fields.find(item => item.id.startsWith('config-source-')).verbatim, true)
  assert.ok(!fields.find(item => item.id.startsWith('name-')).verbatim)
  await form('config-expression-0', { 'config-expression-0': 'input.palette' })
  await tap('exit-panel')
  await closed()
  await waitLinks(1)
  const { nodes, links } = await diagram()
  assert.equal(nodes.length, 2)
  assert.ok(!JSON.stringify(nodes).includes('input.palette'))
  await form('canvas', { action: 'link', id: links[0].id })
  await tap('disconnect')
  await waitLinks(0)
  const old = await command('canvas', undefined, false, { action: 'move', id: nodes[1].id, x: -55, y: -84 })
  await form('canvas', { action: 'move', id: nodes[1].id, x: 360, y: 120 })
  await page.waitForFunction(() => window.probe.screen.items.find(row => row.id === 'canvas').diagram.nodes[1].x === 360)
  await send(old)
  await form('canvas', { action: 'connect', id: nodes[0].id, port: 0, target: nodes[1].id })
  await waitLinks(1)
  assert.equal((await diagram()).nodes[1].x, 360)
  assert.ok((await screen()).items.find(row => row.id === 'create')?.run)
  await tap('test')
  await page.waitForURL(path + '/*')
  const saved = library.templates[0]
  assert.equal(page.url(), path + '/' + saved.id)
  await visible('result')
  assert.equal((await screen()).items.find(row => row.id === 'result').detail, 'Completed')
  assert.equal(saved.name, 'Review illustrations')
  assert.ok(JSON.stringify(saved.graph).includes('input.palette'))
  const rename = async (name, version, status) => {
    const [write] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(saved.id)),
      form('name-0', { 'name-0': name }),
    ])
    assert.equal(write.request().headers()['if-match'], String(version))
    assert.equal(write.status(), status)
  }
  await rename('New illustration review', 1, 200)
  await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'saving'))
  assert.equal(saved.version, 2)
  assert.equal(saved.name, 'New illustration review')
  saved.version++
  saved.name = 'Another editor’s review'
  await rename('Local edits', 2, 409)
  await visible('stale')
  assert.equal(saved.name, 'Another editor’s review')
  await tap('theirs')
  await page.waitForFunction(name => window.probe.screen.items.some(row =>
    row.id === 'name-1' && row.value === name), saved.name)
  assert.equal(saved.version, 3)
  assert.equal(library.templates.length, 1)

  await page.goto(path + '?schema=2')
  await visible('canvas')
  await tap('add')
  await tap('gate')
  await notice('add-case')
  await tap('add-case')
  await notice('match1-0')
  await tap('monitor')
  await notice('watches')
  await tap('remove')
  await closed()
  await page.goto(path + '?schema=2&view=ticket&ticket=' + ticketId)
  await visible('units')
  await tap('units')
  await visible('step-' + id(2))
  await tap('step-' + id(2))
  await tap('state-' + id(1), 'deployed')
  await notice('unit-branch')
  await tap('exit-panel')
  await closed()
  assert.ok((await screen()).items.some(row => row.detail === 'Deployed'))
  actions.length = 0
  library.canManage = false
  await page.goto(path + '?schema=2&view=ticket&ticket=' + ticketId)
  await visible('read-only')
  await visible('canvas')
  const before = await diagram()
  await form('canvas', { action: 'move', id: 'check', x: 88, y: 45 })
  await tap('step-check')
  await notice('close')
  assert.deepEqual(await diagram(), { ...before, nodes: before.nodes.map(node => ({ ...node, selected: true })) })
  assert.ok(!(await screen()).items.some(row => ['add', 'save', 'advanced'].includes(row.id)))
  assert.deepEqual(actions, ['workflow_capabilities_list', 'workflow_plan_get'])
  fixtures.supervision.admin = false
  await page.goto(path)
  await visible('denied')
  assert.ok(!(await screen()).items.some(row => row.id === 'canvas'))
}
