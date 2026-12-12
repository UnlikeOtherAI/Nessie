import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { saveFinanceCash } from '../src/services/finance-cash/service.js'
import { saveFinancePayable } from '../src/services/finance-payables/service.js'
import { prepareFinanceNativeAccess } from '../src/services/finance-native-access.js'
import { verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { openFinanceMcpFixture, financeMcpDbAvailable,
  type FinanceMcpCredential } from './fixtures/finance-mcp-journey.js'

/**
 * Finance through the real `/mcp` endpoint over loopback HTTP with the official
 * MCP SDK client (docs/testing/finance-mcp.md): every domain is listed, read and
 * prepared on synthetic saved records; person steps are handed over, completed
 * on the Finance routes and read back; and each denial is observed.
 */

// Tool answers are the canonical service JSON, asserted field by field below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>
type Answer = { isError: boolean; payload: Json; content: Json[] }

const dbTest = financeMcpDbAvailable ? test : test.skip
const PNG = (label: string) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(label)])
  .toString('base64')
const today = new Date().toISOString().slice(0, 10)

dbTest('Finance over the real MCP endpoint: reads, preparation, person steps and refusals', { timeout: 900_000 },
  async t => {
    const fixture = await openFinanceMcpFixture()
    t.after(fixture.close)
    const { prisma, person, accountId, supplierId, ledgerId, teamId, siblingTeamId } = fixture
    const clients: Client[] = []
    t.after(async () => { for (const client of clients) await client.close() })
    const connect = async (name: FinanceMcpCredential) => {
      const client = new Client({ name: 'finance-mcp-proof', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl),
        { requestInit: { headers: { authorization: 'Bearer ' + fixture.tokens[name] } } }))
      clients.push(client)
      return client
    }
    const full = await connect('full')
    const effects = new Map<string, string>()
    const read = async (client: Client, name: string, args: Json): Promise<Answer> => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }) as
        { isError?: boolean; content: Json[] }
      const text = result.content.find(item => item.type === 'text')?.text as string
      // A plain-text answer is the SDK reporting a thrown error, which no Finance tool may produce.
      assert.ok(text.trimStart().startsWith('{'), `${name} ${String(args.name ?? '')} answered: ${text}`)
      return { isError: result.isError === true, payload: JSON.parse(text) as Json, content: result.content }
    }
    const call = (name: string, args: Json = {}, client = full, extra: Json = {}) => {
      const effect = effects.get(name)
      assert.ok(effect, name + ' is listed in the Finance section')
      return read(client, 'nessie_tool_run_' + effect, { name, arguments: args, ...extra })
    }
    const ok = async (name: string, args: Json = {}, client = full): Promise<Json> => {
      const answer = await call(name, args, client)
      assert.equal(answer.isError, false, `${name} failed: ${JSON.stringify(answer.payload)}`)
      return answer.payload
    }
    const refused = async (name: string, args: Json, code: string | RegExp, client = full) => {
      const answer = await call(name, args, client)
      assert.equal(answer.isError, true, `${name} should refuse: ${JSON.stringify(answer.payload)}`)
      const seen = String(answer.payload.code ?? answer.payload.scope ?? answer.payload.error)
      if (typeof code === 'string') assert.equal(seen, code, `${name}: ${JSON.stringify(answer.payload)}`)
      else assert.match(seen, code, `${name}: ${JSON.stringify(answer.payload)}`)
      return answer.payload
    }

    await t.test('discovery lists the Finance sections with typed schemas and effects', async () => {
      const financeSections = ['finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports']
      const sections = (await read(full, 'nessie_tool_section_list', { domain: 'finance' })).payload.sections as Json[]
      for (const id of financeSections) assert.ok(sections.some(section => section.id === id), `${id} is discoverable`)
      const allIndex: Json[] = []
      for (const id of financeSections) {
        allIndex.push(...((await read(full, 'nessie_tool_section_list', { section: id })).payload.tools as Json[]))
      }
      const described = (await read(full, 'nessie_tool_section_get',
        { tools: allIndex.map(tool => tool.name) })).payload.tools as Json[]
      assert.equal(described.length, allIndex.length)
      for (const tool of described) {
        effects.set(tool.name, tool.effect)
        assert.equal(tool.inputSchema.type, 'object')
        assert.ok(tool.description.length > 20)
      }
      const save = described.find(tool => tool.name === 'nessie_finance_cash_save')!
      const schema = JSON.stringify(save.inputSchema)
      for (const field of ['postReceipt', 'expectedRevision', 'accountId', 'statementImport', 'closingAmount'])
        assert.ok(schema.includes(field), 'The canonical cash command types ' + field)
    })

    await t.test('overview and operation list say what a program may do', async () => {
      const overview = await ok('nessie_finance_overview')
      assert.equal(overview.teamId, teamId)
      assert.equal(overview.invoicing.ledger.id, ledgerId)
      assert.equal(overview.clients.state, 'ready')
      assert.equal(overview.cash.balances[0].currency, 'GBP')
      assert.deepEqual(overview.invoicing.admittedActions,
        ['issuer', 'invoice', 'credit', 'settlement', 'forecast'].map(kind => ({ resourceType: 'finance_' + kind,
          action: 'view' })))
      const reader = await connect('readOnly')
      const readable = await ok('nessie_finance_overview', {}, reader)
      assert.equal(readable.invoicing.ledger.id, ledgerId)
      assert.deepEqual(readable.invoicing.admittedActions, overview.invoicing.admittedActions)
      const sibling = await connect('sibling')
      const other = await ok('nessie_finance_overview', {}, sibling)
      assert.equal(other.teamId, siblingTeamId)
      assert.equal(other.invoicing.ledger, null)
      assert.equal((await call('nessie_finance_overview', {}, full, { teamId: siblingTeamId })).isError, true)
      await refused('nessie_finance_overview', {}, 'finance_read', await connect('noFinance'))
      const operations = (await ok('nessie_finance_operation_list')).operations as Json[]
      const side = new Map(operations.map(item => [item.operation, item.completedBy]))
      assert.equal(side.get('cash.receipt'), 'program')
      for (const name of ['cash.postReceipt', 'payable.payment', 'invoice.issue', 'credit.issue',
        'settlement.record', 'allocation.create', 'invoice.email.send', 'books.declare'])
        assert.equal(side.get(name), 'person', name)
    })

    const receiptKey = randomUUID()
    const receipt = { action: 'receipt', label: 'Paper and toner', date: '2026-11-20', supplierId,
      money: { currency: 'GBP', amount: '12.00' }, filename: 'toner.png', mime: 'image/png',
      original: PNG('synthetic toner receipt') }
    let receiptId = ''
    await t.test('receipt capture, retry, original and recovery', async () => {
      const saved = await ok('nessie_finance_cash_save', { key: receiptKey, command: receipt })
      receiptId = saved.resultId
      assert.deepEqual(await ok('nessie_finance_cash_save', { key: receiptKey, command: receipt }), saved)
      assert.equal(await prisma.financeCashReceipt.count({ where: { id: receiptId } }), 1)
      const change = await ok('nessie_finance_operation_get', { mode: 'change', key: receiptKey })
      assert.deepEqual([change.committed, change.resultId], [true, receiptId])
      assert.equal((await ok('nessie_finance_operation_get', { mode: 'change', key: randomUUID() })).committed, false)
      await refused('nessie_finance_cash_save', { key: receiptKey, command: { ...receipt, label: 'Changed' } },
        'FINANCE_CASH_CONFLICT')
      const duplicate = await refused('nessie_finance_cash_save',
        { key: randomUUID(), command: { ...receipt, label: 'Another name' } }, 'FINANCE_CASH_DUPLICATE_RECEIPT')
      assert.equal(duplicate.receiptId, receiptId)
      const file = await call('nessie_finance_receipt_get', { mode: 'file', kind: 'receipt', recordId: receiptId })
      assert.equal(file.content.find(item => item.type === 'image')?.data, receipt.original)
      await ok('nessie_finance_cash_save', { key: randomUUID(), command: { action: 'setReceiptLines', receiptId,
        expectedRevision: 1, lines: [{ description: 'Toner', quantity: '1', unitPrice: '10.00',
          treatment: 'standard', rate: '20' }] } })
      const detail = await ok('nessie_finance_receipt_get', { receiptId })
      assert.deepEqual([detail.write, detail.link, detail.post, detail.void], [true, true, false, false])
      assert.deepEqual([detail.status, detail.revision, detail.lines.total], ['unposted', 2, '12.00'])
    })

    await t.test('categories, templates, schedules, preferences and reporting', async () => {
      const label = await ok('nessie_finance_classification_save',
        { key: randomUUID(), label: { action: 'create', group: 'category', kind: 'expense', name: 'Office' } })
      assert.ok(label.resultId)
      await ok('nessie_finance_cash_save', { key: randomUUID(), command: { action: 'createTemplate', name: 'Rent',
        description: 'Monthly rent', accountId, kind: 'expense', amount: '-250.00' } })
      const schedule = await ok('nessie_finance_cash_save', { key: randomUUID(), command: { action: 'schedule',
        accountId, date: '2026-12-01', description: 'Hosting', amount: '-20.00', unit: 'month', interval: 1,
        endsOn: null, count: null } })
      await ok('nessie_finance_cash_save', { key: randomUUID(), command: { action: 'pauseSchedule',
        scheduleId: schedule.resultId, expectedDate: '2026-12-01', expectedRevision: 0 } })
      const schedules = await ok('nessie_finance_cash_list', { query: { area: 'schedules' } })
      assert.equal(schedules.rows[0].schedule.state, 'paused')
      assert.equal((await ok('nessie_finance_cash_list', { query: { area: 'templates' } })).rows[0].title, 'Rent')
      await ok('nessie_finance_reporting_save', { key: randomUUID(), command: { action: 'rate', from: 'EUR',
        to: 'GBP', date: '2026-11-20', rate: '0.85', source: 'Synthetic', expectedRateId: null } })
      const reporting = await ok('nessie_finance_reporting_get')
      assert.equal(reporting.rates[0].record.rate, '0.85')
      const converted = await ok('nessie_finance_reporting_get',
        { conversion: { money: { currency: 'EUR', amount: '100.00' }, to: 'GBP', date: '2026-11-20' } })
      assert.equal(converted.conversion.money.amount, '85.00')
    })

    let entryId = ''
    await t.test('posting is handed to the person, completed on the route and read back', async () => {
      const key = randomUUID()
      const command = { action: 'postReceipt', receiptId, expectedRevision: 2, accountId, date: '2026-11-21' }
      const handoff = await refused('nessie_finance_cash_save', { key, command }, 'FINANCE_PERSON_REQUIRED')
      const proposal = handoff.proposal
      assert.deepEqual([handoff.performed, handoff.handoff, proposal.key], [false, 'approval', key])
      assert.equal(proposal.status, 'pending')
      assert.equal(proposal.review.revision, 2)
      const page = new URL(handoff.page, fixture.adminOrigin)
      assert.equal(page.pathname, `/finance/live/cash/receipts/${receiptId}`)
      assert.equal(page.searchParams.get('proposal'), proposal.id)
      assert.equal(await prisma.financeCashEntry.count({ where: { receiptId } }), 0)
      assert.equal((await ok('nessie_finance_operation_get', { mode: 'change', key })).committed, false)
      for (const personCommand of [
        { action: 'entry', accountId, date: '2026-11-21', description: 'x', amount: '-1.00', receiptId: null,
          supplierId: null },
        { action: 'account', name: 'Second', date: '2026-11-01', opening: { currency: 'GBP', amount: '5.00' } },
      ]) await refused('nessie_finance_cash_save', { key: randomUUID(), command: personCommand },
        'FINANCE_PERSON_REQUIRED')
      const completed = await person('POST', `/api/v1/finance/proposals/${proposal.id}/decision`,
        { decision: 'approved', intentHash: proposal.intentHash })
      assert.equal(completed.status, 200, JSON.stringify(completed.body))
      const after = await ok('nessie_finance_receipt_get', { receiptId })
      assert.equal(after.status, 'posted')
      entryId = after.movement.id
      const accounts = await ok('nessie_finance_cash_list', { query: { area: 'accounts' } })
      assert.equal(accounts.rows.length, 1)
    })

    await t.test('classification remains available for the posted receipt', async () => {
      const labels = await ok('nessie_finance_classification_get')
      const category = labels.labels.find((item: Json) => item.name === 'Office')
      await ok('nessie_finance_classification_save', { key: randomUUID(), entryId,
        classification: { expectedRevision: 0, splits: [{ categoryId: category.id, amount: '-12.00' }], tagIds: [] } })
      assert.equal((await ok('nessie_finance_classification_get', { entryId })).current.revision, 1)
    })

    await t.test('grouped reconciliation and approved statement effects', async () => {
      const personCash = async (command: Json, key = randomUUID()) => {
        const answer = await person('POST', '/api/v1/finance/cash', { key, command })
        assert.equal(answer.status, 200, JSON.stringify(answer.body))
        return (answer.body as Json).data.resultId as string
      }
      const account = (name: string, currency: string, amount: string) => personCash({
        action: 'account', name, date: '2026-11-01', opening: { currency, amount },
      })
      const from = await account('Treasury GBP', 'GBP', '500.00')
      const to = await account('Treasury JPY', 'JPY', '0')
      const principal = await personCash({ action: 'transfer', accountId: from, destinationId: to,
        description: 'Transfer with charge', date: '2026-11-21', amount: '100.00',
        receivedAmount: '19000', feeAmount: '2.00' })
      const fee = await prisma.financeCashEntry.findFirstOrThrow({ where: { transferFeeForId: principal } })
      const header = 'reference,date,description,amount\n'
      const original = Buffer.from(header + 'FX-102,2026-11-21,Transfer with charge,-102.00\n').toString('base64')
      const source = { accountId: from, endDate: '2026-11-22', closingAmount: '398.00', filename: 'bank.csv', original }
      const review = await ok('nessie_finance_statement_review', { source })
      assert.deepEqual([review.review.rows.length, review.review.issues.length], [1, 0])
      const propose = async (command: Json, key = randomUUID()) => {
        const answer = await refused('nessie_finance_cash_save', { key, command },
          'FINANCE_PERSON_REQUIRED')
        assert.deepEqual([answer.handoff, answer.performed, answer.proposal.status], ['approval', false, 'pending'])
        return answer
      }
      const decide = (proposal: Json, decision: 'approved' | 'declined') => person('POST',
        `/api/v1/finance/proposals/${proposal.id}/decision`, { decision, intentHash: proposal.intentHash })
      const importKey = randomUUID()
      const importing = await propose({ action: 'statementImport', source }, importKey)
      assert.deepEqual((await propose({ action: 'statementImport', source }, importKey)).proposal, importing.proposal)
      assert.deepEqual([importing.proposal.review.rows.length, importing.proposal.review.closingAmount], [1, '398.00'])
      assert.ok(importing.page.endsWith('/finance/live/cash/reconciliation?proposal=' + importing.proposal.id))
      assert.equal(await prisma.financeCashStatement.count({ where: { accountId: from } }), 0)
      const pending = await person('GET', '/api/v1/finance/cash/statement-import-proposals')
      assert.deepEqual((pending.body as Json).data.map((item: Json) => item.id), [importing.proposal.id])
      const imported = await decide(importing.proposal, 'approved')
      assert.equal(imported.status, 200, JSON.stringify(imported.body))
      const statementId = (imported.body as Json).data.receipt.resultId as string
      const lines = await ok('nessie_finance_cash_list', { query: { area: 'reconciliation', statementId } })
      const lineId = lines.rows[0].id as string
      const group = { action: 'matchGroup', lineId, entryIds: [principal, fee.id], expectedEntryIds: [] }
      const ungroup = { ...group, entryIds: [], expectedEntryIds: group.entryIds }
      const line = async () => (await ok('nessie_finance_cash_list', {
        query: { area: 'reconciliation', lineId, lineHistoryPage: 1 } })).rows[0]
      assert.equal((await ok('nessie_finance_cash_save', { mode: 'match_group', key: randomUUID(), command: group })).resultId, lineId)
      assert.deepEqual((await line()).matchedEntries.map((row: Json) => row.amount).sort(), ['-100.00', '-2.00'])

      const closing = await propose({ action: 'statementClose', statementId, expectedRevision: 1 })
      assert.deepEqual([closing.proposal.review.revision, closing.proposal.review.difference], [1, '0.00'])
      assert.ok(closing.page.endsWith(
        `/finance/live/cash/reconciliation/${statementId}?tab=statements&proposal=${closing.proposal.id}`))
      const waiting = await person('GET', `/api/v1/finance/cash/statements/${statementId}/proposals`)
      assert.deepEqual((waiting.body as Json).data.map((item: Json) => item.id), [closing.proposal.id])
      const programDecision = await fetch(fixture.origin + `/api/v1/finance/proposals/${closing.proposal.id}/decision`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + fixture.tokens.full, Origin: fixture.adminOrigin,
          'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'approved', intentHash: closing.proposal.intentHash }),
      })
      assert.equal(programDecision.status, 403)
      assert.equal((await decide({ ...closing.proposal, intentHash: '0'.repeat(64) }, 'approved')).status, 409)
      // The person approves what was reviewed: a line unmatched since then stops the sign-off.
      assert.equal((await line()).matched, true)
      assert.equal((await ok('nessie_finance_cash_save', { mode: 'match_group', key: randomUUID(), command: ungroup })).resultId, lineId)
      assert.equal((await line()).matchHistory.total, 2)
      const cashLink = await prisma.policyRule.findFirstOrThrow({ where: { scopeId: teamId,
        resourceType: 'finance_cash', action: 'link' } })
      await prisma.policyRule.update({ where: { id: cashLink.id }, data: { effect: 'deny' } })
      try {
        const blocked = await decide(closing.proposal, 'approved')
        assert.equal(blocked.status, 403)
      } finally { await prisma.policyRule.update({ where: { id: cashLink.id }, data: { effect: 'allow' } }) }
      assert.equal((await decide(closing.proposal, 'approved')).status, 409)
      assert.equal(await prisma.financeCashStatementEvent.count({ where: { statementId } }), 0)
      await personCash(group)
      const closed = await decide(closing.proposal, 'approved')
      assert.equal(closed.status, 200, JSON.stringify(closed.body))
      assert.equal((await decide(closing.proposal, 'approved')).status, 200)
      assert.equal(await prisma.financeCashStatementEvent.count({ where: { statementId } }), 1)
      const done = await ok('nessie_finance_proposal_get', { proposalId: closing.proposal.id })
      assert.deepEqual([done.status, done.receipt.resultId], ['completed', statementId])
      assert.equal((await ok('nessie_finance_operation_get', { mode: 'change', key: done.receipt.key })).resultId, statementId)

      const reopening = await propose({ action: 'statementReopen', statementId, expectedRevision: 2,
        reason: 'Check the toner line' })
      assert.equal((await decide(reopening.proposal, 'declined')).status, 200)
      const withdrawn = await propose({ action: 'statementReopen', statementId, expectedRevision: 2,
        reason: 'Check it again' })
      assert.equal((await ok('nessie_finance_proposal_cancel', { proposalId: withdrawn.proposal.id })).status,
        'cancelled')
      assert.equal((await decide(withdrawn.proposal, 'approved')).status, 409)
      assert.equal(await prisma.financeCashStatementEvent.count({ where: { statementId } }), 1)
      const reopened = await propose({ action: 'statementReopen', statementId, expectedRevision: 2,
        reason: 'Correct the cutoff date' })
      assert.equal((await decide(reopened.proposal, 'approved')).status, 200)
      const corrected = await propose({ action: 'statementCorrect', statementId, expectedRevision: 3,
        endDate: '2026-11-23', closingAmount: '398.00', reason: 'Use the printed cutoff date' })
      assert.equal((await decide(corrected.proposal, 'approved')).status, 200)
      const reclosed = await propose({ action: 'statementClose', statementId, expectedRevision: 4 })
      assert.equal((await decide(reclosed.proposal, 'approved')).status, 200)
      const readStatement = async (id: string) => (await ok('nessie_finance_cash_list',
        { query: { area: 'reconciliation', statementView: 'statements', statementId: id } })).rows[0].statement
      const history = (await readStatement(statementId)).history
      assert.deepEqual(history.map((row: Json) => row.action), ['closed', 'corrected', 'reopened', 'closed'])
      assert.equal(history[1].previousEndDate, '2026-11-22')
      const csv = await ok('nessie_finance_receipt_get', { mode: 'file', kind: 'statement', recordId: statementId })
      assert.equal(csv.base64, original)
      const empty = await propose({ action: 'statementImport', source: { ...source, endDate: '2026-11-30',
        original: Buffer.from(header).toString('base64') } })
      assert.deepEqual(empty.proposal.review.rows, [])
      const emptyResult = await decide(empty.proposal, 'approved')
      assert.equal(emptyResult.status, 200, JSON.stringify(emptyResult.body))
      const emptyId = (emptyResult.body as Json).data.receipt.resultId
      assert.notEqual(emptyId, statementId)
      assert.equal((await readStatement(emptyId)).canClose, true)
    })

    await t.test('reports are exported and read; supplier bills stay the person’s', async () => {
      const period = { since: '2026-11-01', until: today }
      const report = await ok('nessie_finance_report_get', { report: period })
      assert.ok(report.sources.length >= 1)
      const key = randomUUID()
      const exported = await ok('nessie_finance_report_export', { key, period })
      assert.equal((await ok('nessie_finance_operation_get', { mode: 'change', key })).resultId, exported.resultId)
      const csv = await ok('nessie_finance_report_get', { mode: 'download', exportId: exported.resultId, format: 'csv' })
      assert.match(csv.content, /Toner|Paper and toner/)
      const bill = await person('POST', '/api/v1/finance/cash/payables', { key: randomUUID(), command: {
        action: 'bill', supplierId, reference: 'INV-7', issuedOn: '2026-11-10', dueOn: '2026-12-10',
        money: { currency: 'GBP', amount: '40.00' } } })
      assert.equal(bill.status, 200, JSON.stringify(bill.body))
      const payables = await ok('nessie_finance_payable_get', { query: { supplierId } })
      assert.equal(payables.bills[0].due.amount, '40.00')
      assert.equal(payables.changes.code, 'FINANCE_PERSON_REQUIRED')
      const handoff = await refused('nessie_finance_operation_list', { handoff: true, operation: 'payable.payment',
        subject: { supplierId, billId: payables.bills[0].id } }, 'FINANCE_PERSON_REQUIRED')
      assert.equal(handoff.review.bill.id, payables.bills[0].id)
    })

    await t.test('clients and invoice drafts with CRM and file evidence', async () => {
      const capability = await ok('nessie_finance_client_get', { mode: 'capability' })
      const authorityBindingId = capability.binding.authorityBindingId as string
      const found = await ok('nessie_finance_client_get', { mode: 'search', search: { role: 'business', authorityBindingId } })
      const reference = found.records[0].reference
      assert.equal((await ok('nessie_finance_client_get', { mode: 'resolve', reference })).client.displayName, 'Harbour Studio')
      const evidence = await ok('nessie_finance_draft_get', { mode: 'evidence_list', query: { requestId: randomUUID(),
        source: { kind: 'ticket', id: fixture.evidence.ticketId },
        attachmentIds: [fixture.evidence.attachmentId] } })
      assert.equal(evidence.files[0].filename, 'work-acceptance.txt')
      const content = { ...fixture.draftContent('record-1', '75'),
        evidence: [{ attachmentId: fixture.evidence.attachmentId, purpose: 'supporting' }] }
      const draftId = randomUUID(), key = randomUUID()
      const draft = { contractVersion: 1, key, draftId, expectedRevision: 0, content }
      const saved = await ok('nessie_finance_draft_write', { action: 'save', draft })
      assert.equal(saved.receipt.outcome, 'committed')
      assert.equal((await ok('nessie_finance_draft_write', { action: 'save', draft })).replayed, true)
      assert.equal((await ok('nessie_finance_draft_get', { mode: 'receipt', receiptKey: key })).receipt.draftId, draftId)
      assert.equal((await ok('nessie_finance_draft_get', { draftId })).draft.preview.grossAmount, '90.00')
      assert.ok((await ok('nessie_finance_draft_list')).drafts.some((item: Json) => item.id === draftId))
      const file = await ok('nessie_finance_draft_get',
        { mode: 'file', draftId, attachmentId: fixture.evidence.attachmentId })
      assert.equal(Buffer.from(file.base64, 'base64').toString(), 'Harbour Studio accepted the fixture work.\n')
      const prepare = await refused('nessie_finance_operation_list',
        { handoff: true, operation: 'invoice.prepare', subject: { draftId } }, 'FINANCE_PERSON_REQUIRED')
      assert.equal(prepare.review.revision, 1)
      const deleted = await read(full, 'nessie_tool_run_delete', { name: 'nessie_finance_draft_write',
        arguments: { action: 'delete', draft: { contractVersion: 1, key: randomUUID(), draftId, expectedRevision: 1 } } })
      assert.equal(deleted.isError, false, JSON.stringify(deleted.payload))
      await refused('nessie_finance_draft_get', { draftId }, 'FINANCE_DRAFT_GONE')
    })

    await t.test('invoices, credits, settlements, schedule and issuer are read', async () => {
      const snapshot = { ledgerId }
      const invoices = await ok('nessie_finance_document_list', { kind: 'invoice', snapshot })
      assert.equal(invoices.page.documents[0].id, fixture.invoiceId)
      assert.equal((await ok('nessie_finance_document_list', { kind: 'credit', snapshot })).page.documents[0].id,
        fixture.creditId)
      const document = await ok('nessie_finance_document_get',
        { kind: 'invoice', documentId: fixture.invoiceId, snapshot })
      assert.equal(document.document.value.id, fixture.invoiceId)
      const balance = await ok('nessie_finance_document_get', { mode: 'balance', invoiceId: fixture.invoiceId, snapshot })
      assert.equal(balance.balance.outstanding.amount, '70.00')
      assert.equal(balance.allocations[0].value.id, fixture.allocationId)
      await ok('nessie_finance_document_get', { mode: 'disputes', invoiceId: fixture.invoiceId, snapshot })
      const events = await ok('nessie_finance_ledger_get', { query: { kind: 'native_events', snapshot } })
      assert.ok(events.page.events.length > 3)
      const schedule = await ok('nessie_finance_report_get', { mode: 'receivables_schedule', ledgerId })
      assert.ok(schedule.output)
      const settlements = await ok('nessie_finance_settlement_get', { mode: 'list', query: { snapshot } })
      assert.equal(settlements.settlements[0].value.id, fixture.settlementId)
      await ok('nessie_finance_settlement_get', { mode: 'detail', settlementId: fixture.settlementId, snapshot })
      const capacity = await ok('nessie_finance_settlement_get',
        { mode: 'capacity', snapshot, source: { kind: 'settlement', settlementId: fixture.settlementId } })
      assert.equal(capacity.allocations.length, 1)
      const issuer = await ok('nessie_finance_issuer_get', { ledgerId })
      assert.equal(issuer.series.length, 2)
      const prepared = await ok('nessie_finance_preparation_get', { query: { ledgerId, kind: 'invoice' } })
      assert.ok(prepared.preparations.some((item: Json) => item.documentId === fixture.invoiceId))
      const preparation = await ok('nessie_finance_preparation_get',
        { ledgerId, kind: 'invoice', documentId: fixture.invoiceId })
      assert.equal(preparation.preparation.state.issueOperationId !== null, true)
      const evidence = await ok('nessie_finance_document_get', { mode: 'evidence', query: { ledgerId, target: {
        kind: 'document', documentKind: 'invoice', documentId: fixture.invoiceId, version: 1,
        evidenceHash: document.document.value.evidenceHash ?? preparation.preparation.evidenceHash } } })
      assert.ok(Array.isArray(evidence.records))
      const operation = await prisma.financeNativeOperation.findFirstOrThrow({
        where: { ledgerId, action: 'settlement.record' } })
      await ok('nessie_finance_operation_get', { mode: 'native', ledgerId, key: operation.key, action: 'settlement.record' })
      const step = await refused('nessie_finance_operation_list', { handoff: true, operation: 'allocation.reverse',
        subject: { ledgerId, settlementId: fixture.settlementId } }, 'FINANCE_PERSON_REQUIRED')
      assert.equal(step.review.settlement.value.id, fixture.settlementId)
    })

    await t.test('scopes, teams, roles, policy and the person’s own steps are enforced', async () => {
      const reader = await connect('readOnly')
      await ok('nessie_finance_overview', {}, reader)
      await ok('nessie_finance_cash_list', { query: { area: 'receipts' } }, reader)
      await refused('nessie_finance_cash_save', { key: randomUUID(), command: receipt }, 'finance_write', reader)
      await ok('nessie_finance_statement_review', { source: { accountId, endDate: today,
        closingAmount: '0.00', filename: null,
        original: Buffer.from('reference,date,description,amount\r\n').toString('base64') } }, reader)
      await refused('nessie_finance_client_get', { mode: 'capability' }, 'clients_read', reader)
      const none = await connect('noFinance')
      await refused('nessie_finance_overview', {}, 'finance_read', none)
      await refused('nessie_finance_document_list', { kind: 'invoice', snapshot: { ledgerId } }, 'finance_read', none)

      const sibling = await connect('sibling')
      const other = await ok('nessie_finance_overview', {}, sibling)
      assert.equal(other.teamId, siblingTeamId)
      assert.equal(other.cash.balances.length, 0)
      assert.equal((await ok('nessie_finance_cash_list', { query: { area: 'receipts' } }, sibling)).total, 0)
      await refused('nessie_finance_receipt_get', { receiptId }, /NOT_FOUND/, sibling)
      await refused('nessie_finance_document_get',
        { kind: 'invoice', documentId: fixture.invoiceId, snapshot: { ledgerId } }, /NOT_FOUND/, sibling)
      await refused('nessie_finance_cash_save', { key: randomUUID(), command: { action: 'editReceipt', receiptId,
        expectedRevision: 3, label: 'Taken', date: '2026-11-20', supplierId: null,
        money: { currency: 'GBP', amount: '12.00' } } }, /NOT_FOUND/, sibling)
      const crossed = await call('nessie_finance_overview', {}, full, { teamId: siblingTeamId })
      assert.equal(crossed.isError, true)

      const route = await fetch(fixture.origin + '/api/v1/finance/cash?area=accounts',
        { headers: { authorization: 'Bearer ' + fixture.tokens.full } })
      assert.equal(route.status, 403)

      const denied = await prisma.policyRule.findFirstOrThrow({ where: { scopeId: teamId,
        resourceType: 'finance_cash', action: 'link' } })
      await prisma.policyRule.update({ where: { id: denied.id }, data: { effect: 'deny' } })
      await ok('nessie_finance_receipt_get', { mode: 'matches', source: 'receipt', recordId: receiptId }, reader)
      assert.equal((await ok('nessie_finance_cash_list', { query: { area: 'accounts' } })).reconcile, false)
      await prisma.policyRule.update({ where: { id: denied.id }, data: { effect: 'allow' } })

      const credential = await prisma.agentAccessCredential.findUniqueOrThrow({
        where: { id: fixture.credentialIds.full } })
      await prisma.user.update({ where: { id: credential.userId }, data: { superAdmin: false } })
      await ok('nessie_finance_cash_list', { query: { area: 'accounts' } })
      await prisma.user.update({ where: { id: credential.userId }, data: { superAdmin: true } })
    })

    await t.test('services refuse a program’s person-only effect even without the tool', async () => {
      const verified = await verifyAgentAccessCredential(prisma, fixture.tokens.full, fixture.authorize)
      assert.ok(verified.ok)
      const prepared = await prepareActorHumanAuthority(fixture.humanAuthority,
        { ...verified.actorContext, tenant: { ...verified.actorContext.tenant, teamId } }, { fresh: true })
      assert.ok(prepared.actorContext)
      const actor = prepared.actorContext
      await assert.rejects(saveFinanceCash(prisma, actor, randomUUID(), { action: 'entry', accountId,
        date: '2026-11-21', description: 'direct', amount: '-1.00', receiptId: null, supplierId: null }),
      /FINANCE_NATIVE_PERSON_REQUIRED/)
      // A cash writer that does not declare itself preparation is closed to a program, as a new one would be.
      for (const requirement of [{ resourceType: 'finance_invoice', action: 'create' },
        { resourceType: 'finance_settlement', action: 'link' }, { resourceType: 'finance_issuer', action: 'admin' },
        { resourceType: 'finance_cash', action: 'create' }, { resourceType: 'finance_cash', action: 'link' }] as const)
        await assert.rejects(prepareFinanceNativeAccess(prisma, actor, requirement), /PERSON_REQUIRED/)
      await assert.rejects(prepareFinanceNativeAccess(prisma, actor,
        { resourceType: 'finance_invoice', action: 'create' }, undefined, { pairedPreparation: true }),
      /PERSON_REQUIRED/)
      await prepareFinanceNativeAccess(prisma, actor, { resourceType: 'finance_cash', action: 'create' },
        undefined, { pairedPreparation: true })
      await assert.rejects(saveFinancePayable(prisma, actor, randomUUID(), { action: 'bill', supplierId,
        reference: 'INV-8', issuedOn: '2026-11-10', dueOn: '2026-12-10',
        money: { currency: 'GBP', amount: '1.00' } }), /FINANCE_NATIVE_PERSON_REQUIRED/)
      await assert.rejects(prepareFinanceNativeAccess(prisma, { ...actor, actionContext: {
        ...actor.actionContext, toolId: 'finance_native_read' } },
      { resourceType: 'finance_cash', action: 'view' }), /DISCLOSURE|DELEGATION/)
    })

    await t.test('answers are recorded, and withheld when access ends while they are held', async () => {
      const evidence = await prisma.auditLog.findMany({ where: { organizationId: fixture.organizationId,
        action: { in: ['finance.paired.read', 'finance.paired.saved'] } }, take: 500 })
      assert.ok(evidence.length > 20)
      const first = evidence[0]!.metadata as Json
      assert.ok(first.agentCredentialId && first.tool && first.resultSha256)
      assert.equal(JSON.stringify(evidence).includes('Harbour Studio accepted'), false)

      /** Hold the audit chain, end some access while the answer waits on it, then let go. */
      const whileHeld = async (work: () => Promise<Answer>, change: () => Promise<unknown>) => {
        const held = await fixture.lockAudit()
        const answer = work()
        try { await held.blocked(); await change() } finally { await held.release() }
        return answer
      }
      const denied = await prisma.policyRule.findFirstOrThrow({ where: { scopeId: teamId,
        resourceType: 'finance_cash', action: 'view' } })
      const policy = await whileHeld(() => call('nessie_finance_receipt_get', { receiptId }),
        () => prisma.policyRule.update({ where: { id: denied.id }, data: { effect: 'deny' } }))
      assert.equal(policy.payload.code, 'FINANCE_NATIVE_POLICY_DENIED', JSON.stringify(policy.payload))
      assert.equal(JSON.stringify(policy.payload).includes('Paper and toner'), false)
      await prisma.policyRule.update({ where: { id: denied.id }, data: { effect: 'allow' } })

      const scopes = await whileHeld(() => call('nessie_finance_client_get', { mode: 'capability' }),
        () => prisma.agentAccessCredential.update({ where: { id: fixture.credentialIds.full },
          data: { scopes: ['finance_read', 'finance_write'] } }))
      assert.equal(scopes.payload.code, 'FINANCE_NATIVE_AGENT_SCOPE_MISSING', JSON.stringify(scopes.payload))
      await prisma.agentAccessCredential.update({ where: { id: fixture.credentialIds.full },
        data: { scopes: ['finance_read', 'finance_write', 'clients_read'] } })

      const key = randomUUID()
      const written = await whileHeld(() => call('nessie_finance_classification_save',
        { key, label: { action: 'create', group: 'tag', name: 'Held ' + key.slice(0, 8) } }),
      () => fixture.revoke('full'))
      assert.equal(written.payload.code, 'FINANCE_RECEIPT_WITHHELD', JSON.stringify(written.payload))
      const reader = await connect('readOnly')
      assert.equal((await ok('nessie_finance_operation_get', { mode: 'change', key }, reader)).committed, true)
      await assert.rejects(connect('full'), /401|revoked|Unauthorized/i)
      await assert.rejects(call('nessie_finance_overview'), /401|revoked|Unauthorized/i)
      await assert.rejects(async () => {
        const stranger = new Client({ name: 'stranger', version: '1' })
        await stranger.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl), { requestInit:
          { headers: { authorization: 'Bearer nsa_' + createHash('sha256').update(key).digest('hex') } } }))
      }, /401|Unauthorized|invalid/i)
    })
  })
