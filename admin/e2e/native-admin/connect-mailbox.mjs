import assert from 'node:assert/strict'

export async function checkMailboxSetup({ page, base, fixtures, visible, tap, notice }) {
  const path = base + '/admin/email-addresses/new'
  const mailbox = '34560000-1111-4123-8891-000000000000'
  const address = 'letters@example.test'
  const input = { address, password: 'synthetic-only', label: 'Letters', username: '',
    imapHost: 'incoming.example.test', smtpHost: 'outgoing.example.test', imapPort: '', smtpPort: '' }
  const write = []
  const reads = []
  const signed = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  const refuse = route => route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access denied.' } } })
  await page.route('**/api/v1/comms/email-signature/catalog', route =>
    reply(route, { signatureId: null, canManageOrganization: true, canManageTeam: true,
      canChoose: true, templates: [], images: [] }))
  await page.route('**/api/v1/identity/accounts?scope=*', route => reply(route, { accounts: [] }))
  await page.route('**/api/v1/comms/providers', route => reply(route, { providers: [] }))
  await page.route('**/api/v1/comms/mailbox-connections/discover', route => {
    reads.push(route.request().postDataJSON())
    return refuse(route)
  })
  await page.route('**/api/v1/comms/mailbox-connections', route => {
    const { password, ...values } = route.request().postDataJSON()
    write.push({ ...values, entered: password === input.password })
    if (write.length === 1) return refuse(route)
    return reply(route, { ...values, id: mailbox })
  })
  await page.route('**/api/v1/comms/endpoints', route => {
    signed.push(route.request().postDataJSON())
    return refuse(route)
  })
  await page.route('**/api/v1/identity/accounts/mailbox%3A' + mailbox + '/agents', route =>
    reply(route, { subjectId: 'mailbox:' + mailbox, canManage: true, rule: 'listed',
      manageReason: null, toolsLabel: 'Mail', agents: [] }))
  const submit = (id, values) => page.waitForFunction(({ id, values }) => {
    const { owner, revision, screen, act } = window.probe
    const button = screen.items?.find(row => row.id === id)
    if (!button?.run || !owner || button.disabled) return false
    act(owner, 'admin', revision + ':' + button.run + ':' + JSON.stringify(values))
    return true
  }, { id, values })
  await page.goto(path)
  await visible('address')
  await submit('address', { address: 'missing-domain' })
  await page.waitForFunction(() => window.probe.screen.items.some(i => i.id === 'address' && i.value === 'missing-domain'))
  await submit('continue', { address: 'missing-domain' })
  await visible('failure')
  assert.equal(reads.length, 0)
  await submit('continue', { address })
  await visible('imapHost')
  assert.deepEqual(reads[0], { email: address, scope: 'team', teamId: fixtures.teamId })
  await tap('imapSecurity', 'tls')
  await page.waitForFunction(() => window.probe.screen.items.some(i => i.id === 'imapSecurity' && i.selected === 'tls'))
  await submit('connect', { ...input, password: '' })
  await page.waitForFunction(() => window.probe.screen.items.some(i => i.id === 'password' && i.error))
  assert.equal(write.length, 0)
  await submit('connect', input)
  await page.waitForFunction(() => window.probe.screen.items.some(i => i.id === 'failure')
    && window.probe.screen.items.some(i => i.id === 'label' && i.value === 'Letters'))
  assert.equal(await page.evaluate(value => JSON.stringify(window.probe.screen).includes(value), input.password), false)
  assert.deepEqual(write[0], { address, label: input.label, imapHost: input.imapHost, smtpHost: input.smtpHost,
    imapSecurity: 'tls', scope: 'team', teamId: fixtures.teamId, entered: true })
  await submit('connect', input)
  await visible('lead')
  await tap('continue')
  await tap('enroll')
  await visible('error')
  assert.deepEqual(signed, [{ mailboxConnectionId: mailbox }])
  await page.goto(path + '?clients=1')
  await submit('continue', { address })
  await submit('connect', input)
  await visible('enroll')
  assert.equal(write[2].clientsOnly, true)
  assert.equal(write[2].teamId, fixtures.teamId)
  assert.equal(write[2].imapSecurity, undefined)
  const owners = new Set()
  await page.route('**/api/v1/identity/accounts?scope=*', route => {
    owners.add(new URL(route.request().url()).searchParams.get('scope'))
    return reply(route, { accounts: [] })
  })
  await page.route('**/api/v1/integrations/apps?locked=true', route => reply(route, { apps: [] }))
  await page.goto(base + '/admin/connections')
  await visible('empty')
  assert.deepEqual(owners, new Set(['organisation', 'team:' + fixtures.teamId]))
  await tap('connect')
  await notice('address')
  await tap('back')
  await page.waitForFunction(() => !window.probe.screen.sheet)
}
