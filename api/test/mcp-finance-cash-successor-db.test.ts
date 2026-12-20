import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashBankMatchProposalSchema } from '@nessie/schemas/finance-cash'
import { FinanceCashRecoveryCapabilitySchema, FinanceCashRecoveryResultSchema } from '@nessie/schemas/finance-cash-recovery'

import { deletePolicyRule } from '../src/services/policy-rules.js'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const dbTest = financeMcpDbAvailable ? test : test.skip
const base = '/api/v1/finance/cash/operations'
const grants = '/api/v1/workflows/policy/rules'
const operationTool = 'nessie_finance_operation_get'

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
  const run = async (client: Client, key: string, mode: 'cash_operation' | 'change' = 'cash_operation') => {
    const result = await client.callTool({ name: 'nessie_tool_run_read', arguments: { name: operationTool, arguments: { mode, key } } },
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
  const saved = await person('POST', '/api/v1/finance/cash/payables', { key: billKey, command: {
    action: 'bill', supplierId, reference: 'Successor recovery', issuedOn: today, dueOn: today,
    money: { currency: 'GBP', amount: '40.00' },
  } })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const billId = (saved.body?.data as { resultId: string }).resultId
  const paymentKey = randomUUID()
  const payment = await person('POST', '/api/v1/finance/cash/payables', { key: paymentKey, command: {
    action: 'payment', billId, expectedRevision: 1, accountId, date: today, amount: '10.00', reference: 'Recovery payment',
  } })
  assert.equal(payment.status, 200, JSON.stringify(payment.body))
  const exportKey = randomUUID(), reports = '/api/v1/finance/cash/reports/exports'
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
  const own = await run(successor, billKey, 'change')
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
    where: { organizationId_teamId_entityKey: { organizationId, teamId, entityKey: 'default' } }, select: { id: true },
  })
  const original = await prisma.financeCashMutation.findUniqueOrThrow({
    where: { bookId_key: { bookId: book.id, key: billKey } }, select: { actorId: true, inputHash: true },
  })
  const legacyKey = randomUUID()
  await prisma.financeCashMutation.create({ data: { ...original, bookId: book.id, key: legacyKey, resultId: billId } })
  assert.deepEqual(await lookup(legacyKey), denied)
  const owner = await connect(fixture.tokens.readOnly)
  assert.equal((await run(owner, legacyKey, 'change')).data.resultId, billId)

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

dbTest('cash, supplier, schedule and bank approvals share exact successor recovery', { timeout: 600_000 }, async t => {
  const fixture = await openFinanceMcpFixture({ cashOnly: true, withSuccessor: true })
  const { person, accountId, supplierId, teamId, recoveryPerson, prisma } = fixture
  assert.ok(recoveryPerson)
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (token: string) => {
    const sdk = new Client({ name: 'Finance interoperability', version: '1' })
    clients.push(sdk)
    await sdk.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }))
    return sdk
  }
  const program = await connect(fixture.tokens.full)
  const successor = await connect(recoveryPerson.credential.token)
  const tool = async (sdk: Client, effect: 'read' | 'write', name: string, args: Record<string, unknown>) => {
    const response = await sdk.callTool({
      name: 'nessie_tool_run_' + effect, arguments: { name: 'nessie_finance_' + name, arguments: args },
    }, undefined, { timeout: 60_000 })
    const content = response.content[0]
    assert.ok(content?.type === 'text')
    return { isError: response.isError === true, body: JSON.parse(content.text) as unknown }
  }
  const save = (command: Record<string, unknown>, key = randomUUID()) =>
    tool(program, 'write', 'cash_save', { key, command })
  const approve = async (name: 'cash_save' | 'payable_propose', command: Record<string, unknown>,
    pathname: string, submittedKey = randomUUID()) => {
    const opened = await tool(program, 'write', name, { key: submittedKey, command })
    const ask = z.object({
      handoff: z.literal('approval'), performed: z.literal(false), page: z.string(),
      proposal: z.object({ id: z.string().uuid(), intentHash: z.string(), status: z.literal('pending') }),
    }).parse(opened.body)
    const page = new URL(ask.page, fixture.adminOrigin)
    assert.equal(page.pathname, pathname)
    assert.equal(page.searchParams.get('proposal'), ask.proposal.id)
    const path = '/api/v1/finance/proposals/' + ask.proposal.id
    assert.equal((await person('GET', path)).status, 200)
    const recorded = await person('POST', path + '/decision', { decision: 'approved', intentHash: ask.proposal.intentHash })
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body))
    const completed = z.object({ status: z.literal('completed'), receipt: z.object({
      key: z.string().uuid(), resultId: z.string().uuid().optional(), billId: z.string().uuid().optional(),
      entryId: z.string().uuid().nullable().optional(),
    }).passthrough() }).parse(recorded.body?.data)
    assert.equal(completed.receipt.key, ask.proposal.id)
    const outcome = await tool(program, 'read', 'proposal_get', { proposalId: ask.proposal.id })
    assert.equal(outcome.isError, false, JSON.stringify(outcome.body))
    assert.deepEqual(z.object({ receipt: z.unknown() }).parse(outcome.body).receipt, completed.receipt)
    const resultId = completed.receipt.resultId ?? completed.receipt.billId
    assert.ok(resultId)
    return { ...completed.receipt, resultId }
  }
  const recovery = async (key: string) => {
    const outcome = await tool(successor, 'read', 'operation_get', { mode: 'cash_operation', key })
    assert.equal(outcome.isError, false, JSON.stringify(outcome.body))
    return FinanceCashRecoveryResultSchema.parse(outcome.body).effect
  }
  const inventory = await tool(program, 'read', 'operation_list', {})
  const operations = z.object({ operations: z.array(z.object({
    operation: z.string(), completedBy: z.string(), proposalTool: z.string().optional(),
  })) }).parse(inventory.body).operations
  for (const [operation, name] of [
    ['cash.entry', 'cash_save'], ['cash.postScheduled', 'cash_save'], ['cash.statementImport', 'cash_save'],
    ['payable.payment', 'payable_propose'], ['cash.matchGroup', 'cash_save'],
  ]) {
    assert.deepEqual(operations.find(item => item.operation === operation),
      { operation, completedBy: 'person', proposalTool: 'nessie_finance_' + name })
  }

  const date = new Date().toISOString().slice(0, 10)
  const prefix = '/finance/live/cash/'
  const debit = await approve('cash_save', { action: 'entry', accountId, date, amount: '-40.00',
    description: 'Recorded supplier debit', supplierId, receiptId: null }, prefix + 'transactions')
  const bill = await approve('payable_propose', { action: 'bill', supplierId, reference: 'Approved supplier bill',
    issuedOn: date, dueOn: date, money: { currency: 'GBP', amount: '40.00' } }, prefix + 'suppliers/' + supplierId)
  const allocated = await approve('payable_propose', { action: 'payment', billId: bill.resultId, expectedRevision: 1,
    accountId, date, amount: '40.00', reference: 'Attach saved debit', existingEntryId: debit.resultId },
    prefix + 'suppliers/' + supplierId)
  assert.equal(allocated.entryId, debit.resultId)
  assert.equal(await prisma.financeCashEntry.count({ where: { accountId, amount: '-40.00' } }), 1)

  const preparedSchedule = await save({ action: 'schedule', accountId, date, description: 'Service charge',
    amount: '-2.00', unit: 'month', interval: 1, endsOn: null, count: null })
  assert.equal(preparedSchedule.isError, false, JSON.stringify(preparedSchedule.body))
  const schedule = z.object({ resultId: z.string().uuid() }).parse(preparedSchedule.body).resultId
  const occurrence = await approve('cash_save', { action: 'postScheduled', scheduleId: schedule,
    expectedDate: date, expectedRevision: 0 }, prefix + 'schedules/' + schedule)

  const csv = Buffer.from('reference,date,description,amount\nMAT-42,' + date + ',Supplier debit and fee,-42.00\n')
  const statement = await approve('cash_save', { action: 'statementImport', source: {
    accountId, endDate: date, closingAmount: '958.00', filename: 'interop.csv', original: csv.toString('base64'),
  } }, prefix + 'reconciliation')
  const line = await prisma.financeCashStatementLine.findFirstOrThrow({ where: { statementId: statement.resultId } })
  const cashPath = '/api/v1/finance/cash'
  const reviewPath = '/api/v1/finance/proposals/'
  const match = { action: 'matchGroup', lineId: line.id, entryIds: [debit.resultId, occurrence.resultId], expectedEntryIds: [] as string[] }
  const unlink = { ...match, entryIds: [], expectedEntryIds: match.entryIds }
  const openMatch = async (command: typeof match, key = randomUUID()) => {
    const answer = await save(command, key)
    const step = z.object({ handoff: z.literal('approval'), performed: z.boolean(), page: z.string(),
      proposal: FinanceCashBankMatchProposalSchema }).parse(answer.body)
    assert.equal(step.performed, step.proposal.status === 'completed')
    const page = new URL(step.page, fixture.adminOrigin)
    assert.equal(page.pathname, prefix + 'reconciliation/' + line.id)
    assert.equal(page.searchParams.get('proposal'), step.proposal.id)
    return step.proposal
  }
  const decide = (proposal: Awaited<ReturnType<typeof openMatch>>, decision: 'approved' | 'declined' = 'approved') =>
    person('POST', reviewPath + proposal.id + '/decision', { decision, intentHash: proposal.intentHash })
  const pairedMatch = await openMatch(match)
  const list = await person('GET', cashPath + '/bank-lines/' + line.id + '/proposals')
  assert.equal(list.status, 200, JSON.stringify(list.body))
  const available = FinanceCashBankMatchProposalSchema.array().parse(list.body?.data)
  assert.deepEqual(available.map(row => row.id), [pairedMatch.id])
  assert.deepEqual(FinanceCashBankMatchProposalSchema.parse((await person('GET', reviewPath + pairedMatch.id)).body?.data),
    pairedMatch)
  assert.equal(pairedMatch.review.lineAmount, '-42.00')
  assert.equal(pairedMatch.review.lineReference, 'MAT-42')
  assert.equal(pairedMatch.review.lineDate, date)
  assert.deepEqual(pairedMatch.review.previousEntries, [])
  assert.deepEqual(pairedMatch.review.entries.map(entry => [entry.description, entry.date, entry.amount]).sort(),
    [['Recorded supplier debit', date, '-40.00'], ['Service charge', date, '-2.00']])
  const matchedCount = () => prisma.financeCashEntry.count({ where: { matchedLineId: line.id } })
  const historyCount = () => prisma.financeCashBankMatchEvent.count({ where: { lineId: line.id } })
  const cashPosition = () => prisma.financeCashEntry.aggregate({
    where: { accountId }, _count: true, _sum: { amount: true },
  })
  const originalCash = await cashPosition()
  assert.equal(await matchedCount(), 0)
  assert.equal(await historyCount(), 0)

  const pairedDecision = await fetch(fixture.origin + reviewPath + pairedMatch.id + '/decision', {
    method: 'POST', headers: { authorization: 'Bearer ' + fixture.tokens.full, origin: fixture.adminOrigin,
      'content-type': 'application/json' }, body: JSON.stringify({ intentHash: pairedMatch.intentHash, decision: 'approved' }),
  })
  assert.ok([401, 403].includes(pairedDecision.status))
  await pairedDecision.body?.cancel()
  const sibling = await connect(fixture.tokens.sibling)
  const unseen = await tool(sibling, 'read', 'proposal_get', { proposalId: pairedMatch.id })
  assert.equal(unseen.isError, true)
  assert.equal(z.object({ code: z.string() }).parse(unseen.body).code, 'FINANCE_CASH_NOT_FOUND')
  const wrongBook = await tool(sibling, 'write', 'cash_save', { command: match, key: randomUUID() })
  assert.equal(wrongBook.isError, true)
  assert.equal(z.object({ code: z.string() }).parse(wrongBook.body).code, 'FINANCE_CASH_NOT_FOUND')
  assert.equal(await matchedCount(), 0)

  for (const command of [match, unlink]) {
    const direct = await person('POST', cashPath, { key: randomUUID(), command })
    assert.equal(direct.status, 200, JSON.stringify(direct.body))
  }
  assert.equal(await matchedCount(), 0)
  assert.equal(await historyCount(), 2)
  assert.equal((await decide(pairedMatch)).status, 409, 'A match and unlink retire the previous review even when IDs match again')
  assert.equal(await historyCount(), 2)

  const declined = await openMatch(match)
  const rejection = await decide(declined, 'declined')
  assert.equal(rejection.status, 200, JSON.stringify(rejection.body))
  assert.equal(FinanceCashBankMatchProposalSchema.parse(rejection.body?.data).status, 'declined')
  assert.equal((await decide(declined)).status, 409)
  assert.equal(await matchedCount(), 0)

  const originalKey = randomUUID()
  const fresh = await openMatch(match, originalKey)
  assert.deepEqual(await openMatch({ ...match, entryIds: [...match.entryIds].reverse() }, originalKey), fresh)
  const deniedLink = await person('POST', grants, { resourceType: 'finance_cash', action: 'link', scope: 'team', scopeId: teamId,
    effect: 'deny', priority: 100, bindings: [{ actorType: 'user', actorId: fresh.approverId }] })
  assert.equal(deniedLink.status, 201, JSON.stringify(deniedLink.body))
  const deniedId = z.object({ id: z.string().uuid() }).parse(deniedLink.body?.data).id
  try {
    assert.equal((await decide(fresh)).status, 403)
    assert.equal(await matchedCount(), 0)
  } finally {
    await deletePolicyRule(prisma, deniedId, fixture.organizationId)
  }
  const matched = await decide(fresh)
  assert.equal(matched.status, 200, JSON.stringify(matched.body))
  const resolved = FinanceCashBankMatchProposalSchema.parse(matched.body?.data)
  assert.deepEqual(resolved.receipt, { key: fresh.id, resultId: line.id })
  assert.equal(resolved.status, 'completed')
  assert.deepEqual(await openMatch(match, originalKey), resolved)
  assert.deepEqual((await decide(fresh)).body?.data, resolved)
  assert.equal(await matchedCount(), 2)
  assert.equal(await historyCount(), 3)
  assert.equal(await prisma.financeCashBankMatchEvent.count({ where: { lineId: line.id, key: fresh.id } }), 1)
  assert.deepEqual(await cashPosition(), originalCash)
  const matchRecord = await tool(program, 'read', 'proposal_get', { proposalId: fresh.id })
  const readback = z.object({ receipt: z.unknown(), recordPage: z.string() }).parse(matchRecord.body)
  assert.deepEqual(readback.receipt, resolved.receipt)
  assert.equal(new URL(readback.recordPage, fixture.adminOrigin).pathname, prefix + 'reconciliation/' + line.id)

  const before = await tool(successor, 'read', 'operation_get', { mode: 'cash_operation', key: fresh.id })
  assert.deepEqual(before.body, (await tool(successor, 'read', 'operation_get', { mode: 'cash_operation', key: randomUUID() })).body)
  for (const resourceType of ['finance_cash', 'finance_cash_recovery']) {
    const grant = await person('POST', grants, { resourceType, action: 'view', scope: 'team', scopeId: teamId,
      effect: 'allow', priority: 100, bindings: [{ actorType: 'user', actorId: recoveryPerson.userId }] })
    assert.equal(grant.status, 201, JSON.stringify(grant.body))
  }
  assert.deepEqual(await recovery(debit.key), { action: 'entry', target: { kind: 'entry', id: debit.resultId } })
  assert.deepEqual(await recovery(allocated.key),
    { action: 'payable.payment', target: { kind: 'bill', id: bill.resultId, supplierId } })
  assert.deepEqual(await recovery(occurrence.key),
    { action: 'postScheduled', target: { kind: 'entry', id: occurrence.resultId } })
  assert.deepEqual(await recovery(statement.key),
    { action: 'statementImport', target: { kind: 'statement', id: statement.resultId } })
  assert.deepEqual(await recovery(fresh.id), { action: 'matchGroup', target: { kind: 'bankLine', id: line.id } })
  const linked = await recoveryPerson.person('GET', '/api/v1/finance/cash?area=reconciliation&lineId=' + line.id)
  assert.equal(linked.status, 200)
  const rows = z.object({ rows: z.array(z.object({ matchedEntries: z.array(z.object({ id: z.string() })) })) })
    .parse(linked.body?.data).rows
  assert.deepEqual(rows[0]?.matchedEntries.map(entry => entry.id).sort(), [debit.resultId, occurrence.resultId].sort())

  const undo = await openMatch(unlink)
  assert.equal(undo.review.previousMatchKey, fresh.id)
  assert.equal(undo.review.previousEntries.length, 2)
  assert.deepEqual(undo.review.entries, [])
  const unlinked = await decide(undo)
  assert.equal(unlinked.status, 200, JSON.stringify(unlinked.body))
  const unlinkReceipt = FinanceCashBankMatchProposalSchema.parse(unlinked.body?.data).receipt
  assert.deepEqual(unlinkReceipt, { key: undo.id, resultId: line.id })
  assert.equal(await matchedCount(), 0)
  assert.equal(await historyCount(), 4)
  assert.deepEqual(await cashPosition(), originalCash)
  const revoked = await openMatch(match)
  await fixture.revoke('full')
  assert.ok((await decide(revoked)).status >= 400)
  assert.equal(await historyCount(), 4)
  assert.equal(await matchedCount(), 0)
  assert.deepEqual(await cashPosition(), originalCash)
})
