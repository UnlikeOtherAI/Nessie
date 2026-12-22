import assert from 'node:assert/strict'

export async function checkMailbox({ page, base, fixtures, tap, command, send, visible, notice }) {
  const { mail, agent } = fixtures
  const address = base + '/admin/agents/' + agent.id + '/mailbox'
  mail.enabled = true
  const close = async () => {
    await page.evaluate(() => {
      const { act, screen, owner, revision } = window.probe
      act(owner, 'admin', revision + ':' + screen.sheet.close)
    })
    await page.waitForFunction(() => !window.probe.screen.sheet)
  }
  await page.goto(address + '?conversation=' + mail.thread + '&message=' + mail.message)
  await notice('body-' + mail.message)
  const items = await page.evaluate(() => window.probe.screen.sheet.items)
  const html = items.find(item => item.kind === 'mailBody')
  assert.equal(html.checked, false)
  assert.ok(html.detail && html.html.includes('data-blocked-src='))
  assert.equal(items.find(item => item.kind === 'mailFile')?.label, 'Proof.pdf')
  assert.ok(!items.some(item => ['spam', 'block'].includes(item.id)))
  await close()
  const action = await command('search')
  await send({ ...action, value: action.value + ':' + JSON.stringify({ 'query-inbox': 'review' }) })
  await visible('result-0')
  await tap('result-0')
  await notice('body-' + mail.message)
  await close()
  await tap('folder', 'spam')
  await visible('retention')
  assert.ok(!await page.evaluate(() => window.probe.screen.items.some(item => item.id === 'search')))
  assert.deepEqual(mail.writes, [])
  mail.manage = true
  await page.goto(address + '?mailboxFilter=quarantine')
  await tap('thread-0')
  await notice('held')
  await tap('release')
  await visible('notice')
  assert.deepEqual(mail.writes, ['/messages/' + mail.message + '/release'])
}
