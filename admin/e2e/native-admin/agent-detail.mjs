import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tsImport } from 'tsx/esm/api'
import { createAgentDetailFixtures } from '../navigation/native-agent-detail-fixtures.mjs'
import { setupAgentCatalog } from './new-agent.mjs'

const { agent } = await tsImport('../agent-setup/fixture-data.ts', import.meta.url)

export async function checkAgentDetail({ platform, page, base, fixtures, tap, form, visible, notice, command, send }) {
  const id = fixtures.agent.id
  const path = '/api/v1/agents/' + id
  const doc = fixtures.page
  const rejected = Promise.withResolvers()
  const { respond, writes, reads, documentWrites, updated, permissions } =
    createAgentDetailFixtures(fixtures, agent('level'), rejected.promise)
  await setupAgentCatalog(page)
  await page.route('**/api/**', route => respond(route) ?? route.fallback())
  const address = base + '/admin/agents/' + id
  const read = () => page.evaluate(() => window.probe.screen)
  const checkTab = async (tab, row) => {
    await tap('tabs', tab)
    await visible(row)
    const { items } = await read()
    assert.equal(new Set(items.map(item => item.id)).size, items.length, 'unique items on ' + tab)
  }
  await page.goto(base + '/admin/agents')
  await tap(id)
  await visible('instructions')
  assert.equal((await read()).items.find(item => item.id === 'instructions').value, 'Illustrate the brief')
  const uploads = []
  page.on('request', request => {
    const url = new URL(request.url()).pathname
    if (url === '/api/v1/knowledge/uploads' || url === path + '/avatar') uploads.push(url)
  })
  await tap('identity')
  await notice('photo-picker')
  assert.equal((await read()).sheet.items.find(item => item.id === 'edit-photo').label, 'Edit image')
  const photo = await readFile(new URL('../../../assets/icon-trimmed.png', import.meta.url))
  await form('photo-picker', { picked: true })
  await tap('edit-photo')
  const attempt = await page.waitForFunction(() =>
    window.probe.screen.sheet.items.find(item => item.id === 'photo-picker')?.selected)
  await form('photo-picker', { attempt: await attempt.jsonValue(), type: 'image/png', name: 'agent.png',
    size: photo.length, data: photo.toString('base64') })
  await notice('crop')
  const original = (await read()).sheet.items.find(item => item.id === 'crop').value
  await tap('zoom', '150')
  await notice('horizontal')
  await tap('horizontal', '75')
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(item => item.id === 'horizontal')?.selected === '75')
  assert.notEqual((await read()).sheet.items.find(item => item.id === 'crop').value, original)
  await tap('exit-panel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(uploads, [])
  assert.deepEqual(writes, [])
  await tap('more-behaviour')
  await visible('manner-0')
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PUT'),
    form('role', { role: 'Illustration and layout' }),
  ])
  assert.deepEqual(writes, [{ role: 'Illustration and layout' }])
  await checkTab('skills', 'skill-intro')
  await checkTab('todos', 'todos')
  await checkTab('sub-agents', 'specialists')
  await checkTab('schedule', 'description')
  await checkTab('advanced', 'open-documents')
  await tap('delete')
  await notice('download')
  const stale = await command('confirm')
  await tap('cancel')
  await tap('open-documents')
  await visible(doc.id)
  await send(stale)
  await tap(doc.id)
  await visible('contents')
  assert.equal((await read()).items.find(item => item.id === 'contents').value, fixtures.body)
  await tap('history')
  await notice('restore')
  assert.ok(!(await read()).sheet.items.find(item => item.id === 'restore').run)
  await tap('exit-panel')
  await tap('edit')
  await notice(doc.id + '-body')
  assert.equal((await read()).sheet.items.find(item => item.id === doc.id + '-body').value, fixtures.body)
  const bodyId = doc.id + '-body'
  await Promise.all([
    page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/knowledge/pages/' + doc.id)),
    form(bodyId, { [bodyId]: 'My first change' }),
  ])
  await form(bodyId, { [bodyId]: 'My second change' })
  await page.waitForFunction(id => window.probe.screen.sheet.items.some(item =>
    item.id === id && item.value === 'My second change'), bodyId)
  rejected.resolve()
  await notice('failed')
  assert.ok(!(await read()).sheet.items.some(item => item.id === 'retry'), 'a stale draft cannot be retried')
  await notice(doc.id + '-1-body')
  assert.equal((await read()).sheet.items.find(item => item.id === doc.id + '-1-body').value, updated)
  await tap('exit-panel')
  await tap('parent')
  assert.deepEqual(documentWrites, [['1', 'My first change']])
  await tap('create-document')
  await notice('new-doc-title')
  await tap('exit-panel')
  for (const [view, row] of [['memories', 'memory-scope'], ['access', 'tools'], ['activity', 'log']]) {
    await tap('advanced')
    await tap('open-' + view)
    await visible(row)
    const { items } = await read()
    assert.equal(new Set(items.map(item => item.id)).size, items.length, 'unique items on ' + view)
    if (view === 'memories') {
      await tap('memory-scope', 'shared')
      await page.waitForFunction(() => window.probe.screen.items.some(row =>
        row.id === 'memory-scope' && row.selected === 'shared'))
    }
  }
  await tap('log')
  await visible('none-tools')
  await tap('advanced')
  await tap('open-documents')
  await tap(doc.id)
  await visible('contents')
  const back = () => page.evaluate(() => window.probe.act(window.probe.owner, 'back', ''))
  await back()
  if (platform === 'android') {
    // Android asks the controller to resolve Back before leaving the page.
    await visible('create-document')
    await back()
    await visible('open-documents')
    await back()
  }
  // On iOS the system Back button or gesture has already popped the agent.
  await page.waitForFunction(id => window.probe.screen.items?.some(item =>
    item.id === id && item.detail?.includes('Illustration and layout')), id)
  await tap('scope', 'mine')
  await visible('empty')
  assert.equal(fixtures.stats.deletes, 0)
  assert.ok(reads.length)
  permissions.allowed = false
  reads.length = 0
  await page.goto(address + '?tab=documents')
  await visible('no-docs')
  assert.ok(!JSON.stringify(await read()).includes(fixtures.body))
  await checkTab('about', 'no-core')
  assert.ok(!JSON.stringify(await read()).includes('Illustrate the brief'))
  assert.deepEqual(reads.filter(url => url.includes(doc.spaceId) || url.includes(doc.id)), [])

  // With the agent's model withdrawn, the warning must lead directly to a replacement.
  await page.route('**/api/v1/agents/models**', route => route.fulfill({ json: { data: [] } }))
  await page.route('**/api/v1/inference/tiers**', route => route.fulfill({ json: { data: {
    referenceCredits: null, residency: 'eu', residencySource: 'organisation_default', surchargePercent: 10, tiers: [],
  } } }))
  permissions.allowed = true
  await page.goto(address)
  await visible('choose-model')
  const ids = (await read()).items.map(item => item.id)
  assert.ok(ids.includes('unavailable') && ids.indexOf('unavailable') < ids.indexOf('name'))
  await tap('choose-model')
  await notice('model-search')
  await tap('close')
}
