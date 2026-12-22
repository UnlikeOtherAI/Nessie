import assert from 'node:assert/strict'

export async function checkTodos({ page, tap, visible, command, send, notice, fixtures, base }) {
  const { dm, todo, template, changes } = fixtures.todos
  const address = base + '/admin/agents/' + todo.agentId
  const submit = async (id, values) => {
    const fields = await page.evaluate(() => Object.fromEntries(window.probe.screen.sheet.items
      .filter(item => item.form && item.value !== undefined).map(item => [item.id, item.value])))
    const action = await command(id)
    await send({ ...action, value: action.value + ':' + JSON.stringify({ ...fields, ...values }) })
  }
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  await page.goto(address + '/todos/' + todo.id + '?tab=todos')
  await visible('channel')
  const channels = await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'channel').choices)
  assert.deepEqual(channels.map(row => row.label), ['#Studio'])
  await tap('status-1', 'running')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'status-1' && row.selected === 'running'))
  assert.deepEqual(changes.at(-1).body, { status: 'running' })
  const started = page.waitForResponse(response => response.url().endsWith('/run'))
  await tap('run')
  await started
  assert.deepEqual(changes.at(-1).body, { channelId: dm })
  await tap('make')
  await notice('save')
  await tap('add')
  await notice('todo-0-title-1')
  await submit('save', { 'todo-0-title-1': 'Finish', 'todo-0-instructions-1': 'Send the proof.' })
  await closed()
  assert.equal(changes.at(-1).body.visibility, 'private')
  assert.equal(changes.at(-1).body.steps.length, 2)
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'status-1' || row.id === 'run'))
  await page.goto(address + '/todo-templates/' + template.id)
  await tap('edit')
  await notice('todo-0-name')
  await submit('todo-0-name', { 'todo-0-name': 'Proofread twice' })
  await page.waitForFunction(() => window.probe.screen.title === 'Proofread twice')
  assert.equal(changes.at(-1).body.version, 2)
  await tap('dismiss')
  await closed()
  await tap('schedule')
  await notice('hours')
  await submit('create', { hours: '6' })
  await closed()
  assert.deepEqual(changes.at(-1).body.config, { interval_minutes: 360, todoTemplateId: template.id })
  assert.equal(changes.at(-1).body.targetChannelId, dm)
  await tap('copy')
  await notice('save')
  await submit('save', {})
  await page.waitForFunction(() => location.pathname.includes('/todos/'))
  assert.deepEqual(changes.at(-1).body, { visibility: 'private', templateId: template.id })
}
