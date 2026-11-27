import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashRecoveryCapabilitySchema, FinanceCashRecoveryResultSchema } from '@nessie/schemas/finance-cash-recovery'

import { deletePolicyRule } from '../src/services/policy-rules.js'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const dbTest = financeMcpDbAvailable ? test : test.skip
const base = '/api/finance/cash/operations'
const grants = '/api/policy/rules'
const operationTool = 'nessie_finance_cash_operation_get'

dbTest('an explicitly granted successor can read a typed cash effect by key', { timeout: 900_000 }, async t => {
  const fixture = await openFinanceMcpFixture({ withSuccessor: true })
  const { prisma, teamId, siblingTeamId, organizationId, person, recoveryPerson, supplierId, accountId } = fixture
  assert.ok(recoveryPerson)
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'Finance successor recovery', version: '1' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl),
      { requestInit: { headers: { authorization: 'Bearer ' + token } } }))
    return client
  }
  const successor = await connect(recoveryPerson.credential.token)
  const sibling = await connect(fixture.tokens.sibling)
  const noFinance = await connect(fixture.tokens.noFinance)
  const lookup = (key: string) => recoveryPerson.person('GET', base + '/' + key)
  const capability = async () => {
    const answer = await recoveryPerson.person('GET', base + '/capability')
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    return FinanceCashRecoveryCapabilitySchema.parse(answer.body?.data)
  }
  const run = async (client: Client, key: string, name = operationTool) => {
    const result = await client.callTool({ name: 'nessie_tool_run_read', arguments: { name, arguments: { key } } },
      undefined, { timeout: 300_000 })
    const text = result.content[0]
    assert.ok(text?.type === 'text')
    return { isError: result.isError === true, data: JSON.parse(text.text) as Record<string, unknown> }
  }
  const rule = (resourceType: string, scope = 'team', scopeId = teamId) => ({
    resourceType, action: 'view', scope, scopeId, effect: 'allow', priority: 100,
    bindings: [{ actorType: 'user', actorId: recoveryPerson.userId }],
  })
  const grant = async (type: string) => {
    const response = await person('POST', grants, rule(type))
    assert.equal(response.status, 201, JSON.stringify(response.body))
    return (response.body?.data as { id: string }).id
  }
  const today = new Date().toISOString().slice(0, 10)
  const billKey = randomUUID()
  const saved = await person('POST', '/api/finance/cash/payables', { key: billKey, command: {
    action: 'bill', supplierId, reference: 'Successor recovery', issuedOn: today, dueOn: today,
    money: { currency: 'GBP', amount: '40.00' },
  } })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const billId = (saved.body?.data as { resultId: string }).resultId
  const paymentKey = randomUUID()
  const payment = await person('POST', '/api/finance/cash/payables', { key: paymentKey, command: {
    action: 'payment', billId, expectedRevision: 1, accountId, date: today, amount: '10.00', reference: 'Recovery payment',
  } })
  assert.equal(payment.status, 200, JSON.stringify(payment.body))
  const exportKey = randomUUID(), reports = '/api/finance/cash/reports/exports'
  const exported = await person('POST', reports, { key: exportKey, command: { since: today, until: today } })
  assert.equal(exported.status, 200)
  const exportId = (exported.body?.data as { resultId: string }).resultId
  assert.ok((await person('GET', reports + '/' + exportId + '/json')).body?.receivables)

  const recovery = 'finance_cash_recovery'
  assert.equal((await person('POST', grants, rule(recovery, 'organization', organizationId))).status, 403)
  assert.equal((await person('POST', grants, rule(recovery, 'team', siblingTeamId))).status, 403)
  const denied = await lookup(billKey)
  assert.equal(denied.status, 404)
  assert.equal((await capability()).available, false)
  const successorGrant = await grant(recovery)
  assert.deepEqual(await lookup(billKey), denied, 'Recovery grant by itself cannot read the bill')
  const viewGrant = await grant('finance_cash')
  assert.equal((await capability()).available, true)
  const missing = await lookup(randomUUID())
  assert.deepEqual(missing, denied)
  const own = await run(successor, billKey, 'nessie_finance_change_get')
  assert.deepEqual(own.data, { key: billKey, committed: false })
  assert.equal(own.isError, false)
  const bill = await lookup(billKey)
  assert.equal(bill.status, 200, JSON.stringify(bill.body))
  const receipt = FinanceCashRecoveryResultSchema.parse(bill.body?.data)
  assert.deepEqual(receipt.effect, { action: 'payable.bill', target: { kind: 'bill', id: billId, supplierId } })
  assert.deepEqual((await run(successor, billKey)).data, receipt)
  assert.deepEqual((await run(successor, paymentKey)).data.effect,
    { action: 'payable.payment', target: { kind: 'bill', id: billId, supplierId } })
  assert.equal((await run(sibling, billKey)).data.code, 'FINANCE_CASH_NOT_FOUND')
  assert.equal((await run(noFinance, billKey)).data.scope, 'finance_read')
  assert.deepEqual(await lookup(exportKey), denied)
  const nativeGrants = await Promise.all(['finance_invoice', 'finance_credit', 'finance_settlement'].map(grant))
  assert.deepEqual((await run(successor, exportKey)).data.effect,
    { action: 'report.export', target: { kind: 'report', id: exportId } })
  const originalDownload = await recoveryPerson.person('GET', reports + '/' + exportId + '/json')
  assert.ok(originalDownload.status >= 400)
  assert.equal('receivables' in (originalDownload.body ?? {}), false)
  await deletePolicyRule(prisma, nativeGrants[0]!, organizationId)
  assert.deepEqual(await lookup(exportKey), denied)

  // An idempotency row from before typed references can still be read only by its original actor.
  const book = await prisma.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId: { organizationId, teamId } }, select: { id: true },
  })
  const original = await prisma.financeCashMutation.findUniqueOrThrow({
    where: { bookId_key: { bookId: book.id, key: billKey } }, select: { actorId: true, inputHash: true },
  })
  const legacyKey = randomUUID()
  await prisma.financeCashMutation.create({ data: { ...original, bookId: book.id, key: legacyKey, resultId: billId } })
  assert.deepEqual(await lookup(legacyKey), denied)
  const owner = await connect(fixture.tokens.readOnly)
  assert.equal((await run(owner, legacyKey, 'nessie_finance_change_get')).data.resultId, billId)

  const held = await fixture.lockAudit()
  const pending = run(successor, billKey)
  try {
    await held.blocked()
    await deletePolicyRule(prisma, successorGrant, organizationId)
  } finally { await held.release() }
  const withheld = await pending
  assert.deepEqual(withheld, await run(successor, randomUUID()))
  assert.equal(withheld.data.code, 'FINANCE_CASH_NOT_FOUND')
  assert.deepEqual(await lookup(billKey), denied)
  assert.equal((await capability()).available, false)
  await deletePolicyRule(prisma, viewGrant, organizationId)
})
