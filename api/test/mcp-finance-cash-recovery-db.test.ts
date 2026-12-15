import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashReportPageSchema } from '@nessie/schemas/finance-cash-reports'

import { createPolicyRule, deletePolicyRule } from '../src/services/policy-rules.js'
import { financeMcpDbAvailable, openFinanceMcpFixture, type FinanceMcpCredential } from './fixtures/finance-mcp-journey.js'

const dbTest = financeMcpDbAvailable ? test : test.skip

dbTest('cash recovery withholds frozen export metadata when source access ends', { timeout: 900_000 }, async t => {
  const fixture = await openFinanceMcpFixture()
  const { prisma, person, supplierId, organizationId, teamId } = fixture
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (credential: FinanceMcpCredential) => {
    const client = new Client({ name: 'Finance recovery', version: '1' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { authorization: 'Bearer ' + fixture.tokens[credential] } },
    }))
    return client
  }
  const [writer, reader, sibling, noFinance] = await Promise.all(
    (['full', 'readOnly', 'sibling', 'noFinance'] as const).map(connect))
  const change = async (client: Client, key: string) => {
    const result = await client.callTool({ name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_finance_operation_get', arguments: { mode: 'change', key } } }, undefined, { timeout: 300_000 })
    const answer = result.content[0]
    assert.ok(answer?.type === 'text')
    return { isError: result.isError === true, data: JSON.parse(answer.text) as Record<string, unknown> }
  }
  const period = { since: '2026-01-01', until: new Date().toISOString().slice(0, 10) }
  const reports = '/api/v1/finance/cash/reports'
  const freeze = async (key: string) => {
    const response = await person('POST', reports + '/exports', { key, command: period })
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return (response.body?.data as { resultId: string }).resultId
  }
  const history = async () => {
    const response = await person('GET', reports + '?' + new URLSearchParams(period))
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return FinanceCashReportPageSchema.parse(response.body?.data).exports.map(row => row.id)
  }
  const download = (id: string) => person('GET', reports + '/exports/' + id + '/json')
  const absent = (key: string) => ({ isError: false, data: { key, committed: false } })
  const key = randomUUID()
  const exportId = await freeze(key)
  assert.ok((await history()).includes(exportId))
  const original = await download(exportId)
  assert.equal(original.status, 200)
  assert.ok(original.body?.receivables, 'This export actually includes protected receivables')
  assert.equal((await change(reader!, key)).data.resultId, exportId)
  assert.deepEqual(await change(sibling!, key), absent(key))
  const missingScope = await change(noFinance!, key)
  assert.equal(missingScope.isError, true)
  assert.equal(missingScope.data.scope, 'finance_read')
  assert.equal(JSON.stringify(missingScope).includes(exportId), false)

  const sponsor = await prisma.agentAccessCredential.findUniqueOrThrow({
    where: { id: fixture.credentialIds.full }, select: { userId: true },
  })
  const held = await fixture.lockAudit()
  const pending = change(writer!, key)
  let denyId: string | undefined
  try {
    try {
      await held.blocked()
      denyId = (await createPolicyRule(prisma, { organizationId, scope: 'team', scopeId: teamId,
        resourceType: 'finance_invoice', action: 'view', effect: 'deny', priority: 100, createdBy: sponsor.userId,
        bindings: [{ actorType: 'user', actorId: sponsor.userId }] })).id
    } finally { await held.release() }
    const withheld = await pending
    assert.equal(withheld.isError, true)
    assert.equal(withheld.data.code, 'FINANCE_CASH_NOT_FOUND', JSON.stringify(withheld))
    assert.equal('resultId' in withheld.data || 'committedAt' in withheld.data, false)
    assert.deepEqual(await change(reader!, key), absent(key))
    assert.equal((await history()).includes(exportId), false)
    const refused = await download(exportId)
    assert.equal(refused.status, 404)
    assert.deepEqual(refused.body, (await download(randomUUID())).body)

    const cashKey = randomUUID()
    const cashId = await freeze(cashKey)
    assert.deepEqual(await history(), [cashId])
    assert.equal((await download(cashId)).body?.receivables, null)
    assert.equal((await change(reader!, cashKey)).data.resultId, cashId)

    const billKey = randomUUID()
    const bill = await person('POST', '/api/v1/finance/cash/payables', { key: billKey, command: {
      action: 'bill', supplierId, reference: 'Recovery test', issuedOn: period.until, dueOn: period.until,
      money: { currency: 'GBP', amount: '40.00' },
    } })
    assert.equal(bill.status, 200, JSON.stringify(bill.body))
    const billId = (bill.body?.data as { resultId: string }).resultId
    await fixture.revoke('full')
    assert.equal((await change(reader!, billKey)).data.resultId, billId, 'The sponsor retains own-key recovery')
    assert.deepEqual(await change(sibling!, billKey), absent(billKey))
  } finally {
    await pending.catch(() => undefined)
    if (denyId) await deletePolicyRule(prisma, denyId, organizationId)
  }
  assert.equal((await change(reader!, key)).data.resultId, exportId)
  assert.deepEqual((await download(exportId)).body, original.body, 'The original export is available again intact')
})
