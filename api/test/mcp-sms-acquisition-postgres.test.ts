import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { SmsDirectorySchema, SmsInventorySchema, SmsStatusSchema } from '@nessie/schemas'
import { nessieMcpTools } from '../src/mcp/server.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createSmsApiFixture } from './sms-api-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_synthetic'
const rpcTool = (name: string) => `nessie_clients_sms_${name}`
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
  + '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n'
  + 'xref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n'
  + 'trailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n110\n%%EOF\n').toString('base64')

async function acquisitionFixture(t: test.TestContext) {
  const fixture = await createSmsApiFixture()
  const { app, prisma, organization, project, team, owner, member } = fixture
  t.after(async () => {
    await prisma.agentAccessCredential.deleteMany({ where: { organizationId: organization.id } })
    await fixture.close()
  })
  await prisma.projectMember.createMany({ data: [owner, member].map(user => ({
    projectId: project.id, userId: user.id,
  })) })
  const mint = (userId: string, scopes: Parameters<typeof mintAgentAccessCredential>[1]['scopes']) =>
    mintAgentAccessCredential(prisma, { label: 'SMS MCP fixture', userId, scopes,
      organizationId: organization.id, projectId: project.id, teamId: team.id })
  const scopes = ['clients_read', 'clients_write', 'clients_send'] as const
  const [manager, ordinary, unscoped] = await Promise.all([
    mint(owner.id, [...scopes]), mint(member.id, [...scopes]), mint(owner.id, ['boards_read']),
  ])
  const quote = { id: 'fixture-monthly', organizationId: organization.id, country: 'GB',
    numberType: 'mobile' as const, direction: 'monthly' as const, amount: '5.50', currency: 'EUR',
    expiresAt: new Date(Date.now() + 3600000).toISOString(), carrier: null, mcc: null, mnc: null,
    rateBasis: 'monthly_mobile' as const }
  const payments = new Map<string, string>()
  const cancelled = new Set<string>()
  const payment = (id: string, phoneNumber: string) => ({
    resource_id: id, phone_number: phoneNumber, acquisition_authorized: false,
    state: cancelled.has(id) ? 'ended' as const : 'payment_required' as const,
    checkout_url: cancelled.has(id) ? null : checkoutUrl, paymentQuote: quote,
  })
  fixture.setBilling({
    authority: { quote: async () => [quote], verify: async (request) => {
      assert.equal(request.quoteId, quote.id)
      assert.equal(request.organizationId, organization.id)
      return quote
    } },
    beginNumber: async (id, quoteId, phoneNumber) => {
      assert.equal(quoteId, quote.id)
      assert.equal(payments.get(id) ?? phoneNumber, phoneNumber)
      payments.set(id, phoneNumber)
      return payment(id, phoneNumber)
    },
    numberStatus: async (id) => {
      const phoneNumber = payments.get(id)
      assert.ok(phoneNumber)
      return payment(id, phoneNumber)
    },
  })
  fixture.setCancellation(async (id) => {
    assert.ok(payments.has(id))
    cancelled.add(id)
    return { state: 'ended' }
  })
  const origin = await app.listen({ host: '127.0.0.1', port: Number(process.env.SMS_MCP_FIXTURE_PORT ?? 0) })
  assert.equal((await fetch(`${origin}/api/health`)).status, 200)
  const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        authorization: `Bearer ${token}`, 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15000),
    })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    const event = raw.split('\n').find(line => line.startsWith('data: '))
    assert.ok(event, raw)
    return JSON.parse(event.slice(6)).result
  }
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const result = await rpc(token, 'tools/call', { name: rpcTool(name), arguments: args })
    return { isError: result.isError === true, payload: JSON.parse(result.content[0].text) }
  }
  const inputs = new Map<string, { name: string; args: Record<string, unknown> }>()
  const use = async (name: string, args: Record<string, unknown> = {}, options?: {
    token?: string; refusal?: string
  }) => {
    const variant = args.action ?? args.mode ?? args.validate ?? ''
    inputs.set(`${name}:${variant}`, { name, args })
    const result = await call(options?.token ?? manager.token, name, args)
    assert.equal(result.isError, Boolean(options?.refusal), `${name}: ${JSON.stringify(result.payload)}`)
    if (options?.refusal) assert.equal(result.payload.code, options.refusal, name)
    return result.payload
  }
  const read = async (path: string, method = 'GET') => {
    const response = await fetch(`${origin}/api/v1/comms/sms-administration/${path}`, { method, headers: {
      authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455',
    } })
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body))
    assert.ok(body && typeof body === 'object' && 'data' in body)
    return body.data
  }

  const checkScopes = async (expected: string[]) => {
    assert.deepEqual([...new Set(Array.from(inputs.values(), ({ name }) => name))].sort(), expected.sort())
    await Promise.all(Array.from(inputs.values(), async ({ name, args }) => {
      const refused = await call(unscoped.token, name, args)
      assert.equal(refused.isError, true, name)
      assert.ok(scopes.includes(refused.payload.scope), name)
      if (name === 'team_numbers') return
      const denied = await call(ordinary.token, name, args)
      assert.equal(denied.payload.code, 'SMS_ADMIN_UNAVAILABLE', name)
    }))
  }
  const directory = async () => SmsDirectorySchema.parse(await use('directory'))
  return { fixture, app, prisma, project, ordinary, quote, payments, payment, use, directory, read, checkScopes }
}

dbTest('paired SMS discovery returns the same status, numbers and eligibility as the browser', async t => {
  const { fixture, ordinary, use, directory, read, checkScopes } = await acquisitionFixture(t)
  assert.deepEqual(SmsStatusSchema.parse(await use('team_numbers', { mode: 'status' })), await read('status'))
  const initial = await directory()
  assert.equal(initial.numbers[0]?.id, fixture.number.id)
  const teamNumbers = SmsDirectorySchema.parse(await use('team_numbers', {}, { token: ordinary.token }))
  assert.equal(teamNumbers.numbers[0]?.canManage, false)
  assert.deepEqual(teamNumbers.applications, [])
  assert.ok((await use('countries')).some((row: { country: string }) => row.country === 'CZ'))
  assert.equal((await use('countries', { mode: 'eligibility', country: 'CZ' })).state, 'application')
  assert.equal((await use('register_lookup', { country: 'CZ', number: '00006947' })).match.legalName,
    'Ministerstvo financí')

  await checkScopes(['directory', 'team_numbers', 'countries', 'register_lookup'])
})

dbTest('paired SMS application and evidence routes enforce revision and scope checks', async t => {
  const { fixture, app, prisma, use, directory, read, checkScopes } = await acquisitionFixture(t)
  const { id: applicationId } = await use('application_start', {
    country: 'CZ', businessId: fixture.application.businessId,
  })
  const application = async () => {
    const row = (await directory()).applications.find(item => item.id === applicationId)
    assert.ok(row)
    return row
  }
  const revision = async () => (await prisma.smsApplication.findUniqueOrThrow({
    where: { id: applicationId }, select: { revision: true },
  })).revision
  const fields = { business_name: 'Fixture company' }
  await use('application_save', { validate: false, applicationId, revision: await revision(),
    fields, documentIds: [], registeredCountry: 'GB' })
  fixture.transport.controls.loseNext = 'address'
  await use('application_address_create', {
    applicationId, idempotencyKey: randomUUID(), customerName: 'Fixture company',
    street: '1 Example Street', city: 'London', region: 'London', postalCode: 'SW1A 1AA', country: 'GB',
  }, { refusal: 'ADDRESS_UNCERTAIN' })
  const business = (await directory()).businesses.find(row => row.id === fixture.application.businessId)
  const address = business?.addresses[0]
  assert.ok(address?.operationId)
  assert.equal(address.state, 'uncertain')
  const { id: addressId, operationId: addressOperation } = address
  assert.deepEqual(await use('number_operation_recover', { operationId: addressOperation, action: 'reconcile' }),
    { id: addressId })
  await use('number_operation_recover', { operationId: addressOperation, action: 'resume' },
    { refusal: 'RESUME_UNAVAILABLE' })
  const { id: documentId } = await use('application_document_upload', {
    applicationId, revision: await revision(), name: 'Registered address.pdf', kind: 'address',
    contentType: 'application/pdf', contentBase64: pdf, attributes: { address_sids: [addressId] },
  })
  await use('application_save', { applicationId, revision: await revision(),
    fields, documentIds: [documentId] })
  const uploaded = SmsDirectorySchema.parse(await read('directory')).businesses
    .find(item => item.id === fixture.application.businessId)?.documents.find(item => item.id === documentId)
  assert.equal(uploaded?.hasFile, true)
  assert.deepEqual(uploaded?.attributes.address_sids, [addressId])
  await use('application_save', { validate: false, applicationId, revision: 0, fields, documentIds: [documentId] },
    { refusal: 'REVISION_CHANGED' })
  fixture.transport.controls.loseNext = 'submit'
  const submission = await use('application_action', { action: 'submit', applicationId, revision: await revision(),
    contactEmail: 'legal@example.test', idempotencyKey: randomUUID() })
  assert.equal(submission.state, 'uncertain')
  assert.equal((await use('number_operation_recover', {
    operationId: submission.operationId, action: 'reconcile',
  })).state, 'succeeded')
  await use('application_action', { action: 'refresh', applicationId })
  const submitted = await application()
  assert.equal(submitted.status, 'pending')
  await use('application_action', { action: 'verification_start', applicationId, revision: submitted.revision },
    { refusal: 'HOSTED_IDENTITY_UNAVAILABLE' })
  const refusedVerification = await app.inject({ method: 'POST', url: `/api/v1/comms/sms-administration/applications/${applicationId}/verification`,
    payload: { revision: submitted.revision }, headers: {
      authorization: `Bearer ${fixture.ownerToken}`, origin: 'http://localhost:5455',
    } })
  assert.equal(refusedVerification.statusCode, 503)
  assert.equal(refusedVerification.json().error.code, 'HOSTED_IDENTITY_UNAVAILABLE')
  const disposable = await use('application_start', { country: 'CZ', newBusiness: true })
  await use('application_action', { action: 'cancel', applicationId: disposable.id, revision: 0 })
  assert.equal((await directory()).applications.find(item => item.id === disposable.id)?.status, 'cancelled')

  await checkScopes(['directory', 'application_start', 'application_address_create', 'number_operation_recover',
    'application_document_upload', 'application_save', 'application_action'])
})

dbTest('paired mobile checkout shares payment state with the browser and respects sibling team boundaries', async t => {
  const { fixture, prisma, project, quote, payments, use, directory, read, checkScopes } = await acquisitionFixture(t)
  const source = await use('application_start', { country: 'CZ', businessId: fixture.application.businessId })
  const { id: addressId } = await use('application_address_create', {
    applicationId: source.id, idempotencyKey: randomUUID(), customerName: 'Fixture company',
    street: '1 Example Street', city: 'London', region: 'London', postalCode: 'SW1A 1AA', country: 'GB',
  })
  const approved = fixture.application.id
  const inventory = SmsInventorySchema.parse(await use('inventory', { applicationId: approved }))
  assert.deepEqual((await use('inventory', { applicationId: approved, requireVoice: true })).numbers, [])
  assert.equal(inventory.monthlyQuote?.amount, '5.50')
  const selected = inventory.numbers[0]
  assert.ok(selected)
  const purchase = await use('number_purchase', {
    applicationId: approved, number: selected.number, requireSms: true, requireVoice: false,
    allowCalls: false, addressId,
    name: 'Support SMS', description: '', quoteId: quote.id, idempotencyKey: randomUUID(),
  })
  assert.equal(purchase.checkoutUrl, checkoutUrl)
  assert.equal(purchase.state, 'awaiting_payment')
  const operation = { operationId: purchase.operationId }
  assert.deepEqual(await use('number_operation_recover', { ...operation, action: 'reconcile' }),
    { state: 'awaiting_payment' })
  const status = await use('payment_status', operation)
  assert.equal(status.paymentState, 'payment_required')
  assert.equal(status.checkoutUrl, checkoutUrl)
  assert.deepEqual(status, await read(`operations/${operation.operationId}/payment-status`, 'POST'))
  assert.equal((await use('payment_action', { ...operation, action: 'continue' })).checkoutUrl, checkoutUrl)
  assert.equal((await use('payment_action', { ...operation, action: 'cancel' })).state, 'cancelled')
  assert.equal((await use('payment_status', operation)).paymentState, 'ended')
  assert.equal(payments.size, 1, 'Continuation preserves the original payment operation')
  const purchaseTool = nessieMcpTools().find(tool => tool.name === rpcTool('number_purchase'))
  assert.equal(purchaseTool?.effect, 'write')
  const sibling = await prisma.team.create({ data: { projectId: project.id, name: 'Sibling team' } })
  const allocation = await prisma.smsAllocation.findUniqueOrThrow({ where: { id: fixture.allocation.id } })
  await prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { teamId: sibling.id } })
  const siblingOperation = await prisma.smsOperation.findFirstOrThrow({
    where: { numberId: fixture.number.id, kind: 'acquire' },
  })
  const scoped = await directory()
  assert.ok(!scoped.numbers.some(number => number.id === fixture.number.id))
  assert.ok(!scoped.teams.some(row => row.id === sibling.id))
  assert.ok(scoped.applications.every(row => row.numberId !== fixture.number.id))
  await use('payment_status', { operationId: siblingOperation.id }, { refusal: 'NOT_FOUND' })
  await use('number_operation_recover', { operationId: siblingOperation.id, action: 'reconcile' }, { refusal: 'NOT_FOUND' })
  await use('number_operation_recover', { operationId: siblingOperation.id, action: 'resume' }, { refusal: 'NOT_FOUND' })
  assert.deepEqual((await use('team_numbers')).numbers, [])
  await checkScopes(['application_start', 'application_address_create', 'directory', 'team_numbers', 'inventory',
    'number_purchase', 'number_operation_recover', 'payment_status', 'payment_action'])
})

dbTest('national voice numbers require their own approved application and price', async t => {
  const { fixture, prisma, quote, payments, payment, use, directory, read } = await acquisitionFixture(t)
  const offers = await use('countries', { country: 'CZ' })
  assert.deepEqual(await read('countries/CZ/numbers'), offers)
  assert.equal(offers.incomplete, false)
  assert.ok(offers.numbers.some((row: { numberType: string; sms: boolean; voice: boolean }) =>
    row.numberType === 'national' && !row.sms && row.voice))
  fixture.transport.controls.localRentalTypes = []
  const partial = await use('countries', { country: 'CZ' })
  assert.equal(partial.incomplete, true)
  assert.deepEqual(partial.numbers.map((row: { numberType: string }) => row.numberType), ['mobile'])
  fixture.transport.controls.localRentalTypes = ['local', 'national']
  const national = { country: 'CZ', numberType: 'national' }
  assert.equal((await use('countries', { ...national, mode: 'eligibility' })).state, 'application')
  const { id: applicationId } = await use('application_start', {
    country: 'CZ', businessId: fixture.application.businessId,
  })
  const nationalApplication = await use('application_start', { ...national, businessId: fixture.application.businessId })
  assert.notEqual(nationalApplication.id, applicationId)
  assert.equal((await directory()).applications.find(row => row.id === nationalApplication.id)?.numberType, 'national')
  const nationalInventory = await use('inventory', { applicationId: nationalApplication.id, requireVoice: true })
  assert.deepEqual(nationalInventory.numbers.map((row: { number: string }) => row.number), ['+420910000123'])
  assert.equal(nationalInventory.monthlyQuote, null, 'A GB mobile quote cannot price a CZ national number')
  assert.deepEqual((await use('inventory', { applicationId: nationalApplication.id, requireSms: true })).numbers, [])
  await use('number_purchase', { applicationId: nationalApplication.id, number: '+420910000123',
    name: 'Voice', description: '', quoteId: quote.id, addressId: null, idempotencyKey: randomUUID(),
    requireSms: false, requireVoice: true }, { refusal: 'APPROVAL_REQUIRED' })
  assert.equal(payments.size, 0)
  const nationalRow = await prisma.smsApplication.findUniqueOrThrow({ where: { id: nationalApplication.id } })
  const nationalBundle = 'BU' + randomUUID().replaceAll('-', '')
  const bundles = fixture.transport.resources.bundles
  bundles.set(nationalBundle, { ...bundles.get(fixture.transport.bundleSid),
    sid: nationalBundle, regulation_sid: nationalRow.regulationSid })
  await prisma.smsApplication.update({ where: { id: nationalRow.id }, data: { status: 'approved', bundleSid: nationalBundle } })
  const nationalQuote = { ...quote, id: 'fixture-national', country: 'CZ', numberType: 'national' as const,
    rateBasis: 'monthly_number' as const }
  fixture.setBilling({
    authority: { quote: async () => [nationalQuote], verify: async ({ country, numberType, quoteId }) => {
      assert.deepEqual({ country, numberType, quoteId }, { ...national, quoteId: nationalQuote.id })
      return nationalQuote
    } },
    beginNumber: async (id, quoteId, phoneNumber) => {
      assert.equal(quoteId, nationalQuote.id)
      return { ...payment(id, phoneNumber), paymentQuote: nationalQuote }
    },
    numberStatus: async () => { throw new Error('Unexpected status request') },
  })
  const voiceOffer = await use('inventory', { applicationId: nationalRow.id, requireVoice: true })
  assert.equal(voiceOffer.monthlyQuote.id, nationalQuote.id)
  const voicePurchase = await use('number_purchase', { applicationId: nationalRow.id,
    number: voiceOffer.numbers[0].number, name: 'Calls', description: '', quoteId: voiceOffer.monthlyQuote.id,
    addressId: null, requireSms: false, requireVoice: true, idempotencyKey: randomUUID() })
  assert.equal(voicePurchase.state, 'awaiting_payment')
  const held = await prisma.smsNumber.findUniqueOrThrow({ where: { id: voicePurchase.id } })
  assert.deepEqual([held.smsCapable, held.voiceCapable, held.voiceAllowed], [false, true, false])
  assert.equal(fixture.transport.requests.some(row => row.method === 'POST'
    && row.path.endsWith('/IncomingPhoneNumbers.json')), false, 'An open checkout does not acquire a number')

})
