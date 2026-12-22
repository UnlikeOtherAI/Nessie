import assert from 'node:assert/strict'
import { createNativeWorkflowLibrary } from '../navigation/native-workflow-library.mjs'

export async function checkAutomations({ page, fixtures, base, visible, notice, tap, form }) {
  const path = base + '/admin/automations'
  const id = n => 'aa556600-0000-4222-8111-' + String(n).padStart(12, '0')
  const date = '2026-12-18T08:00:00Z'
  const channel = { id: id(1), scope: 'project', type: 'standard', label: 'Studio', visibility: 'public',
    organizationId: id(2), projectId: id(3), projectName: 'Proofs', teamName: 'Design', teamId: id(4),
    defaultThreadId: id(5), viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
    createdAt: date, updatedAt: date }
  fixtures.agent.channelIds = [channel.id]
  const board = { id: id(6), name: 'Artwork', projectId: channel.projectId, isDefault: true, columns: [
    { id: id(7), name: 'Drawing', category: 'in_progress' }, { id: id(8), name: 'Proof', category: 'review' },
  ] }
  const trigger = { id: id(9), enabled: true, type: 'manual', config: {}, name: 'Invite a reviewer', status: 'active',
    agentId: fixtures.agent.id, targetChannelId: channel.id, visibility: 'team', createdAt: date, updatedAt: date }
  const template = { id: id(10), name: 'Send proofs', version: 1, graph: { steps: [{ id: 'send', type: 'agent',
    title: 'Send proof' }] }, createdAt: date, updatedAt: date, installationSummary: { total: 1, active: 1 } }
  const library = createNativeWorkflowLibrary([template])
  const installation = { id: id(11), workflowTemplateId: template.id, workflowTemplateVersion: 1, active: true,
    status: 'active', createdAt: date, updatedAt: date, channelId: channel.id }
  const run = { id: id(12), status: 'running', input: { note: 'Maple' }, output: {}, installationId: installation.id,
    createdAt: date, updatedAt: date }
  const step = { id: id(13), sequence: 0, stepType: 'agent', title: 'Send proof', status: 'pending', input: {}, output: {} }
  const tool = { registryEntryId: id(14), name: 'proof_reader', description: 'Read proofs', access: 'standard',
    exposedName: 'proof_reader', readOnly: true, enabled: false, stale: false }
  const writes = []
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  const item = key => page.evaluate(key => {
    const { screen } = window.probe
    return (screen.sheet ?? screen).items.find(row => row.id === key)
  }, key)
  const reply = (route, data) => route.fulfill({ json: { data, ...(Array.isArray(data) ? {
    meta: { total: data.length, nextCursor: null, prevCursor: null, hasMore: false },
  } : {}) } })
  await page.route('**/api/v1/messaging/channels', route => reply(route, [channel]))
  await page.route('**/api/v1/tasks/projects/' + channel.projectId + '/**', route =>
    reply(route, new URL(route.request().url()).pathname.endsWith('/boards') ? [board] : []))
  await page.route('**/api/v1/integrations/products/deep-crm/agent-tools?*', route => reply(route, {
    agentId: fixtures.agent.id, agentKind: 'shared', viewerCanGrant: true, viewerCanEdit: true,
    teams: [{ teamId: fixtures.teamId, teamName: 'Studio', instanceId: id(15), lastSyncedAt: date,
      counts: { tools: 1, enabled: 0, explicit: 0 }, groups: [{ id: 'proofs', label: 'Proofs', order: 1,
        counts: { tools: 1, enabled: 0 }, tools: [tool] }] }],
  }))
  await page.route('**/api/v1/tasks/task-sets?*', route => reply(route, []))
  await page.route('**/api/v1/workflows**', route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (pathname.includes('/settings/')) return route.fallback()
    if (request.method() !== 'GET') writes.push([request.method(), pathname])
    if (pathname.endsWith('/triggers')) return reply(route, [trigger])
    if (pathname.endsWith('/workflow-installations')) return reply(route, searchParams.has('limit')
      && searchParams.get('workflowTemplateId') !== template.id ? [] : [installation])
    if (pathname.endsWith('/runs') || pathname.endsWith('/workflow-runs')) return reply(route, [run])
    if (pathname.endsWith('/' + run.id)) return reply(route, { run, steps: [step] })
    if (pathname.endsWith('/block')) { step.status = 'blocked'; return reply(route, {}) }
    return library.respond(route) ?? route.fallback()
  })
  await page.goto(path + '?agent=' + fixtures.agent.id, { waitUntil: 'domcontentloaded' })
  await visible(trigger.id)
  await tap('new-trigger')
  await tap('type', 'ticket_changed')
  await notice('end-' + id(7))
  assert.equal((await item('start-' + id(7))).checked, true)
  assert.ok(!(await item('end-' + id(7))).run)
  await tap('end-' + id(8))
  await page.waitForFunction(key => !window.probe.screen.sheet?.items.find(row => row.id === key)?.run, 'start-' + id(8))
  await tap('research')
  await notice('tool-' + id(14))
  assert.ok(!(await item('tool-' + id(14))).run)
  await tap('type', 'scheduled')
  await tap('schedule', 'once')
  if (await item('use-nextRunAt')) await tap('use-nextRunAt')
  await notice('nextRunAt')
  const next = String(Date.parse('2030-07-01T12:00:00Z'))
  await form('nextRunAt', { nextRunAt: next })
  await page.waitForFunction(value => window.probe.screen.sheet?.items.some(row =>
    row.id === 'nextRunAt' && row.value === value), next)
  await tap('close')
  await closed()
  await tap('automations', 'batch-jobs')
  await visible('create')
  await tap('automations', 'workflows')
  await visible(template.id)
  await tap('import')
  await form('workflow-file', { picked: true })
  await tap('import-file')
  await page.waitForFunction(() => window.probe.screen.sheet.items[0].selected)
  const attempt = (await item('workflow-file')).selected
  await form('workflow-file', { attempt, name: 'incomplete.json', type: 'application/json', size: 2, data: 'e30=' })
  await notice('error')
  assert.deepEqual(writes, [])
  await form('workflow-file', { picked: true })
  await tap('import-file')
  await page.waitForFunction(() => window.probe.screen.sheet.items[0].selected)
  const retry = (await item('workflow-file')).selected
  assert.notEqual(retry, attempt)
  const content = Buffer.from(JSON.stringify({ name: 'Revised proof', graph: template.graph, id: template.id }))
  const file = { name: 'proof.workflow.json', type: 'application/json', size: content.length, data: content.toString('base64') }
  await form('workflow-file', { ...file, attempt })
  await form('workflow-file', { ...file, attempt: retry })
  await closed()
  await visible('step-0')
  assert.equal((await item('template')).label, 'Revised proof')
  assert.equal((await item('step-0')).detail, 'Agent')
  assert.notEqual(library.templates[1].id, template.id)
  assert.deepEqual(writes.splice(0), [['POST', '/api/v1/workflows']])
  await tap('return')
  await tap(template.id)
  await visible(installation.id)
  assert.ok(!(await item('delete')).run)
  await tap('export')
  await page.waitForFunction(() => window.probe.chunks.length)
  const payload = await page.evaluate(() => window.probe.chunks.join(''))
  const parsed = JSON.parse(Buffer.from(payload, 'base64').toString())
  assert.equal(parsed.name, template.name)
  assert.equal('id' in parsed, false)
  await tap(installation.id)
  await visible(run.id)
  await tap('add-trigger')
  await notice('name')
  assert.equal(await item('target'), undefined)
  await tap('close')
  await closed()
  await tap(run.id)
  await visible('block-' + step.id)
  await tap('run-input')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'run-input' && row.detail?.includes('Maple')))
  assert.deepEqual(writes, [])
  await tap('block-' + step.id)
  await visible('unblock-' + step.id)
  assert.deepEqual(writes, [['POST', '/api/v1/workflows/workflow-step-runs/' + step.id + '/block']])
  fixtures.supervision.admin = false
  fixtures.access.operator = false
  await page.goto(path + '?tab=workflows&failedRuns=1&run=' + run.id, { waitUntil: 'domcontentloaded' })
  await visible(step.id)
  assert.equal(await item('cancel'), undefined)
  assert.equal(await item('unblock-' + step.id), undefined)
  await tap('return')
  await visible('failures')
}
