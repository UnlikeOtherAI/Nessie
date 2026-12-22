import assert from 'node:assert/strict'

export async function checkBatch({ page, tap, command, send, visible, notice, base }) {
  const path = base + '/admin/automations/batch-jobs/'
  const id = '10101010-5555-4000-8000-010101010101'
  const item = '10101010-5555-4000-8000-010101010102'
  const time = '2026-12-21T11:00:00Z'
  const processor = { provider: 'test', model: 'example' }
  const set = { id, status: 'draft', createdAt: time, statusChangedAt: time, reason: null, processor,
    name: 'Proofs', objective: 'Compare the two edits.', instructions: '', source: null, output: { kind: 'journal' },
    receiver: null, maxParallelRequests: 1, maxAttempts: 3, search: 'none', totalItems: 0, completedItems: 0,
    skippedItems: 0, currentItemId: null, originThreadId: null, originMessageId: null, outputPageId: null,
    deliveryStatus: 'none' }
  await page.route('**/api/v1/knowledge/spaces?*', route => route.fulfill({
    json: { data: [], meta: { total: 0, nextCursor: null, prevCursor: null, hasMore: false } },
  }))
  for (const path of ['workflows', 'workflows/workflow-installations', 'workflows/triggers']) {
    await page.route('**/api/v1/' + path + '?*', route => route.fulfill({
      json: { data: [], meta: { total: 0, nextCursor: null, prevCursor: null, hasMore: false } },
    }))
  }
  const work = []
  const writes = []
  await page.route('**/api/v1/tasks/task-sets**', route => {
    const request = route.request()
    const part = new URL(request.url()).pathname.split('/task-sets')[1]
    const result = (data, meta) => route.fulfill({ json: { data, meta } })
    if (request.method() === 'GET') {
      if (part === '/processors') return result([{ ...processor, id: 'example', source: 'ledger',
        label: 'Example', resourceLabel: null, reason: null, setupUrl: null, available: true }])
      if (part === '/' + id) return result(set)
      if (part === '/' + id + '/items') return result(work, { total: work.length, hasMore: false,
        nextCursor: null, prevCursor: null })
      if (part === '/' + id + '/items/' + item) return result(work[0])
    } else {
      const input = request.postDataJSON()
      writes.push([part, input])
      if (part === '') return result(Object.assign(set, input))
      if (part === '/' + id + '/items') {
        work.push({ ...input.items[0], id: item, taskSetId: id, sequence: 1, status: 'pending', attempts: 0, dependencies: [],
          sourceLocator: null, createdAt: time, statusChangedAt: time, reason: null, result: null, outputPageId: null })
        set.totalItems = work.length
        return result(work)
      }
      if (part === '/' + id + '/actions') return result(Object.assign(set, { status: 'running' }))
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
  })
  const submit = async (id, fields) => {
    const action = await command(id)
    await send({ ...action, value: action.value + ':' + JSON.stringify(fields) })
  }
  await page.goto(path + 'new')
  await visible('processor')
  await submit('create', { name: '', objective: '', instructions: '' })
  await visible('processor-error')
  assert.deepEqual(writes, [])
  await tap('processor', '0')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'processor' && row.selected === '0'))
  await submit('create', { name: 'Proofs', objective: 'Compare the two edits.', instructions: '' })
  await visible('add-item')
  assert.deepEqual(writes[0][1].processor, processor)
  await tap('add-item')
  await notice('prompt')
  await tap('type', 'json')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'type' && row.selected === 'json'))
  await submit('create', { prompt: 'Compare these', input: '{"first":1}' })
  await visible('item-0')
  assert.deepEqual(writes[1][1].items[0].input, { first: 1 })
  await tap('item-0')
  await notice('input')
  await tap('edit')
  await notice('type')
  await tap('close')
  await notice('prompt')
  const close = await page.evaluate(() => {
    const { owner, revision, screen } = window.probe
    return { owner, value: revision + ':' + screen.sheet.close }
  })
  await send(close)
  await tap('start')
  await visible('pause')
  assert.deepEqual(writes.at(-1), ['/' + id + '/actions', { action: 'start' }])
}
