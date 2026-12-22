import assert from 'node:assert/strict'

export async function checkSignatures({ page, base, visible, tap, notice, form }) {
  let admin = true
  const edited = []
  const path = '**/api/v1/comms/email-signature'
  const picture = '55660000-4444-4111-8000-000000000000'
  const reply = (route, data) => route.fulfill({ json: { data } })
  const details = { template: { design: null, bodyMarkdown: '', updatedAt: null, applyToAll: false },
    coverage: { signing: 0, addresses: 2 }, fields: [{ id: 'title', label: 'Role', position: 1, key: 'POSITION' }] }
  await page.route(path, route => reply(route, { ...details, canManage: admin }))
  await page.route(path + '/catalog', route => reply(route, { signatureId: null, canManageOrganization: admin,
    canManageTeam: true, canChoose: true, templates: [], images: [] }))
  await page.route(path + '/template', route => {
    const patch = route.request().postDataJSON()
    edited.push(patch)
    details.template = { ...patch, updatedAt: '2026-12-21T12:00:00Z' }
    return reply(route, details.template)
  })
  await page.route('**/api/attachments/' + picture, route => route.fulfill({ status: 404 }))
  await page.route('**/api/v1/identity/accounts?scope=*', route => reply(route, { accounts: [] }))
  await page.route('**/api/v1/comms/providers', route => reply(route, { providers: [] }))
  const url = base + '/admin/email-addresses'
  await page.goto(url)
  await tap('connect-personal')
  await tap('icloud')
  await notice('address')
  await tap('back')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  await tap('tabs', 'signature')
  await tap('design', 'simple')
  await visible('preview')
  const editor = () => page.evaluate(() => window.probe.screen.items.find(row => row.id.startsWith('body-')))
  const body = await editor()
  assert.equal(body.richText, true)
  const draft = '**Studio**\n{FULL_NAME}'
  await form(body.id, { [body.id]: draft })
  await page.waitForFunction(draft => window.probe.screen.items.some(row => row.value === draft), draft)
  await tap('editor', 'raw')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'editor' && row.selected === 'raw'))
  assert.equal((await editor()).richText, false)
  assert.equal((await editor()).value, draft)
  await tap('editor', 'visual')
  await tap('all')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'all' && row.checked))
  await tap('upload-logo')
  await notice('pick-logo')
  const receipt = data => page.waitForFunction(data => {
    const { screen, owner, revision, act } = window.probe
    const picker = screen.sheet.items.find(row => row.id === 'pick-logo')
    if (!picker?.run || (!data.picked && !picker.selected)) return false
    const payload = data.picked ? data : { ...data, attempt: picker.selected }
    act(owner, 'admin', revision + ':' + picker.run + ':' + JSON.stringify(payload))
    return true
  }, data)
  await receipt({ picked: true })
  await receipt({ attachmentId: picture })
  await visible('remove-logo')
  await tap('save')
  await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'discard'))
  assert.equal(edited.length, 1)
  assert.equal(edited[0].design.logo.attachmentId, picture)
  assert.equal(edited[0].applyToAll, true)
  assert.equal(edited[0].bodyMarkdown, draft)
  await tap('remove-logo')
  await tap('discard')
  await visible('remove-logo')
  admin = false
  await page.goto(url + '?tab=signature')
  await visible('library')
  assert.ok(await page.evaluate(() => window.probe.screen.items.every(row => !['save', 'upload-logo', 'editor'].includes(row.id))))
  await tap('library', 'team')
  await visible('save')
  assert.equal(edited.length, 1)
}
