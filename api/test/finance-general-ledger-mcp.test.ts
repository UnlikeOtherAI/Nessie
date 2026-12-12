import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { GENERAL_LEDGER_PATH, GeneralLedgerProposalSchema, GeneralLedgerReportSchema, GeneralLedgerWorkspaceSchema,
  type GeneralLedgerCommand } from '@nessie/schemas/finance-general-ledger'
import { FinanceLedgerActivitySchema, FinanceLedgerStatementSchema } from '@nessie/schemas/finance-general-ledger-statements'
import { openFinanceMcpFixture, financeMcpDbAvailable } from './fixtures/finance-mcp-journey.js'

const api = '/api/v1/finance/general-ledger'
const propose = 'nessie_finance_ledger_propose'
const read = 'nessie_finance_ledger_get'
const get = 'nessie_finance_proposal_get'

test('paired ledger proposals use the signed decision and return the exact posted receipt over MCP', {
  skip: !financeMcpDbAvailable || Boolean(process.env.CI),
}, async t => {
  const fixture = await openFinanceMcpFixture({})
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await fixture.close() }
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'General ledger qualification', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const writer = await connect(fixture.tokens.full)
  const reader = await connect(fixture.tokens.readOnly)
  const otherTeam = await connect(fixture.tokens.sibling)
  const call = async (client: Client, name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60000 })
    const first = result.content[0]
    assert.ok(first?.type === 'text')
    return { failed: result.isError === true, data: JSON.parse(first.text) }
  }
  const run = (client: Client, effect: 'read' | 'write', name: string, args: Record<string, unknown>) =>
    call(client, `nessie_tool_run_${effect}`, { name, arguments: args })
  const descriptions = await call(writer, 'nessie_tool_section_get', { section: 'finance-ledger' })
  assert.equal(descriptions.failed, false)
  assert.ok(descriptions.data.tools.some((tool: { name: string }) => tool.name === propose))
  assert.ok(descriptions.data.tools.some((tool: { name: string }) => tool.name === read))
  const open = async (command: GeneralLedgerCommand, key = randomUUID()) => {
    const response = await run(writer, 'write', propose, { key, command })
    assert.equal(response.failed, false, JSON.stringify(response.data))
    const { page, recordPage, ...body } = response.data
    const row = GeneralLedgerProposalSchema.parse(body)
    assert.equal(new URL(page, fixture.adminOrigin).pathname, GENERAL_LEDGER_PATH)
    assert.equal(new URL(page, fixture.adminOrigin).searchParams.get('proposal'), row.id)
    assert.equal(recordPage, null)
    return row
  }
  const decide = async (row: ReturnType<typeof GeneralLedgerProposalSchema.parse>, decision: 'approved' | 'declined') => {
    const response = await fixture.person('POST', `/api/v1/finance/proposals/${row.id}/decision`,
      { decision, intentHash: row.intentHash })
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return GeneralLedgerProposalSchema.parse(response.body?.data)
  }
  const workspace = async () => {
    const response = await run(writer, 'read', read, { query: { kind: 'workspace' } })
    assert.equal(response.failed, false, JSON.stringify(response.data))
    return GeneralLedgerWorkspaceSchema.parse(response.data)
  }
  const setup = { action: 'setup', currency: 'GBP', opensOn: '2026-01-01' } as const
  assert.equal((await run(reader, 'write', propose, { key: randomUUID(), command: setup })).failed, true)
  const setupRow = await open(setup)
  assert.equal(setupRow.status, 'pending')
  assert.equal((await workspace()).book, null)
  assert.equal((await run(otherTeam, 'read', get, { proposalId: setupRow.id })).failed, true)
  await decide(setupRow, 'approved')
  assert.equal((await workspace()).book?.throughSequence, '1')
  const add = async (code: string, kind: 'asset' | 'income') =>
    (await decide(await open({ action: 'account', code, name: code, kind }), 'approved')).receipt!.id
  const bank = await add('BANK', 'asset')
  const income = await add('SALES', 'income')
  const input = { action: 'post', kind: 'accrual', date: '2026-02-10', memo: 'Approved accrual',
    lines: [{ accountId: bank, side: 'debit', amount: '18.00' }, { accountId: income, side: 'credit', amount: '18.00' }] } as const
  const command: GeneralLedgerCommand = { ...input, lines: [...input.lines] }
  const row = await open(command)
  const missing = await fixture.person('GET', api + '/proposals')
  assert.equal(missing.status, 200)
  assert.deepEqual(GeneralLedgerProposalSchema.array().parse(missing.body?.data).map(entry => entry.id), [row.id])
  const posted = await decide(row, 'approved')
  assert.equal(posted.receipt?.key, row.id)
  assert.deepEqual((await decide(row, 'approved')).receipt, posted.receipt)
  const checked = await run(writer, 'read', get, { proposalId: row.id })
  assert.equal(checked.failed, false)
  assert.deepEqual(checked.data.receipt, posted.receipt)
  assert.match(checked.data.recordPage, new RegExp(`/journals/${posted.receipt!.id}\\?throughSequence=4$`))
  const period = { from: '2026-02-01', until: '2026-02-28' }
  const snapshot = await run(reader, 'read', read, { query: { kind: 'statement', period } })
  assert.equal(snapshot.failed, false, JSON.stringify(snapshot.data))
  const statement = FinanceLedgerStatementSchema.parse(snapshot.data)
  assert.equal(statement.profitAndLoss.net, '18.00')
  const pin = { ...period, bookId: statement.bookId, throughSequence: statement.throughSequence }
  const account = await run(reader, 'read', read, { query: { kind: 'account_activity', accountId: income,
    filter: { ...pin, mode: 'period' } } })
  const activity = FinanceLedgerActivitySchema.parse(account.data)
  assert.equal(activity.account.periodAmount, '18.00')
  assert.deepEqual(activity.entries.map(line => line.journalId), [posted.receipt!.id])
  const bytesFor = async (format: 'csv' | 'json') => {
    const exported = await run(reader, 'read', read, { query: { kind: 'statement_download', period: pin, format } })
    assert.equal(exported.failed, false, JSON.stringify(exported.data))
    const address = fixture.origin + api + '/reports/exports/' + format + '?' + new URLSearchParams(pin)
    const signed = await fetch(address, { headers: { authorization: 'Bearer ' + fixture.browserToken, origin: fixture.adminOrigin } })
    assert.equal(signed.status, 200)
    assert.equal(exported.data.mime, signed.headers.get('content-type')?.split(';')[0])
    assert.ok(signed.headers.get('content-disposition')?.includes(exported.data.filename))
    const bytes = Buffer.from(await signed.arrayBuffer())
    assert.deepEqual(Buffer.from(exported.data.content, 'utf8'), bytes)
    return bytes
  }
  const csv = await bytesFor('csv')
  assert.deepEqual(JSON.parse((await bytesFor('json')).toString('utf8')), statement)
  assert.equal((await run(otherTeam, 'read', read, { query: { kind: 'statement_download', period: pin, format: 'csv' } })).failed, true)
  const missingPin = await reader.callTool({ name: 'nessie_tool_run_read', arguments: {
    name: read, arguments: { query: { kind: 'statement_download', period, format: 'csv' } },
  } })
  assert.equal(missingPin.isError, true)
  const invalidArguments = missingPin.content[0]
  assert.ok(invalidArguments?.type === 'text')
  assert.match(invalidArguments.text, /bookId/)
  assert.match(invalidArguments.text, /throughSequence/)
  const reversed = await open({ action: 'reverse', journalId: posted.receipt!.id, date: '2026-02-12', memo: 'Reverse accrual' })
  assert.deepEqual(reversed.review.lines.map(line => line.side), ['credit', 'debit'])
  await decide(reversed, 'approved')
  assert.deepEqual(await bytesFor('csv'), csv)
  const report = await run(writer, 'read', read, { query: { kind: 'report', period: { from: '2026-02-01', until: '2026-02-28' } } })
  assert.equal(GeneralLedgerReportSchema.parse(report.data).profitAndLoss.net, '0.00')
  const until = '2026-02-28'
  const coverage = await run(writer, 'read', read, { query: { kind: 'close_review', filter: { until } } })
  assert.equal(coverage.failed, false, JSON.stringify(coverage.data))
  const closeCommand = { action: 'close', date: until, memo: 'Cutoff checked',
    expectedSourceCoverage: coverage.data.hash, expectedThroughSequence: '5' } as const
  const close = await open(closeCommand)
  assert.equal(close.review.closeCoverage?.hash, coverage.data.hash)
  const laterSource = await fixture.person('POST', '/api/v1/finance/cash', { key: randomUUID(), command: {
    action: 'entry', accountId: fixture.accountId, date: '2026-02-16', description: 'New cutoff source', amount: '-9.00',
    supplierId: null, receiptId: null,
  } })
  assert.equal(laterSource.status, 200)
  const cashEntry = (laterSource.body?.data as { resultId: string }).resultId
  const candidates = await run(writer, 'read', read, { query: { kind: 'counterparts', source: { kind: 'cash_entry', id: cashEntry } } })
  const signedCandidates = await fixture.person('GET', api + '/sources/cash_entry/' + cashEntry + '/counterparts')
  assert.equal(signedCandidates.status, 200)
  assert.deepEqual(candidates.data, signedCandidates.body?.data)
  const stale = await fixture.person('POST', `/api/v1/finance/proposals/${close.id}/decision`,
    { decision: 'approved', intentHash: close.intentHash })
  assert.equal(stale.status, 409)
  assert.equal((await workspace()).book?.closedThrough, null)
  await decide(close, 'declined')
  const updated = await run(writer, 'read', read, { query: { kind: 'close_review', filter: { until } } })
  assert.equal(updated.failed, false, JSON.stringify(updated.data))
  assert.equal(updated.data.pending, coverage.data.pending + 1)
  await decide(await open({ ...closeCommand, expectedSourceCoverage: updated.data.hash }), 'approved')
  assert.equal((await workspace()).book?.closedThrough, until)
})
