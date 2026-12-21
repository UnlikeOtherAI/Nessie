import assert from 'node:assert/strict'

export async function checkPublishing({ page, fixtures, base, tap, visible, command, send, notice }) {
  const { publishing, agent } = fixtures
  const address = base + '/admin/agents/' + agent.id + '/publish'
  publishing.active = true
  await page.goto(address)
  await visible('denied')
  assert.equal(publishing.inventoryReads, 0)
  publishing.allowed = true
  await page.goto(address)
  await visible('listing-name')
  const row = id => page.evaluate(id => {
    const screen = window.probe.screen
    return (screen.sheet ?? screen).items.find(item => item.id === id)
  }, id)
  assert.deepEqual((await row('audience')).choices.map(choice => choice.id), ['team', 'organization'])
  await tap('documentIds-show')
  await visible('documentIds-1')
  assert.ok(!(await row('documentIds-1')).run)
  await tap('picture')
  await visible('affirm')
  const submit = async () => {
    const action = await command('prepare')
    await send({ ...action, value: action.value + ':' + JSON.stringify({
      'listing-name': 'Art assistant', 'listing-summary': 'Illustrations',
      'listing-role': 'Illustrator', 'listing-description': 'Prepares illustrations.',
    }) })
  }
  await submit()
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'affirm' && row.detail))
  assert.equal(publishing.draft, null)
  await tap('affirm')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'affirm' && row.checked))
  await submit()
  await visible('blockers')
  assert.equal(publishing.draft.listing.name, 'Art assistant')
  assert.equal(publishing.draft.showPublisher, false)
  assert.equal(publishing.draft.selection.pictureAffirmed, true)
  assert.equal(publishing.draft.selection.documentIds.length, 1)
  assert.ok(!(await row('publish')).run)
  await tap('item-' + publishing.item)
  await notice('studio-help')
  assert.ok(!(await row('studio-decision')).run)
  await tap('show', 'changes')
  await notice('private')
  assert.match((await row('text')).value, /- Check Art with Jo\.\n\+ Check Art\./)
  await tap('studio-passage')
  await notice('studio-passage-text')
  await tap('studio-decision')
  await page.waitForFunction(() => window.probe.screen.sheet?.items.some(row => row.id === 'studio-decision'
    && row.run && /Undo/i.test(row.label)))
  assert.deepEqual(publishing.writes, [{ keep: true }])
  await tap('close')
  await command('publish')
  await tap('discard')
  await notice('warning')
  await tap('cancel')
  await command('publish')
  assert.deepEqual(publishing.writes, [{ keep: true }])
}
