import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashEffectProposalSchema, type FinanceCashEffectCommand, type FinanceCashEffectProposal }
  from '@nessie/schemas/finance-cash'
import { createPolicyRule, deletePolicyRule } from '../src/services/policy-rules.js'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const path = '/api/v1/finance/proposals/'
const cash = '/api/v1/finance/cash'
const save = 'nessie_finance_cash_save'
const get = 'nessie_finance_proposal_get'
const when = '2026-02-05'

test('cash effects retain exact human approval and readback over MCP', {
  skip: !financeMcpDbAvailable || Boolean(process.env.CI),
}, async t => {
  const fixture = await openFinanceMcpFixture({})
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'Cash effect qualification', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const writer = await connect(fixture.tokens.full)
  const reader = await connect(fixture.tokens.readOnly)
  const sibling = await connect(fixture.tokens.sibling)
  const run = async (client: Client, effect: 'read' | 'write', name: string, args: Record<string, unknown>) => {
    const answer = await client.callTool({ name: `nessie_tool_run_${effect}`, arguments: { name, arguments: args } },
      undefined, { timeout: 60000 })
    const first = answer.content[0]
    assert.ok(first?.type === 'text')
    return { failed: answer.isError === true, data: JSON.parse(first.text) }
  }
  const cashBook = await fixture.prisma.financeCashBook.findUniqueOrThrow({ where: { organizationId_teamId_entityKey: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, entityKey: 'default',
  } } })
  const bookId = cashBook.id
  const open = async (command: FinanceCashEffectCommand, key = randomUUID()) => {
    const pending = await run(writer, 'write', save, { key, command })
    assert.equal(pending.data.handoff, 'approval', JSON.stringify(pending.data))
    assert.equal(pending.data.performed, false)
    return { row: FinanceCashEffectProposalSchema.parse(pending.data.proposal), page: pending.data.page }
  }
  const agree = (row: FinanceCashEffectProposal, decision: 'approved' | 'declined' = 'approved') =>
    fixture.person('POST', path + row.id + '/decision', { decision, intentHash: row.intentHash })
  const approve = async (row: FinanceCashEffectProposal) => {
    const review = await fixture.person('GET', path + row.id)
    assert.equal(review.status, 200, JSON.stringify(review.body))
    assert.deepEqual(review.body?.data, row)
    const response = await agree(row)
    assert.equal(response.status, 200, JSON.stringify(response.body))
    const result = FinanceCashEffectProposalSchema.parse(response.body?.data)
    assert.equal(result.status, 'completed')
    assert.equal(result.receipt?.key, row.id)
    const found = await fixture.prisma.financeCashMutation.findUniqueOrThrow({
      where: { bookId_key: { bookId, key: row.id } },
    })
    assert.equal(found.actorId, row.approverId)
    assert.equal(found.resultId, result.receipt?.resultId)
    const readback = await run(writer, 'read', get, { proposalId: row.id })
    assert.equal(readback.failed, false)
    assert.deepEqual(readback.data.receipt, result.receipt)
    assert.ok(readback.data.recordPage.endsWith('/' + result.receipt?.resultId))
    assert.deepEqual((await agree(row)).body?.data, result)
    return result.receipt!
  }
  const list = async (page: string, id: string) => {
    const result = await fixture.person('GET', page)
    assert.equal(result.status, 200, JSON.stringify(result.body))
    const rows = result.body?.data as { id: string }[]
    assert.ok(rows.some(row => row.id === id))
  }
  const direct = async (command: Record<string, unknown>) => {
    const response = await fixture.person('POST', cash, { key: randomUUID(), command })
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return (response.body?.data as { resultId: string }).resultId
  }

  const opening = { action: 'account', name: 'USD approval account', date: '2026-01-01',
    opening: { currency: 'USD', amount: '20.00' } } as const
  assert.equal((await run(reader, 'write', save, { key: randomUUID(), command: opening })).failed, true)
  const key = randomUUID()
  const { row: account, page: accountPage } = await open(opening, key)
  assert.deepEqual((await open(opening, key)).row, account)
  assert.equal(new URL(accountPage, fixture.adminOrigin).pathname, '/finance/live/cash/accounts')
  assert.equal((await run(sibling, 'read', get, { proposalId: account.id })).failed, true)
  const programDecision = await fetch(new URL(path + account.id + '/decision', fixture.origin), {
    method: 'POST', headers: { authorization: 'Bearer ' + fixture.tokens.full, origin: fixture.adminOrigin,
      'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approved', intentHash: account.intentHash }),
  })
  assert.ok([401, 403].includes(programDecision.status))
  assert.equal(await fixture.prisma.financeCashAccount.count({ where: { bookId, name: opening.name } }), 0)
  await list(cash + '/effect-proposals?kind=accounts', account.id)
  const destination = await approve(account)
  assert.deepEqual(destination.opening?.money, opening.opening)

  const label = async (command: Record<string, unknown>) => {
    const response = await fixture.person('POST', cash + '/labels', { key: randomUUID(), command })
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return (response.body?.data as { resultId: string }).resultId
  }
  const categoryId = await label({ action: 'create', group: 'category', kind: 'expense', name: 'Materials' })
  const entry = { action: 'entry', accountId: fixture.accountId, date: when, amount: '-12.34',
    description: 'Signed materials', supplierId: fixture.supplierId, receiptId: null, categoryId } as const
  const stale = await open(entry)
  assert.equal(stale.row.review.category?.name, 'Materials')
  await label({ action: 'rename', id: categoryId, name: 'Project materials', expectedRevision: 1 })
  assert.equal((await agree(stale.row)).status, 409)
  assert.equal(await fixture.prisma.financeCashEntry.count({ where: { bookId, description: entry.description } }), 0)
  assert.equal((await agree(stale.row, 'declined')).status, 200)
  const fresh = await open(entry)
  await list(cash + '/effect-proposals?kind=transactions', fresh.row.id)
  assert.equal((await approve(fresh.row)).movements[0]?.money.amount, '-12.34')

  const terms = { action: 'transfer', accountId: fixture.accountId, destinationId: destination.resultId,
    date: when, description: 'Recorded conversion', amount: '70.00', receivedAmount: '90.00', feeAmount: '1.20' } as const
  const staleTransfer = await open(terms)
  await direct({ action: 'archiveAccount', accountId: destination.resultId })
  assert.equal((await agree(staleTransfer.row)).status, 409)
  assert.equal(await fixture.prisma.financeCashEntry.count({ where: { bookId, description: terms.description } }), 0)
  assert.equal((await agree(staleTransfer.row, 'declined')).status, 200)
  await direct({ action: 'reactivateAccount', accountId: destination.resultId })
  const transfer = await open(terms)
  assert.deepEqual(transfer.row.review.movements.map(row => row.money.amount), ['-70.00', '90.00', '-1.20'])
  const group = await approve(transfer.row)
  assert.deepEqual(group.movements.map(row => row.money.amount).sort(), ['-1.20', '-70.00', '90.00'])
  const fee = group.movements.find(row => row.role === 'fee')!
  const reverse = await open({ action: 'reverseEntry', entryId: fee.id, date: '2026-02-06', description: 'Exact correction' })
  assert.equal(new URL(reverse.page, fixture.adminOrigin).pathname, '/finance/live/cash/transactions/' + fee.id)
  await list(cash + '/effect-proposals?kind=transaction&id=' + fee.id, reverse.row.id)
  const reversed = await approve(reverse.row)
  assert.deepEqual(reversed.movements.map(row => row.sourceId).sort(), group.movements.map(row => row.id).sort())
  assert.deepEqual(reversed.movements.map(row => row.money.amount).sort(), ['-90.00', '1.20', '70.00'])

  const bytes = Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF\n`)
  const upload = { action: 'receipt', label: 'Receipt for void test', date: when, supplierId: null,
    money: { currency: 'GBP', amount: '8.00' }, filename: 'void-test.pdf', mime: 'application/pdf',
    original: bytes.toString('base64') }
  const receiptId = await direct(upload)
  await direct({ action: 'postReceipt', receiptId, expectedRevision: 1, accountId: fixture.accountId, date: when })
  const draftOnly = 'nessie_finance_cash_save'
  const wrongState = await run(writer, 'write', draftOnly, { mode: 'void_draft', key: randomUUID(),
    command: { action: 'voidReceipt', receiptId, expectedRevision: 2, reason: 'Draft-only attempt' } })
  assert.equal(wrongState.failed, true)
  assert.equal((await fixture.prisma.financeCashReceipt.findUniqueOrThrow({ where: { id: receiptId } })).voidedAt, null)
  const voided = await open({ action: 'voidReceipt', receiptId, expectedRevision: 2,
    date: '2026-02-06', reason: 'Duplicate evidence' })
  await list(`${cash}/receipts/${receiptId}/proposals?include=voiding`, voided.row.id)
  const revoke = await fixture.prisma.policyRule.findFirstOrThrow({ where: { organizationId: fixture.organizationId,
    scopeId: fixture.teamId, resourceType: 'finance_cash', action: 'revoke' } })
  await deletePolicyRule(fixture.prisma, revoke.id, fixture.organizationId)
  assert.equal((await agree(voided.row)).status, 403)
  assert.equal((await fixture.prisma.financeCashReceipt.findUniqueOrThrow({ where: { id: receiptId } })).voidedAt, null)
  await createPolicyRule(fixture.prisma, { organizationId: fixture.organizationId, scope: 'team', scopeId: fixture.teamId,
    resourceType: 'finance_cash', action: 'revoke', effect: 'allow', createdBy: voided.row.approverId,
    bindings: [{ actorType: 'user', actorId: voided.row.approverId }] })
  const actualVoid = await approve(voided.row)
  assert.equal(actualVoid.voidedReceipt?.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(actualVoid.movements[0]?.money.amount, '8.00')
  const original = await fetch(new URL(`${cash}/receipts/${receiptId}/original`, fixture.origin), {
    headers: { authorization: 'Bearer ' + fixture.browserToken, origin: fixture.adminOrigin },
  })
  assert.equal(original.status, 200)
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes)
  const history = await fixture.prisma.financeCashReceiptChange.findUniqueOrThrow({ where: {
    bookId_receiptId_revision: { bookId, receiptId, revision: 3 },
  } })
  assert.equal(history.actorId, voided.row.approverId)
  const draftId = await direct({ ...upload, original: Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n%%EOF`).toString('base64') })
  const draft = await open({ action: 'voidReceipt', receiptId: draftId, expectedRevision: 1, reason: 'Cancelled draft' })
  assert.deepEqual((await approve(draft.row)).movements, [])

  const unpostedId = await direct({ ...upload, original: Buffer.from(`%PDF-1.4
% ${randomUUID()}
%%EOF`).toString('base64') })
  const countEntries = () => fixture.prisma.financeCashEntry.count({ where: { bookId } })
  const before = await countEntries()
  const args = { mode: 'void_draft', key: randomUUID(), command: { action: 'voidReceipt', receiptId: unpostedId,
    expectedRevision: 1, reason: 'Cancelled unposted receipt' } }
  assert.equal((await run(reader, 'write', draftOnly, args)).failed, true)
  const saved = await run(writer, 'write', draftOnly, args)
  assert.deepEqual(saved, { failed: false, data: { key: args.key, resultId: unpostedId } })
  assert.deepEqual(await run(writer, 'write', draftOnly, args), saved)
  assert.ok((await fixture.prisma.financeCashReceipt.findUniqueOrThrow({ where: { id: unpostedId } })).voidedAt)
  assert.equal(await countEntries(), before)
})
