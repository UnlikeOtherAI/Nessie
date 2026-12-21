import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashPageSchema, FinanceCashReceiptDetailSchema, FinanceCashReceiptProposalSchema,
  FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { FinancePayablePageSchema, FinancePayableProposalSchema,
  type FinancePayableCommand } from '@nessie/schemas/finance-payables'

import { FinanceNativeApplicationProposalSchema, FinanceNativeSettlementProposalSchema,
  FinanceNativeSettlementReviewSchema } from '@nessie/schemas/finance-native-settlement'
import { FinanceIssuerConfigurationSchema, type FinanceNativeAllocationSource } from '@nessie/schemas'
import { FinanceDebtAdjustmentProposalSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceCashReceiptCategorySchema } from '@nessie/schemas/finance-cash-receipt-category'

import { openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const section = 'finance-cash'
const tools = {
  save: 'nessie_finance_cash_save', changes: 'nessie_finance_operation_get',
  receipt: 'nessie_finance_receipt_get', list: 'nessie_finance_cash_list',
  suggest: 'nessie_finance_receipt_category_suggest',
  operations: 'nessie_finance_operation_list',
  proposal: 'nessie_finance_proposal_get', cancel: 'nessie_finance_proposal_cancel',
}

const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL)
const readbackDb = Boolean(database && database.hostname === '127.0.0.1'
  && database.pathname.startsWith('/clients_finance_journey_mcp') && !process.env.CI)

test('paired supplier saves keep existing references and distinguish vendors with the same name', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const fixture = await openFinanceMcpFixture()
  const client = new Client({ name: 'Supplier deduplication acceptance', version: '1.0.0' })
  t.after(async () => {
    try { await client.close() } finally { await fixture.close() }
  })
  await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${fixture.tokens.full}` } },
  }))
  const input = { action: 'supplier', name: 'Workshop Parts', reference: 'VAT-23' }
  const save = (command = input, key = randomUUID()) => fixture.person('POST', '/api/v1/finance/cash', { key, command })
  const key = randomUUID()
  const original = await save(input, key)
  assert.equal(original.status, 200)
  const { resultId } = FinanceCashResultSchema.parse(original.body?.data)
  assert.deepEqual(await save(input, key), original)
  const duplicate = { ...input, name: ' workshop  parts ', reference: 'vat-23' }
  const mcp = await client.callTool({ name: 'nessie_tool_run_write', arguments: {
    name: tools.save, arguments: { key: randomUUID(), command: duplicate },
  } })
  assert.equal(mcp.isError, true)
  assert.ok(mcp.content[0]?.type === 'text')
  const refused = JSON.parse(mcp.content[0].text)
  assert.equal(refused.code, 'FINANCE_CASH_DUPLICATE_SUPPLIER')
  assert.equal(refused.supplierId, resultId)
  const referenceCollision = await save({ ...input, name: 'Another workshop' })
  assert.equal(referenceCollision.status, 409)
  assert.match(JSON.stringify(referenceCollision.body), /FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT/)
  const distinct = await save({ ...input, reference: 'VAT-27' })
  assert.equal(distinct.status, 200)
  assert.notEqual(FinanceCashResultSchema.parse(distinct.body?.data).resultId, resultId)
  const ambiguous = await save({ ...input, reference: '' })
  assert.equal(ambiguous.status, 409)
  assert.match(JSON.stringify(ambiguous.body), /FINANCE_CASH_DUPLICATE_SUPPLIER/)
  assert.ok(!JSON.stringify(ambiguous.body).includes(resultId))
  const supplierBook = await fixture.prisma.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { organizationId: fixture.organizationId, teamId: fixture.teamId, entityKey: 'default' } },
  })
  assert.equal(await fixture.prisma.financeCashSupplier.count({
    where: { bookId: supplierBook.id, name: input.name },
  }), 2)
})

test('paired payable proposals recover and record six approvals through signed Finance routes', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const fixture = await openFinanceMcpFixture({
    cashOnly: true,
    port: process.env.NESSIE_API_PORT ? Number(process.env.NESSIE_API_PORT) : undefined,
  })
  const client = new Client({ name: 'Payable approval acceptance', version: '1.0.0' })
  t.after(async () => {
    try { await client.close() } finally { await fixture.close() }
  })
  const proposer = 'nessie_finance_payable_propose'
  const firstKey = randomUUID()
  let lostProposal = false
  await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${fixture.tokens.full}` } },
    fetch: async (url, init) => {
      const response = await fetch(url, init)
      if (lostProposal || typeof init?.body !== 'string') return response
      const request = JSON.parse(init.body)
      const args = request.params?.arguments
      if (request.method !== 'tools/call' || args?.name !== proposer || args.arguments?.key !== firstKey)
        return response
      assert.ok(response.ok)
      await response.arrayBuffer()
      lostProposal = true
      throw new Error('Dropped payable proposal response')
    },
  }))
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 })
    const content = result.content[0]
    assert.ok(content?.type === 'text')
    assert.equal(Boolean(result.isError), false, content.text)
    return JSON.parse(content.text)
  }
  const run = (effect: 'read' | 'write', name: string, args: Record<string, unknown>) =>
    call(`nessie_tool_run_${effect}`, { name, arguments: args })
  const section = await call('nessie_tool_section_get', { section: 'finance-payables' })
  assert.equal(section.tools.find((tool: { name: string }) => tool.name === proposer)?.effect, 'write')
  const [descriptor] = (await call('nessie_tool_section_get', { tools: [proposer] })).tools
  assert.equal(descriptor?.effect, 'write')
  for (const action of ['bill', 'payment', 'credit', 'reversal', 'reverseCredit', 'voidBill'])
    assert.ok(JSON.stringify(descriptor.inputSchema).includes(`"${action}"`), action)

  const route = '/api/v1/finance/proposals'
  const payable = '/api/v1/finance/cash/payables?supplierId=' + fixture.supplierId
  const date = '2026-01-02'
  const readBill = async (billId?: string) => {
    const result = await fixture.person('GET', payable + (billId ? '&billId=' + billId : ''))
    assert.equal(result.status, 200, JSON.stringify(result.body))
    return FinancePayablePageSchema.parse(result.body?.data)
  }
  const approve = async (command: FinancePayableCommand, key = randomUUID(), loseDecision = false) => {
    const args = { key, command }
    const answer = await run('write', proposer, args)
    const proposal = FinancePayableProposalSchema.parse(answer.proposal)
    const page = new URL(answer.page)
    const billId = command.action === 'bill' ? null : command.billId
    assert.equal(page.pathname, '/finance/live/cash/suppliers/' + fixture.supplierId)
    assert.equal(page.searchParams.get('proposal'), proposal.id)
    assert.equal(page.searchParams.get('bill'), billId)
    assert.equal(answer.performed, false)
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.receipt, null)
    if (command.action === 'payment' && command.existingEntryId) {
      assert.equal(proposal.review.existingDebit?.id, command.existingEntryId)
      assert.equal(proposal.review.cashEffect, null)
    }
    assert.deepEqual((await fixture.person('GET', `${route}/${proposal.id}`)).body?.data, proposal)
    const list = await fixture.person('GET', payable.replace('payables?', 'payables/proposals?')
      + (billId ? '&billId=' + billId : ''))
    assert.equal(list.status, 200)
    assert.ok(FinancePayableProposalSchema.array().parse(list.body?.data).some(row => row.id === proposal.id))
    const decision = { decision: 'approved', intentHash: proposal.intentHash }
    const choose = () => fixture.person('POST', `${route}/${proposal.id}/decision`, decision)
    if (loseDecision) {
      // Let the signed request commit, then discard the response and recover through MCP.
      await assert.rejects(async () => {
        const response = await fetch(new URL(`${route}/${proposal.id}/decision`, fixture.origin), {
          method: 'POST', body: JSON.stringify(decision),
          headers: { Authorization: `Bearer ${fixture.browserToken}`, Origin: fixture.adminOrigin,
            'content-type': 'application/json' },
        })
        assert.equal(response.status, 200)
        await response.arrayBuffer()
        throw new Error('Dropped signed decision response')
      }, /Dropped signed decision response/)
    }
    const result = loseDecision ? await run('read', tools.proposal, { proposalId: proposal.id })
      : (await choose()).body?.data
    const recorded = FinancePayableProposalSchema.parse(result)
    assert.equal(recorded.status, 'completed')
    assert.equal(recorded.receipt?.key, proposal.id)
    assert.equal(recorded.receipt?.actorId, proposal.approverId)
    assert.deepEqual((await choose()).body?.data, recorded)
    assert.deepEqual(await run('read', tools.proposal, { proposalId: proposal.id }), recorded)
    assert.deepEqual((await run('write', proposer, args)).proposal, recorded)
    return recorded.receipt!
  }
  const bill = { action: 'bill', supplierId: fixture.supplierId, reference: 'Supplier invoice',
    issuedOn: date, dueOn: date, money: { currency: 'GBP', amount: '10.00' } } as const
  await assert.rejects(run('write', proposer, { key: firstKey, command: bill }), /Dropped payable proposal response/)
  assert.equal(lostProposal, true)
  assert.equal((await readBill()).count, 0)
  const { billId, actorId } = await approve(bill, firstKey)
  const credit = await approve({
    action: 'credit', billId, expectedRevision: 1, date, reference: 'Credit', amount: '2.00',
  })
  const payment = await approve({ action: 'payment', billId, expectedRevision: 2, date, reference: 'Part payment',
    amount: '3.00', accountId: fixture.accountId }, randomUUID(), true)
  assert.equal((await readBill(billId)).selectedBill?.due.amount, '5.00')
  const reversal = await approve({ action: 'reversal', billId, expectedRevision: 3, date, reference: 'Payment reversal',
    adjustmentId: payment.adjustmentId! })
  await approve({ action: 'reverseCredit', billId, expectedRevision: 4, date, reference: 'Credit reversal',
    adjustmentId: credit.adjustmentId! })
  const voided = await approve({ action: 'voidBill', billId, expectedRevision: 5, date, reference: 'Void bill' })

  const detail = (await readBill(billId)).selectedBill!
  assert.equal(detail.voidedOn, date)
  assert.equal(detail.due.amount, '0.00')
  assert.equal(detail.total.amount, '10.00')
  assert.equal(detail.adjustments.length, 5)
  const voidRow = detail.adjustments.find(row => row.id === voided.adjustmentId)
  assert.deepEqual(voidRow?.operation, { key: voided.key, actorId })
  const entries = await fixture.prisma.financeCashEntry.findMany({
    where: { accountId: fixture.accountId, id: { in: [payment.entryId!, reversal.entryId!] } },
  })
  assert.deepEqual(entries.map(entry => entry.amount.toNumber()).sort(), [-3, 3])
  assert.equal(entries.find(entry => entry.id === reversal.entryId)?.reversesId, payment.entryId)

  const currentBill = (await approve({ ...bill, reference: 'Allocate recorded debit' })).billId
  const existing = await fixture.person('POST', '/api/v1/finance/cash', { key: randomUUID(), command: {
    action: 'entry', accountId: fixture.accountId, date, amount: '-4.00', description: 'Earlier debit',
    supplierId: fixture.supplierId, receiptId: null,
  } })
  assert.equal(existing.status, 200, JSON.stringify(existing.body))
  const existingEntryId = FinanceCashResultSchema.parse(existing.body?.data).resultId
  const cashCount = () => fixture.prisma.financeCashEntry.count({ where: { accountId: fixture.accountId } })
  const beforeLink = await cashCount()
  const entryQuery = { supplierId: fixture.supplierId, billId: currentBill }
  const queryPath = '/api/v1/finance/cash/payables/payment-entries?' + new URLSearchParams(entryQuery)
  assert.ok((await fixture.person('GET', queryPath)).body?.data)
  const readCandidates = () => run('read', 'nessie_finance_payable_get', { mode: 'entries', entryQuery })
  assert.deepEqual((await readCandidates()).entries.map((row: { id: string }) => row.id), [existingEntryId])
  const link = { action: 'payment', billId: currentBill, expectedRevision: 1, date, reference: 'Link a debit',
    amount: '4.00', accountId: fixture.accountId, existingEntryId } as const
  const wrong = (command: FinancePayableCommand) => run('write', proposer, { key: randomUUID(), command })
  await assert.rejects(wrong({ ...link, amount: '3.99' }), /FINANCE_CASH_CONFLICT/)
  await assert.rejects(wrong({ ...link, date: '2026-01-03' }), /FINANCE_CASH_CONFLICT/)
  await assert.rejects(wrong({ ...link, accountId: randomUUID() }), /FINANCE_CASH_CONFLICT/)
  const otherBillId = (await approve({ ...bill, reference: 'Another possible allocation' })).billId
  const competing = FinancePayableProposalSchema.parse((await wrong({ ...link, billId: otherBillId })).proposal)
  const allocated = await approve(link)
  assert.equal(allocated.entryId, existingEntryId)
  assert.equal((await readBill(currentBill)).selectedBill?.due.amount, '6.00')
  assert.deepEqual((await readCandidates()).entries, [])
  const blocked = await fixture.person('POST', '/api/v1/finance/cash', { key: randomUUID(), command: {
    action: 'reverseEntry', entryId: existingEntryId, date, description: 'One live payable claim',
  } })
  assert.equal(blocked.status, 409)
  const staleApproval = await fixture.person('POST', `${route}/${competing.id}/decision`, {
    decision: 'approved', intentHash: competing.intentHash,
  })
  assert.equal(staleApproval.status, 409)
  await assert.rejects(wrong({ ...link, billId: otherBillId }), /FINANCE_CASH_CONFLICT/)
  const detach = await approve({ action: 'reversal', billId: currentBill, expectedRevision: 2,
    adjustmentId: allocated.adjustmentId!, date: '2026-01-03', reference: 'Detach from original bill' })
  assert.equal(detach.entryId, null)
  assert.equal((await readBill(currentBill)).selectedBill?.due.amount, '10.00')
  await assert.rejects(wrong({ ...link, billId: otherBillId }), /FINANCE_CASH_CONFLICT/)
  const moved = await approve({ ...link, billId: otherBillId, date: '2026-01-03' })
  assert.equal(moved.entryId, existingEntryId)
  const savedCash = await fixture.prisma.financeCashEntry.findFirstOrThrow({ where: { id: existingEntryId },
    include: { reversedBy: true, payableAllocation: true } })
  assert.equal(savedCash.amount.toFixed(2), '-4.00')
  assert.equal(savedCash.reversedBy, null)
  assert.equal(savedCash.payableAllocation?.adjustmentId, moved.adjustmentId)
  assert.equal(await cashCount(), beforeLink)
})

function financeCalls() {
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 })
    const first = result.content[0]
    assert.ok(first?.type === 'text', name)
    return { isError: result.isError === true, data: JSON.parse(first.text) }
  }
  const run = (client: Client, effect: 'read' | 'write', name: string, args: Record<string, unknown>) =>
    call(client, `nessie_tool_run_${effect}`, { name, arguments: args })
  const refusal = async (result: ReturnType<typeof call>, expected: Record<string, unknown>) => {
    const answer = await result
    assert.equal(answer.isError, true, JSON.stringify(answer.data))
    for (const [key, value] of Object.entries(expected))
      assert.deepEqual(answer.data[key], value, JSON.stringify(answer.data))
    return answer.data
  }
  return { call, run, refusal }
}

test('paired Finance discovers, recovers and verifies a receipt over Streamable HTTP', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const port = process.env.NESSIE_API_PORT ? Number(process.env.NESSIE_API_PORT) : undefined
  const fixture = await openFinanceMcpFixture({ port })
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })

  const upload = {
    key: randomUUID(),
    command: {
      action: 'receipt', label: 'Paired protocol stationery', date: new Date().toISOString().slice(0, 10),
      money: { currency: 'GBP', amount: '12.34' }, supplierId: null, filename: 'stationery.pdf',
      mime: 'application/pdf', original: Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`).toString('base64'),
    },
  }
  let dropUploadResponse = false
  let droppedUploadResponse = false
  const connect = async (token: string, simulateLostUpload = false) => {
    const client = new Client({ name: 'Finance protocol acceptance', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (url, init) => {
        const response = await fetch(url, init)
        if (simulateLostUpload && dropUploadResponse && !droppedUploadResponse && typeof init?.body === 'string') {
          const request = JSON.parse(init.body)
          if (request.method === 'tools/call' && request.params.arguments?.name === tools.save
            && request.params.arguments.arguments?.key === upload.key) {
            // Let the server finish this HTTP request, then discard its response at the client boundary.
            assert.ok(response.ok)
            await response.arrayBuffer()
            droppedUploadResponse = true
            throw new Error('Fixture dropped the first upload response')
          }
        }
        return response
      },
    }))
    return client
  }
  const { call, run, refusal } = financeCalls()
  const read = async (client: Client, receiptId: string) => {
    const response = await run(client, 'read', tools.receipt, { receiptId })
    assert.equal(response.isError, false, JSON.stringify(response.data))
    return FinanceCashReceiptDetailSchema.parse(response.data)
  }

  const writer = await connect(fixture.tokens.full, true)
  const reader = await connect(fixture.tokens.readOnly)
  const unrelated = await connect(fixture.tokens.noFinance)
  const sibling = await connect(fixture.tokens.sibling)

  const outerList = await writer.listTools()
  assert.ok(outerList.tools.some(tool => tool.name === 'nessie_tool_section_list'))
  assert.ok(!outerList.tools.some(tool => tool.name === tools.save))
  const sections = await call(writer, 'nessie_tool_section_list')
  assert.equal(sections.isError, false)
  assert.ok(sections.data.sections.some((entry: { id: string }) => entry.id === section))
  const index = await call(writer, 'nessie_tool_section_get', { section })
  assert.equal(index.isError, false)
  const expected = { [tools.save]: 'write', [tools.changes]: 'read', [tools.receipt]: 'read',
    [tools.list]: 'read', [tools.operations]: 'read',
    [tools.proposal]: 'read', [tools.cancel]: 'write', [tools.suggest]: 'write' }
  for (const [name, effect] of Object.entries(expected)) {
    assert.equal(index.data.tools.find((entry: { name: string }) => entry.name === name)?.effect, effect, name)
  }
  const descriptors = await call(writer, 'nessie_tool_section_get', { tools: Object.keys(expected) })
  assert.equal(descriptors.isError, false)
  for (const [name, effect] of Object.entries(expected)) {
    const descriptor = descriptors.data.tools.find((entry: { name: string }) => entry.name === name)
    assert.ok(descriptor, name)
    assert.equal(descriptor.effect, effect)
    assert.equal(descriptor.inputSchema.type, 'object')
  }
  const save = descriptors.data.tools.find((entry: { name: string }) => entry.name === tools.save).inputSchema
  assert.equal(save.properties.key.format, 'uuid')
  const publishedCommand = JSON.stringify(save.properties.command)
  for (const field of ['postReceipt', 'expectedRevision', 'currency', 'amount', 'original'])
    assert.ok(publishedCommand.includes(`"${field}"`), `cash save schema is missing ${field}`)

  await refusal(run(writer, 'read', tools.save, upload), { code: 'MCP_TOOL_EFFECT_MISMATCH' })
  await refusal(run(reader, 'write', tools.save, upload), { scope: 'finance_write' })
  await refusal(call(reader, tools.save, upload), { scope: 'finance_write' })
  await refusal(run(unrelated, 'read', tools.changes, { key: upload.key }), { scope: 'finance_read' })
  const malformed = await writer.callTool({ name: 'nessie_tool_run_write', arguments: {
    name: tools.save, arguments: { ...upload,
      command: { ...upload.command, money: { currency: 'GBP', amount: 12.34 } } },
  } })
  assert.equal(malformed.isError, true)
  const validationError = malformed.content[0]
  assert.ok(validationError?.type === 'text')
  assert.equal(JSON.parse(validationError.text).code, 'MCP_TOOL_INPUT_INVALID', validationError.text)
  assert.equal((await run(writer, 'read', tools.changes, { key: upload.key })).data.committed, false)

  dropUploadResponse = true
  await assert.rejects(run(writer, 'write', tools.save, upload), /Fixture dropped the first upload response/)
  assert.equal(droppedUploadResponse, true)
  const recovered = await run(reader, 'read', tools.changes, { key: upload.key })
  assert.equal(recovered.isError, false, JSON.stringify(recovered.data))
  assert.equal(recovered.data.committed, true, JSON.stringify(recovered.data))
  const receiptId = FinanceCashResultSchema.parse({ key: upload.key, resultId: recovered.data.resultId }).resultId
  const replayed = await run(writer, 'write', tools.save, upload)
  assert.equal(replayed.isError, false)
  assert.deepEqual(FinanceCashResultSchema.parse(replayed.data), { key: upload.key, resultId: receiptId })
  const changed = { ...upload, command: { ...upload.command, label: 'Changed stationery facts' } }
  await refusal(run(writer, 'write', tools.save, changed), { code: 'FINANCE_CASH_CONFLICT' })
  const duplicate = await refusal(run(writer, 'write', tools.save, { ...changed, key: randomUUID() }),
    { code: 'FINANCE_CASH_DUPLICATE_RECEIPT' })
  assert.equal(duplicate.receiptId, receiptId)

  const before = await read(reader, receiptId)
  assert.equal(before.status, 'unposted')
  assert.equal(before.write, false)
  assert.equal(before.movement, null)
  assert.deepEqual(before.money, upload.command.money)
  const category = await run(reader, 'read', tools.receipt, { mode: 'category', receiptId })
  assert.equal(category.isError, false, JSON.stringify(category.data))
  const current = FinanceCashReceiptCategorySchema.parse(category.data)
  assert.equal(current.receiptId, receiptId)
  assert.equal(current.write, false)
  assert.equal(current.applied, null)
  const operation = await run(reader, 'read', 'nessie_finance_operation_list', {
    operation: 'receipt.category.suggest', recordId: receiptId,
  })
  assert.equal(operation.isError, false)
  assert.equal(operation.data.operations[0]?.tool, tools.suggest)
  assert.ok(operation.data.operations[0]?.url.endsWith('/receipts/' + receiptId))
  await refusal(run(reader, 'write', tools.suggest, { receiptId }), { scope: 'finance_write' })
  const suggestion = await run(writer, 'write', tools.suggest, { receiptId })
  assert.equal(suggestion.isError, false, JSON.stringify(suggestion.data))
  const resultCategory = FinanceCashReceiptCategorySchema.parse(suggestion.data)
  assert.equal(resultCategory.blocked, 'no_categories')
  assert.equal(resultCategory.revision, before.revision)
  assert.equal(resultCategory.applied, null)
  const file = await run(reader, 'read', tools.receipt, { mode: 'file', kind: 'receipt', recordId: receiptId })
  assert.equal(file.isError, false, JSON.stringify(file.data))
  const bytes = Buffer.from(upload.command.original, 'base64')
  assert.equal(file.data.filename, upload.command.filename)
  assert.equal(file.data.mime, upload.command.mime)
  assert.equal(file.data.byteLength, bytes.length)
  const sha256 = (input: Buffer) => createHash('sha256').update(input).digest('hex')
  assert.equal(sha256(Buffer.from(file.data.base64, 'base64')), sha256(bytes))
  const fileAccess = await fixture.prisma.auditLog.findFirst({ where: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, action: 'finance.paired.read',
    metadata: { path: ['tool'], equals: tools.receipt },
  } })
  const evidence = fileAccess?.metadata
  assert.ok(evidence && typeof evidence === 'object' && !Array.isArray(evidence))
  assert.equal(evidence.agentCredentialId, fixture.credentialIds.readOnly)
  assert.match(String(evidence.inputSha256), /^[0-9a-f]{64}$/)
  assert.match(String(evidence.resultSha256), /^[0-9a-f]{64}$/)
  assert.ok(!JSON.stringify(evidence).includes(upload.command.original))

  for (const [name, args] of [[tools.receipt, { receiptId }],
    [tools.receipt, { mode: 'file', kind: 'receipt', recordId: receiptId }]] as const) {
    const denied = await run(sibling, 'read', name, args)
    assert.equal(denied.isError, true)
    assert.ok(!JSON.stringify(denied.data).includes(upload.command.label))
    assert.ok(!JSON.stringify(denied.data).includes(upload.command.original))
  }
  assert.equal((await run(sibling, 'read', tools.changes, { key: upload.key })).data.committed, false)
  const unconnected = await call(writer, 'nessie_tool_run_read', { name: tools.receipt,
    arguments: { receiptId }, teamId: fixture.siblingTeamId })
  assert.equal(unconnected.isError, true)

  const posting = { key: randomUUID(), command: { action: 'postReceipt', receiptId,
    accountId: fixture.accountId, expectedRevision: before.revision, date: upload.command.date } }
  const handoff = await refusal(run(writer, 'write', tools.save, posting), { code: 'FINANCE_PERSON_REQUIRED',
    completedBy: 'person', performed: false, handoff: 'approval' })
  assert.ok(handoff.page.includes(receiptId), 'handoff must open the specific receipt')
  const proposal = FinanceCashReceiptProposalSchema.parse(handoff.proposal)
  assert.equal(proposal.status, 'pending')
  assert.ok(Date.parse(proposal.expiresAt) > Date.now())
  assert.equal(proposal.review.revision, before.revision)
  assert.deepEqual(proposal.review.money, before.money)
  assert.equal(proposal.review.originalSha256, sha256(bytes))
  const retry = await refusal(run(writer, 'write', tools.save, posting), { code: 'FINANCE_PERSON_REQUIRED' })
  assert.deepEqual(retry.proposal, proposal)
  await refusal(run(writer, 'write', tools.save, { ...posting, command: { ...posting.command, date: '2024-01-16' } }),
    { code: 'FINANCE_CASH_CONFLICT' })
  const otherTeamProposal = await run(sibling, 'read', tools.proposal, { proposalId: proposal.id })
  assert.equal(otherTeamProposal.isError, true)
  assert.ok(!JSON.stringify(otherTeamProposal.data).includes(upload.command.label))
  assert.equal((await run(writer, 'read', tools.proposal, { proposalId: proposal.id })).data.status, 'pending')
  assert.equal((await read(reader, receiptId)).status, 'unposted')
  assert.equal((await run(reader, 'read', tools.changes, { key: proposal.id })).data.committed, false)

  const route = '/api/v1/finance/proposals'
  const personalReview = await fixture.person('GET', `${route}/${proposal.id}`)
  assert.equal(personalReview.status, 200)
  assert.deepEqual(FinanceCashReceiptProposalSchema.parse(personalReview.body?.data), proposal)
  const programDecision = await fetch(new URL(`${route}/${proposal.id}/decision`, fixture.origin), {
    method: 'POST', headers: { Authorization: `Bearer ${fixture.tokens.full}`, 'content-type': 'application/json',
      Origin: fixture.adminOrigin }, body: JSON.stringify({ decision: 'approved', intentHash: proposal.intentHash }),
  })
  assert.equal(programDecision.status, 403)
  const staleReview = await fixture.person('POST', `${route}/${proposal.id}/decision`, {
    decision: 'approved', intentHash: '0'.repeat(64),
  })
  assert.equal(staleReview.status, 409)
  assert.equal((await read(reader, receiptId)).status, 'unposted')

  const cancelledRequest = await refusal(run(writer, 'write', tools.save, { ...posting, key: randomUUID() }),
    { code: 'FINANCE_PERSON_REQUIRED' })
  const cancelled = await run(writer, 'write', tools.cancel, { proposalId: cancelledRequest.proposal.id })
  assert.equal(cancelled.isError, false)
  assert.equal(cancelled.data.status, 'cancelled')
  const declinedRequest = await refusal(run(writer, 'write', tools.save, { ...posting, key: randomUUID() }),
    { code: 'FINANCE_PERSON_REQUIRED' })
  const declined = await fixture.person('POST', `${route}/${declinedRequest.proposal.id}/decision`, {
    decision: 'declined', intentHash: declinedRequest.proposal.intentHash,
  })
  assert.equal(declined.status, 200)
  assert.equal(FinanceCashReceiptProposalSchema.parse(declined.body?.data).status, 'declined')
  assert.equal((await read(reader, receiptId)).status, 'unposted')

  const decision = { decision: 'approved', intentHash: proposal.intentHash }
  const confirmed = await fixture.person('POST', `${route}/${proposal.id}/decision`, decision)
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body))
  const result = FinanceCashReceiptProposalSchema.parse(confirmed.body?.data)
  assert.equal(result.status, 'completed')
  assert.ok(result.receipt)
  assert.deepEqual((await run(writer, 'read', tools.proposal, { proposalId: proposal.id })).data, result)
  const savedProposal = await run(writer, 'write', tools.save, posting)
  assert.equal(savedProposal.isError, false)
  assert.deepEqual(savedProposal.data.proposal, result)
  assert.deepEqual((await fixture.person('POST', `${route}/${proposal.id}/decision`, decision)).body?.data, result)
  assert.equal((await run(reader, 'read', tools.changes, { key: result.receipt.key })).data.committed, true)
  const mutation = await fixture.prisma.financeCashMutation.findFirst({ where: {
    key: result.receipt.key, book: { organizationId: fixture.organizationId, teamId: fixture.teamId },
  } })
  assert.equal(mutation?.actorId, proposal.approverId)
  const completed = await read(reader, receiptId)
  assert.equal(completed.status, 'posted')
  assert.equal(completed.movement?.id, result.receipt.entryId)
  assert.equal(completed.history.filter(event => event.kind === 'posted').length, 1)
  const browserReadback = await fixture.person('GET', `/api/v1/finance/cash/receipts/${receiptId}`)
  assert.equal(browserReadback.status, 200, JSON.stringify(browserReadback.body))
  const browserReceipt = FinanceCashReceiptDetailSchema.parse(browserReadback.body?.data)
  assert.deepEqual(browserReceipt.movement, completed.movement)
  const list = await run(reader, 'read', tools.list, { query: { area: 'receipts', search: upload.command.label } })
  assert.equal(list.isError, false)
  assert.deepEqual(FinanceCashPageSchema.parse(list.data).rows.map(row => row.id), [receiptId])

  await fixture.revoke('readOnly')
  await assert.rejects(read(reader, receiptId), /revoked|unauthori[sz]ed|401/i)
  assert.equal((await read(writer, receiptId)).status, 'posted')

  const withdrawn = await run(writer, 'write', tools.save, { key: randomUUID(), command: { ...upload.command,
    label: 'Withdrawn stationery approval', original: Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`).toString('base64'),
  } })
  assert.equal(withdrawn.isError, false)
  const withdrawnId = FinanceCashResultSchema.parse(withdrawn.data).resultId
  const withdrawnReceipt = await read(writer, withdrawnId)
  const withdrawHandoff = await refusal(run(writer, 'write', tools.save, { key: randomUUID(),
    command: { ...posting.command, receiptId: withdrawnId, expectedRevision: withdrawnReceipt.revision },
  }), { code: 'FINANCE_PERSON_REQUIRED' })
  const interrupted = FinanceCashReceiptProposalSchema.parse(withdrawHandoff.proposal)
  const renamed = 'Renamed during review'
  const rename = (old: string, name: string) => fixture.person('POST', '/api/v1/finance/cash', { key: randomUUID(),
    command: { action: 'renameAccount', accountId: interrupted.review.accountId, expectedName: old, name } })
  assert.equal((await rename(interrupted.review.accountName, renamed)).status, 200)
  const changedReview = await fixture.person('POST', `${route}/${interrupted.id}/decision`, {
    decision: 'approved', intentHash: interrupted.intentHash,
  })
  assert.equal(changedReview.status, 409)
  assert.equal((await rename(renamed, interrupted.review.accountName)).status, 200)
  await fixture.revoke('full')
  const refused = await fixture.person('POST', `${route}/${interrupted.id}/decision`, {
    decision: 'approved', intentHash: interrupted.intentHash,
  })
  assert.equal(refused.status, 403)
  const unchanged = await fixture.person('GET', `/api/v1/finance/cash/receipts/${withdrawnId}`)
  assert.equal(FinanceCashReceiptDetailSchema.parse(unchanged.body?.data).status, 'unposted')
})

async function openNativeProtocol(t: TestContext) {
  const fixture = await openFinanceMcpFixture({})
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'Native Finance receivables', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  return { fixture, connect }
}

test('paired native settlement retains one effect through explicit human confirmation', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const { fixture, connect } = await openNativeProtocol(t)
  const writer = await connect(fixture.tokens.full)
  const reader = await connect(fixture.tokens.readOnly)
  const sibling = await connect(fixture.tokens.sibling)
  const { run, refusal } = financeCalls()
  const route = '/api/v1/finance/proposals'
  const native = { propose: 'nessie_finance_settlement_propose', review: 'nessie_finance_billing_review',
    operation: 'nessie_finance_operation_get', settlement: 'nessie_finance_settlement_get' }
  const issuer = await fixture.prisma.financeNativeIssuerVersion.findFirstOrThrow({
    where: { ledgerId: fixture.ledgerId }, orderBy: { version: 'desc' }, select: { configuration: true },
  })
  const received = { contractVersion: 1, key: randomUUID(), settlementId: randomUUID(), ledgerId: fixture.ledgerId,
    issuer: FinanceIssuerConfigurationSchema.parse(issuer.configuration).reference,
    debtor: fixture.debtorReference, payer: { description: 'Observed third-party payer', reference: null },
    money: { amount: '35.00', currency: 'GBP' }, receivedDate: new Date().toISOString().slice(0, 10),
    evidence: { kind: 'manual', reference: 'Synthetic incoming transfer', sourceKey: randomUUID(), attachmentId: null } }
  const observed = await run(writer, 'read', native.review, { mode: 'settlement', command: received })
  assert.equal(observed.isError, false, JSON.stringify(observed.data))
  const proposalInput = { action: 'settlement.record', command: { ...received,
    reviewed: FinanceNativeSettlementReviewSchema.parse(observed.data.reviewed) } }
  await refusal(run(reader, 'write', native.propose, proposalInput), { scope: 'finance_write' })
  assert.equal((await run(sibling, 'write', native.propose, proposalInput)).isError, true)
  const related = { ...proposalInput, command: { ...proposalInput.command, key: randomUUID(),
    issuer: { ...received.issuer, configurationVersion: received.issuer.configurationVersion + 1 } } }
  await refusal(run(writer, 'write', native.propose, related), { code: 'FINANCE_NATIVE_STALE_ISSUER' })
  const reviewNative = (input: typeof proposalInput) => refusal(run(writer, 'write', native.propose, input), {
    code: 'FINANCE_PERSON_REQUIRED', performed: false, handoff: 'approval',
  })
  const nativePending = FinanceNativeSettlementProposalSchema.parse((await reviewNative(proposalInput)).proposal)
  assert.equal(nativePending.key, received.key)
  assert.deepEqual(nativePending.review.money, received.money)
  assert.deepEqual((await reviewNative(proposalInput)).proposal, nativePending)
  const originalKey = { mode: 'native', ledgerId: fixture.ledgerId, key: received.key, action: 'settlement.record' }
  const pendingLedger = await run(reader, 'read', native.operation, originalKey)
  assert.equal(pendingLedger.isError, false, JSON.stringify(pendingLedger.data))
  assert.equal(pendingLedger.data.receipt, null)
  const listNative = await fixture.person('GET', `/api/v1/finance/native/settlements/proposals?ledgerId=${fixture.ledgerId}`)
  assert.equal(listNative.status, 200, JSON.stringify(listNative.body))
  assert.deepEqual(FinanceNativeSettlementProposalSchema.array().parse(listNative.body?.data), [nativePending])
  const nativePath = `${route}/${nativePending.id}/decision`
  const nativeDecision = { decision: 'approved', intentHash: nativePending.intentHash }
  assert.equal((await fixture.person('POST', nativePath, { ...nativeDecision, intentHash: '0'.repeat(64) })).status, 409)
  const directProgramDecision = await fetch(new URL(nativePath, fixture.origin), {
    method: 'POST', headers: { Authorization: `Bearer ${fixture.tokens.full}`, 'content-type': 'application/json',
      Origin: fixture.adminOrigin }, body: JSON.stringify(nativeDecision),
  })
  assert.equal(directProgramDecision.status, 403)
  const cancelledNative = FinanceNativeSettlementProposalSchema.parse((await reviewNative({ ...proposalInput,
    command: { ...proposalInput.command, key: randomUUID(), settlementId: randomUUID() } })).proposal)
  assert.equal((await run(writer, 'write', tools.cancel, { proposalId: cancelledNative.id })).data.status, 'cancelled')
  assert.equal((await run(reader, 'read', native.operation, { ...originalKey, key: cancelledNative.key })).data.receipt, null)
  const approvedNative = await fixture.person('POST', nativePath, nativeDecision)
  assert.equal(approvedNative.status, 200, JSON.stringify(approvedNative.body))
  const completedNative = FinanceNativeSettlementProposalSchema.parse(approvedNative.body?.data)
  assert.equal(completedNative.status, 'completed')
  assert.deepEqual((await fixture.person('POST', nativePath, nativeDecision)).body?.data, completedNative)
  assert.deepEqual((await run(writer, 'write', native.propose, proposalInput)).data.proposal, completedNative)
  assert.deepEqual((await run(reader, 'read', native.operation, originalKey)).data.receipt, completedNative.receipt)
  const readback = await run(reader, 'read', native.settlement, {
    mode: 'detail', snapshot: { ledgerId: fixture.ledgerId }, settlementId: received.settlementId,
  })
  assert.equal(readback.isError, false, JSON.stringify(readback.data))
  assert.deepEqual(readback.data.settlement.value.money, received.money)
  assert.equal(await fixture.prisma.financeNativeOperation.count({ where: { ledgerId: fixture.ledgerId,
    key: received.key } }), 1)

})

test('paired native applications conserve partial payment, credit, reversal and refund', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const { fixture, connect } = await openNativeProtocol(t)
  const writer = await connect(fixture.tokens.full)
  const reader = await connect(fixture.tokens.readOnly)
  const sibling = await connect(fixture.tokens.sibling)
  const { run, refusal } = financeCalls()
  const propose = 'nessie_finance_settlement_propose'
  const ledgerId = fixture.ledgerId
  const snapshot = { ledgerId }
  const effectiveDate = new Date().toISOString().slice(0, 10)
  const money = (amount: string) => ({ amount, currency: 'GBP' })
  const cash: FinanceNativeAllocationSource = { kind: 'settlement', settlementId: fixture.settlementId }
  const credit: FinanceNativeAllocationSource = { kind: 'credit', creditId: fixture.creditId }
  const capacity = async (source: FinanceNativeAllocationSource) => {
    const answer = await run(reader, 'read', 'nessie_finance_settlement_get', { mode: 'capacity', snapshot, source })
    assert.equal(answer.isError, false, JSON.stringify(answer.data))
    return answer.data.capacity
  }
  const due = async (amount: string) => {
    const answer = await run(reader, 'read', 'nessie_finance_document_get', {
      mode: 'balance', snapshot, invoiceId: fixture.invoiceId,
    })
    assert.equal(answer.isError, false, JSON.stringify(answer.data))
    assert.deepEqual(answer.data.balance.outstanding, money(amount))
  }
  const open = async (action: string, command: Record<string, unknown>) => {
    const pending = await refusal(run(writer, 'write', propose, { action, command }),
      { code: 'FINANCE_PERSON_REQUIRED', performed: false, handoff: 'approval' })
    const row = FinanceNativeApplicationProposalSchema.parse(pending.proposal)
    assert.match(pending.page, new RegExp('applicationProposal=' + row.id))
    return row
  }
  const decide = (row: ReturnType<typeof FinanceNativeApplicationProposalSchema.parse>) =>
    fixture.person('POST', '/api/v1/finance/proposals/' + row.id + '/decision', {
      decision: 'approved', intentHash: row.intentHash,
    })
  const confirm = async (row: ReturnType<typeof FinanceNativeApplicationProposalSchema.parse>) => {
    const accepted = await decide(row)
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
    const completed = FinanceNativeApplicationProposalSchema.parse(accepted.body?.data)
    assert.equal(completed.status, 'completed')
    assert.deepEqual((await decide(row)).body?.data, completed)
    const operation = await run(reader, 'read', 'nessie_finance_operation_get', {
      mode: 'native', ledgerId, key: row.key, action: row.review.action,
    })
    assert.deepEqual(operation.data.receipt, completed.receipt, JSON.stringify(operation.data))
    assert.equal(await fixture.prisma.financeNativeOperation.count({ where: { ledgerId, key: row.key } }), 1)
  }
  const base = async (source: FinanceNativeAllocationSource) =>
    ({ contractVersion: 1, key: randomUUID(), ledgerId,
      expectedThroughSequence: (await capacity(source)).throughSequence })
  const refund = async () => ({ ...await base(cash), source: cash, refundId: randomUUID(), money: money('10.00'),
    refundedDate: effectiveDate, evidence: { kind: 'manual', sourceKey: randomUUID(),
      reference: 'Observed return to payer', attachmentId: null } })

  await due('70.00')
  const reversal = { ...await base(cash), reversalId: randomUUID(), allocationId: fixture.allocationId,
    effectiveDate, reason: 'Reverse the full historic application' }
  const reverseInput = { action: 'allocation.reverse', command: reversal }
  await refusal(run(reader, 'write', propose, reverseInput), { scope: 'finance_write' })
  assert.equal((await run(sibling, 'write', propose, reverseInput)).isError, true)
  const original = await open('allocation.reverse', reversal)
  assert.deepEqual(original.review.money, money('50.00'))
  const pending = await fixture.person('GET', '/api/v1/finance/native/allocations/proposals?ledgerId=' + ledgerId)
  assert.equal(pending.status, 200, JSON.stringify(pending.body))
  assert.deepEqual(pending.body?.data, [original])
  await confirm(original)
  await due('120.00')
  assert.deepEqual((await capacity(cash)).available, money('50.00'))

  const stale = await open('refund.record', await refund())
  const partial = { ...await base(cash), allocationId: randomUUID(), source: cash, invoiceId: fixture.invoiceId,
    money: money('20.00'), effectiveDate, disputedAmount: null }
  const applied = await open('allocation.create', partial)
  assert.equal(applied.review.action, 'allocation.create')
  assert.deepEqual(applied.review.invoice.balance.outstanding, money('120.00'))
  assert.deepEqual(applied.review.capacity.available, money('50.00'))
  await confirm(applied)
  assert.equal((await decide(stale)).status, 409)
  assert.equal((await run(reader, 'read', 'nessie_finance_operation_get', {
    mode: 'native', ledgerId, key: stale.key, action: 'refund.record',
  })).data.receipt, null)
  const declined = await fixture.person('POST', '/api/v1/finance/proposals/' + stale.id + '/decision', {
    decision: 'declined', intentHash: stale.intentHash,
  })
  assert.equal(declined.status, 200, JSON.stringify(declined.body))
  assert.equal(FinanceNativeApplicationProposalSchema.parse(declined.body?.data).status, 'declined')
  await due('100.00')

  const applyCredit = await open('allocation.create', { ...partial, ...await base(credit),
    allocationId: randomUUID(), source: credit, money: money('12.00'), disputedAmount: money('0.00') })
  await confirm(applyCredit)
  await due('88.00')
  assert.deepEqual((await capacity(credit)).available, money('0.00'))

  const undoPartial = await open('allocation.reverse', { ...reversal, ...await base(cash),
    allocationId: partial.allocationId, reversalId: randomUUID() })
  await confirm(undoPartial)
  await due('108.00')

  const observedRefund = await open('refund.record', await refund())
  await confirm(observedRefund)
  const remaining = await capacity(cash)
  assert.deepEqual(remaining.recordedRefunds, money('10.00'))
  assert.deepEqual(remaining.available, money('40.00'))
  await due('108.00')

  const withdrawn = await open('refund.record', await refund())
  await fixture.revoke('full')
  assert.equal((await decide(withdrawn)).status, 403)
  assert.equal((await run(reader, 'read', 'nessie_finance_operation_get', {
    mode: 'native', ledgerId, key: withdrawn.key, action: 'refund.record',
  })).data.receipt, null)
})

test('paired debt adjustments retain document scope, late review and original receipts', {
  skip: !readbackDb && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const { fixture, connect } = await openNativeProtocol(t)
  const writer = await connect(fixture.tokens.full)
  const reader = await connect(fixture.tokens.readOnly)
  const sibling = await connect(fixture.tokens.sibling)
  const { call, run, refusal } = financeCalls()
  const { ledgerId, invoiceId } = fixture
  const snapshot = { ledgerId }
  const route = '/api/v1/finance/proposals/'
  const effectiveDate = new Date().toISOString().slice(0, 10)
  const money = (amount: string) => ({ amount, currency: 'GBP' })
  const read = async (name: string, input: Record<string, unknown>) => {
    const result = await run(reader, 'read', name, input)
    assert.equal(result.isError, false, JSON.stringify(result.data))
    return result.data
  }
  const history = () => read('nessie_finance_document_get', { mode: 'disputes', snapshot, invoiceId })
  const balance = async () => (await read('nessie_finance_document_get', { mode: 'balance', snapshot, invoiceId })).balance
  const disputeTool = 'nessie_finance_settlement_propose'
  const remapTool = 'nessie_finance_settlement_propose'
  const proposals = async (tool: string, input: Record<string, unknown>) => {
    const answer = await refusal(run(writer, 'write', tool, input), {
      code: 'FINANCE_PERSON_REQUIRED', performed: false, handoff: 'approval',
    })
    const row = FinanceDebtAdjustmentProposalSchema.parse(answer.proposal)
    assert.match(answer.page, new RegExp(`/${row.review.document.id}\\?debtProposal=${row.id}$`))
    return row
  }
  type Proposal = ReturnType<typeof FinanceDebtAdjustmentProposalSchema.parse>
  const decision = (row: Proposal, intentHash = row.intentHash) =>
    fixture.person('POST', route + row.id + '/decision', { decision: 'approved', intentHash })
  const lookup = (row: Proposal) => read('nessie_finance_operation_get', { mode: 'native', ledgerId, key: row.key,
    action: row.review.action })
  const approve = async (row: Proposal) => {
    const result = await decision(row)
    assert.equal(result.status, 200, JSON.stringify(result.body))
    const completed = FinanceDebtAdjustmentProposalSchema.parse(result.body?.data)
    assert.equal(completed.status, 'completed')
    assert.equal(completed.receipt?.actor.agentId, null)
    assert.deepEqual((await decision(row)).body?.data, completed)
    assert.deepEqual((await lookup(row)).receipt, completed.receipt)
    assert.deepEqual((await run(writer, 'read', tools.proposal, { proposalId: row.id })).data, completed)
    assert.equal(await fixture.prisma.financeNativeOperation.count({ where: { ledgerId, key: row.key } }), 1)
    return completed
  }

  const descriptors = await call(writer, 'nessie_tool_section_get', { section: 'finance-billing' })
  for (const name of [disputeTool, 'nessie_finance_document_get', 'nessie_finance_billing_review']) {
    assert.ok(descriptors.data.tools.some((tool: { name: string }) => tool.name === name), name)
  }
  const previous = await history()
  const facts = { contractVersion: 1, ledgerId, invoiceId, disputeId: randomUUID(),
    invoiceEvidenceHash: previous.invoices[0].invoiceEvidenceHash, effectiveDate }
  const record = { action: 'dispute.record', command: { ...facts, key: randomUUID(),
    expectedThroughSequence: previous.coverage.throughSequence, reason: 'Synthetic detail disputed',
    evidence: { kind: 'human_recorded_statement', reference: 'Customer call on file' },
    components: [{ lineId: 'line-1', kind: 'net', componentId: '', money: money('20.00') }],
  } }
  await refusal(run(reader, 'write', disputeTool, record), { scope: 'finance_write' })
  assert.equal((await run(sibling, 'write', disputeTool, record)).isError, true)
  const invalid = { ...record, command: { ...record.command, effectiveDate: '9999-01-01' } }
  await refusal(run(writer, 'write', disputeTool, invalid), { code: 'FINANCE_NATIVE_DISPUTE_INVALID_DATE' })
  const recorded = await proposals(disputeTool, record)
  assert.deepEqual((await proposals(disputeTool, record)), recorded)
  assert.equal(recorded.review.action, 'dispute.record')
  assert.deepEqual(recorded.review.resultingDisputed, money('20.00'))
  assert.equal((await lookup(recorded)).receipt, null)
  const listed = await fixture.person('GET', '/api/v1/finance/native/debt-adjustments/proposals?'
    + new URLSearchParams({ ledgerId, documentId: invoiceId, documentKind: 'invoice' }))
  assert.equal(listed.status, 200, JSON.stringify(listed.body))
  assert.deepEqual(listed.body?.data, [recorded])
  assert.equal((await decision(recorded, '0'.repeat(64))).status, 409)
  const pairedDecision = await fetch(new URL(route + recorded.id + '/decision', fixture.origin), {
    method: 'POST', headers: { Authorization: 'Bearer ' + fixture.tokens.full, 'content-type': 'application/json',
      Origin: fixture.adminOrigin }, body: JSON.stringify({ decision: 'approved', intentHash: recorded.intentHash }),
  })
  assert.equal(pairedDecision.status, 403)
  await approve(recorded)
  const openDispute = await history()
  assert.deepEqual(openDispute.invoices[0].disputedGross, money('20.00'))
  assert.deepEqual((await balance()).outstanding, money('70.00'))

  const resolution = (expectedThroughSequence: string) => ({ action: 'dispute.resolve', command: {
    ...facts, expectedThroughSequence, key: randomUUID(), resolutionId: randomUUID(),
    reason: 'Customer confirmed the amount', evidence: { kind: 'human_recorded_statement', reference: 'Resolution call' },
  } })
  const staleResolution = await proposals(disputeTool, resolution(openDispute.coverage.throughSequence))
  const target = { ...fixture.debtorReference, nativeRecordId: 'record-2' }
  const grouping = { contractVersion: 1, ledgerId, documentId: invoiceId, expectedRevision: 1, target,
    reason: 'Use the client’s current reporting group' }
  const reviewGrouping = (query = grouping) =>
    run(writer, 'read', 'nessie_finance_billing_review', { mode: 'association', kind: 'invoice', query })
  assert.equal((await reviewGrouping({ ...grouping, target: { ...target, teamId: fixture.siblingTeamId } })).isError,
    true)
  const remap = async () => {
    const reviewed = await reviewGrouping()
    assert.equal(reviewed.isError, false, JSON.stringify(reviewed.data))
    return { action: 'association.remap', command: { ...grouping, documentKind: 'invoice', key: randomUUID(), reviewHash: reviewed.data.reviewHash } }
  }
  const outdatedGrouping = await proposals(remapTool, await remap())
  fixture.crmState.recordVersion++
  assert.equal((await decision(outdatedGrouping)).status, 409)
  assert.equal((await lookup(outdatedGrouping)).receipt, null)
  const groupingProposal = await proposals(remapTool, await remap())
  const grouped = await approve(groupingProposal)
  const issued = await read('nessie_finance_document_get', { snapshot, kind: 'invoice', documentId: invoiceId })
  assert.deepEqual(issued.document.value.economicDebtor, fixture.debtorReference)
  assert.deepEqual(issued.document.value.association.client, target)
  assert.equal(issued.document.value.association.id, grouped.receipt?.resultId)
  assert.equal(issued.document.value.association.revision, 2)
  assert.equal((await decision(staleResolution)).status, 409)
  assert.equal((await lookup(staleResolution)).receipt, null)

  const resolved = await proposals(disputeTool, resolution((await history()).coverage.throughSequence))
  await approve(resolved)
  const closed = await history()
  assert.deepEqual(closed.invoices[0].disputedGross, money('0.00'))
  assert.equal(closed.history[0].resolution.value.disputeId, facts.disputeId)
  assert.deepEqual((await balance()).outstanding, money('70.00'))

  const creditGrouping = { ...grouping, documentId: fixture.creditId }
  assert.equal((await reviewGrouping(creditGrouping)).isError, true)
  const reviewedCredit = await run(writer, 'read', 'nessie_finance_billing_review', {
    mode: 'association', kind: 'credit', query: creditGrouping,
  })
  assert.equal(reviewedCredit.isError, false, JSON.stringify(reviewedCredit.data))
  const creditProposal = await proposals(remapTool, { action: 'association.remap', command: { ...creditGrouping, documentKind: 'credit',
    key: randomUUID(), reviewHash: reviewedCredit.data.reviewHash } })
  await approve(creditProposal)
  const issuedCredit = await read('nessie_finance_document_get', { snapshot, kind: 'credit', documentId: fixture.creditId })
  assert.deepEqual(issuedCredit.document.value.economicDebtor, fixture.debtorReference)
  assert.deepEqual(issuedCredit.document.value.association.client, target)

  const directQuery = { ...grouping, expectedRevision: 2, target: fixture.debtorReference }
  const directReview = await reviewGrouping(directQuery)
  assert.equal(directReview.isError, false, JSON.stringify(directReview.data))
  const directCommand = { ...directQuery, documentKind: 'invoice', key: randomUUID(),
    reviewHash: directReview.data.reviewHash }
  const saveGrouping = 'nessie_finance_association_save'
  await refusal(run(reader, 'write', saveGrouping, { command: directCommand }), { scope: 'finance_write' })
  assert.equal((await run(writer, 'write', saveGrouping,
    { command: { ...directCommand, documentKind: 'credit' } })).isError, true)
  const beforeGrouping = await balance()
  const direct = await run(writer, 'write', saveGrouping, { command: directCommand })
  assert.equal(direct.isError, false, JSON.stringify(direct.data))
  assert.deepEqual((await run(writer, 'write', saveGrouping, { command: directCommand })).data.receipt,
    direct.data.receipt)
  const regrouped = await read('nessie_finance_document_get', { snapshot, kind: 'invoice', documentId: invoiceId })
  assert.deepEqual(regrouped.document.value.economicDebtor, fixture.debtorReference)
  assert.equal(regrouped.document.value.association.id, direct.data.receipt.resultId)
  assert.equal(regrouped.document.value.association.revision, 3)
  assert.equal((await balance()).outstanding.amount, beforeGrouping.outstanding.amount)

  const last = await history()
  const withdrawn = await proposals(disputeTool, {
    ...record, command: { ...record.command, key: randomUUID(), disputeId: randomUUID(),
      expectedThroughSequence: last.coverage.throughSequence },
  })
  await fixture.revoke('full')
  assert.equal((await decision(withdrawn)).status, 403)
  assert.equal((await lookup(withdrawn)).receipt, null)
})
