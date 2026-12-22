import assert from 'node:assert/strict'

export async function checkOrganisation({ base, page, tap, form, visible, notice }) {
  const path = '/admin/organisation'
  const org = { id: 'aa000000-0000-4000-8000-111111111111', name: 'Example Studio', role: 'member',
    administration: { status: 'denied' }, logoAttachmentId: null, nameManagedExternally: true, theme: null }
  const updates = []
  const zones = []
  const settings = '/api/v1/workflows/settings/scoped'
  await page.route('**/api/v1/identity/organizations/current', route => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const input = request.postDataJSON()
      updates.push(input)
      Object.assign(org, input)
    }
    return route.fulfill({ json: { data: org } })
  })
  await page.route('**' + settings + '**', route => {
    const request = route.request()
    if (request.method() === 'PUT' && request.postDataJSON().scope !== 'user') zones.push(request.postDataJSON())
    return route.fulfill({ json: { data: { settings: [] } } })
  })
  await page.goto(base + path)
  await visible('access')
  assert.deepEqual(updates, [])
  org.role = 'owner'
  org.administration.status = 'allowed'
  await page.goto(base + path)
  await visible('time-organization')
  await tap('logo')
  await notice('photo-picker')
  await tap('exit-panel')
  await form('save', { name: '  Blue Studio  ' })
  await page.waitForFunction(() => window.probe.screen.items.find(item => item.id === 'status')?.label === 'Saved')
  assert.deepEqual(updates, [{ name: 'Blue Studio' }])
  const write = page.waitForResponse(response => response.request().method() === 'PUT'
    && response.url().includes('/settings/scoped') && response.request().postDataJSON().scope !== 'user')
  await tap('time-organization', 'Europe/Prague')
  await write
  assert.equal(zones[0]?.scope, 'organization')
  assert.equal(zones[0]?.value?.timeZone, 'Europe/Prague')
  await tap('tabs', 'appearance')
  await visible('checks')
  await tap('surface')
  await form('hex', { hex: '#000' })
  await page.waitForFunction(() => window.probe.screen.sheet?.items.find(item => item.id === 'sample')?.label === '#000000')
  await form('apply', { hex: '#000' })
  await page.waitForFunction(() => window.probe.screen.items.some(item => item.id.startsWith('check-') && item.tone === 'danger'))
  await tap('surface')
  await form('apply', { hex: '#FFF' })
  await visible('remove')
  assert.equal(updates.length, 2)
  assert.equal(updates[1].theme.surface, '#ffffff')
  await tap('remove')
  await notice('warning')
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.equal(updates.length, 2)
  await tap('remove')
  await tap('confirm')
  await visible('new-theme')
  assert.deepEqual(updates[2], { theme: null })
}
