import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { openFinanceMcpFixture, financeMcpDbAvailable } from './fixtures/finance-mcp-journey.js'
import { createPolicyRule, deletePolicyRule } from '../src/services/policy-rules.js'

/**
 * A due scheduled entry through the real `/mcp` endpoint with the official SDK client: the program asks,
 * the person decides on the Finance routes, and the program reads back exactly one recorded entry.
 */

// Tool answers are the canonical service JSON, asserted field by field below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>
const dbTest = financeMcpDbAvailable ? test : test.skip

dbTest('a program asks and the person records one exact due scheduled entry', { timeout: 900_000 }, async t => {
  const fixture = await openFinanceMcpFixture()
  t.after(fixture.close)
  const { prisma, person, accountId, organizationId, teamId } = fixture
  const connect = async (scope: 'full' | 'sibling' = 'full') => {
    const sdk = new Client({ name: 'finance-schedule-approval', version: '1.0.0' })
    await sdk.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl),
      { requestInit: { headers: { authorization: 'Bearer ' + fixture.tokens[scope] } } }))
    return sdk
  }
  let client = await connect()
  t.after(() => client.close())
  const run = async (name: string, args: Json, sdk = client) => {
    const result = await sdk.callTool({ name, arguments: args }, undefined,
      { timeout: 300_000 }) as { isError?: boolean; content: Json[] }
    const text = result.content.find(item => item.type === 'text')?.text as string
    return { isError: result.isError === true, payload: JSON.parse(text) as Json }
  }
  const call = async (name: string, args: Json) => {
    const response = await run(name, args)
    assert.equal(response.isError, false, JSON.stringify(response.payload))
    return response.payload
  }
  const write = (name: string, args: Json) => call('nessie_tool_run_write', { name, arguments: args })
  const save = (command: Json, key = randomUUID()) =>
    run('nessie_tool_run_write', { name: 'nessie_finance_cash_save', arguments: { key, command } })
  const read = (name: string, args: Json) => call('nessie_tool_run_read', { name, arguments: args })
  const schedule = async (date: string, description: string) => {
    const saved = await save({ action: 'schedule', accountId, date, description, amount: '-20.00',
      unit: 'month', interval: 1, endsOn: null, count: null })
    assert.equal(saved.isError, false, JSON.stringify(saved.payload))
    return saved.payload.resultId as string
  }
  const entries = (scheduleId: string) => prisma.financeCashEntry.findMany({ where: { scheduleId } })
  const decide = (proposal: Json, decision: 'approved' | 'declined') => person('POST',
    '/api/v1/finance/proposals/' + proposal.id + '/decision', { decision, intentHash: proposal.intentHash })
  const occurrence = (scheduleId: string, expectedDate: string, expectedRevision = 0) =>
    ({ action: 'postScheduled', scheduleId, expectedDate, expectedRevision })

  const described = JSON.stringify(await call('nessie_tool_section_get',
    { tools: ['nessie_finance_cash_save', 'nessie_finance_proposal_get', 'nessie_finance_proposal_cancel'] }))
  assert.ok(described.includes('postScheduled'), 'discovery names the scheduled entry command')

  const today = new Date()
  const year = today.getUTCFullYear(), month = today.getUTCMonth()
  const dueDate = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  const nextDate = new Date(Date.UTC(year, month + 1, 1)).toISOString().slice(0, 10)
  const future = new Date(today.getTime() + 7 * 86_400_000).toISOString().slice(0, 10)
  const period = { since: dueDate, until: dueDate }
  const exported = await write('nessie_finance_report_export', { key: randomUUID(), period })
  const download = (format: 'json' | 'csv') =>
    read('nessie_finance_report_get', { mode: 'download', exportId: exported.resultId, format })
  const [frozenJson, frozenCsv] = await Promise.all([download('json'), download('csv')])

  const hosting = await schedule(dueDate, 'Hosting')
  const key = randomUUID()
  const command = occurrence(hosting, dueDate)
  const asked = await save(command, key)
  assert.equal(asked.payload.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(asked.payload))
  const proposal = asked.payload.proposal as Json
  assert.deepEqual([asked.payload.handoff, asked.payload.performed, proposal.status, proposal.key],
    ['approval', false, 'pending', key])
  assert.deepEqual(
    [proposal.review.scheduleId, proposal.review.dueDate, proposal.review.money, proposal.review.revision],
    [hosting, dueDate, { currency: 'GBP', amount: '-20.00' }, 0])
  assert.ok(asked.payload.page.endsWith('/finance/live/cash/schedules/' + hosting + '?proposal=' + proposal.id))
  assert.equal((await entries(hosting)).length, 0)
  assert.equal((await read('nessie_finance_proposal_get', { proposalId: proposal.id })).status, 'pending')
  await client.close()
  client = await connect()
  assert.equal((await save(command, key)).payload.proposal.id, proposal.id)
  const changed = { ...command, correction: { amount: '-30.00', description: 'Unreviewed amount' } }
  assert.equal((await save(changed, key)).payload.code, 'FINANCE_CASH_CONFLICT')
  const sibling = await connect('sibling')
  try {
    const unavailable = await run('nessie_tool_run_read',
      { name: 'nessie_finance_proposal_get', arguments: { proposalId: proposal.id } }, sibling)
    assert.equal(unavailable.isError, true, JSON.stringify(unavailable.payload))
  } finally { await sibling.close() }

  const listed = await person('GET', '/api/v1/finance/cash/schedules/' + hosting + '/proposals')
  assert.equal(listed.status, 200, JSON.stringify(listed.body))
  assert.deepEqual((listed.body as Json).data.map((row: Json) => row.id), [proposal.id])

  const decisionPath = '/api/v1/finance/proposals/' + proposal.id + '/decision'
  const decision = { decision: 'approved', intentHash: proposal.intentHash }
  const pairedApproval = await fetch(fixture.origin + decisionPath, { method: 'POST', headers: {
    authorization: 'Bearer ' + fixture.tokens.full, origin: fixture.adminOrigin, 'content-type': 'application/json',
  }, body: JSON.stringify(decision) })
  assert.ok([401, 403].includes(pairedApproval.status), 'The program cannot approve its own proposal')
  await pairedApproval.body?.cancel()
  assert.equal((await entries(hosting)).length, 0)
  await assert.rejects(async () => {
    const response = await fetch(fixture.origin + decisionPath, { method: 'POST', headers: {
      authorization: 'Bearer ' + fixture.browserToken, origin: fixture.adminOrigin, 'content-type': 'application/json',
    }, body: JSON.stringify(decision) })
    assert.equal(response.status, 200, 'The real signed route committed before the answer was dropped')
    await response.body?.cancel()
    throw new TypeError('Decision response lost')
  }, { message: 'Decision response lost' })
  await client.close()
  await fixture.restartApi()
  // Node's HTTP pool can still hold a socket from the prior listener. Retry only the read.
  const recover = () => person('GET', '/api/v1/finance/proposals/' + proposal.id)
  const approved = await recover().catch(error => {
    const cause = error instanceof TypeError ? error.cause as NodeJS.ErrnoException | undefined : undefined
    if (cause?.code !== 'ECONNRESET' && cause?.code !== 'UND_ERR_SOCKET') throw error
    return recover()
  })
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  const recorded = await entries(hosting)
  assert.equal(recorded.length, 1)
  assert.deepEqual([(approved.body as Json).data.status, (approved.body as Json).data.receipt],
    ['completed', { key: proposal.id, resultId: recorded[0]!.id }])
  const after = await prisma.financeCashSchedule.findUniqueOrThrow({ where: { id: hosting } })
  assert.deepEqual([after.nextOn?.toISOString().slice(0, 10), after.revision], [nextDate, 1])
  client = await connect()
  const outcome = await read('nessie_finance_proposal_get', { proposalId: proposal.id })
  assert.deepEqual([outcome.status, outcome.receipt], ['completed', { key: proposal.id, resultId: recorded[0]!.id }])
  const readback = await read('nessie_finance_operation_get', { mode: 'change', key: outcome.receipt.key })
  assert.deepEqual([readback.committed, readback.resultId], [true, recorded[0]!.id])
  const replayed = await save(command, key)
  assert.deepEqual([replayed.payload.performed, replayed.payload.proposal.status], [true, 'completed'])
  assert.equal((await decide(proposal, 'approved')).status, 200)
  assert.equal((await entries(hosting)).length, 1, 'repeated approval and replay record nothing again')
  const schedulePage = await person('GET', '/api/v1/finance/cash?area=schedules&scheduleId=' + hosting)
  assert.equal(schedulePage.status, 200)
  assert.deepEqual((schedulePage.body as Json).data.scheduleHistory.rows.map((row: Json) =>
    [row.status, row.amount, row.entryId]), [['posted', '-20.00', recorded[0]!.id]])
  const report = await read('nessie_finance_report_get', { report: period })
  assert.deepEqual(report.balances.find((row: Json) => row.currency === 'GBP'), { currency: 'GBP', amount: '980.00' })
  assert.deepEqual([await download('json'), await download('csv')], [frozenJson, frozenCsv],
    'The new posting leaves both saved report formats byte-for-byte intact')

  // The same review service also admits a paired human who explicitly opted into approval decisions.
  await prisma.agentAccessCredential.update({ where: { id: fixture.credentialIds.full },
    data: { scopes: { push: ['approvals_read', 'approvals_write'] } } })
  const pairedSchedule = await schedule(dueDate, 'Paired review')
  const pairedProposal = (await save(occurrence(pairedSchedule, dueDate))).payload.proposal as Json
  const pairedReview = await read('nessie_approval_get', { approvalId: pairedProposal.id })
  assert.equal(pairedReview.approval.financeProposal.intentHash, pairedProposal.intentHash)
  const pairedDecision = await write('nessie_approval_decide', {
    approvalId: pairedProposal.id, decision: 'approve', expectedIntentHash: pairedProposal.intentHash,
  })
  assert.equal(pairedDecision.financeProposal.status, 'completed')
  const retryPaired = (approvalId: string) => run('nessie_tool_run_write', {
    name: 'nessie_approval_decide', arguments: { approvalId, decision: 'approve' },
  })
  const completed = await retryPaired(pairedProposal.id)
  assert.deepEqual([completed.isError, completed.payload.status, completed.payload.code], [true, 409, 'ALREADY_RESOLVED'])
  const expiringSchedule = await schedule(dueDate, 'Expired review')
  const expiring = (await save(occurrence(expiringSchedule, dueDate))).payload.proposal as Json
  await prisma.approvalRequest.update({ where: { id: expiring.id }, data: { expiresAt: new Date(0) } })
  const elapsed = await retryPaired(expiring.id)
  assert.deepEqual([elapsed.isError, elapsed.payload.status, elapsed.payload.code], [true, 410, 'EXPIRED'])
  assert.equal((await entries(expiringSchedule)).length, 0)
  assert.equal((await entries(pairedSchedule)).length, 1)
  const pairedAudit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: pairedProposal.id,
    action: 'approval.approved', actorId: proposal.approverId } })
  assert.equal((pairedAudit.metadata as Json).agentCredentialId, fixture.credentialIds.full)
  assert.equal((pairedAudit.metadata as Json).argsHash, pairedProposal.intentHash)
  assert.ok(pairedAudit.entryHash)

  const futureId = await schedule(future, 'Future entry')
  const early = await save(occurrence(futureId, future))
  assert.equal(early.payload.code, 'FINANCE_CASH_INVALID', JSON.stringify(early.payload))

  const rent = await schedule(dueDate, 'Rent')
  const stale = (await save(occurrence(rent, dueDate))).payload.proposal as Json
  const edited = await save({ action: 'editSchedule', scheduleId: rent, expectedDate: dueDate,
    expectedRevision: 0, date: dueDate, description: 'Rent', amount: '-25.00', unit: 'month', interval: 1,
    endsOn: null, count: null })
  assert.equal(edited.isError, false, JSON.stringify(edited.payload))
  const refused = await decide(stale, 'approved')
  assert.equal(refused.status, 409, JSON.stringify(refused.body))
  assert.equal((await entries(rent)).length, 0, 'a changed schedule is never recorded under the old review')

  const current = (await save(occurrence(rent, dueDate, 1))).payload.proposal as Json
  assert.equal(current.review.money.amount, '-25.00')
  const declined = await decide(current, 'declined')
  assert.equal((declined.body as Json).data.status, 'declined', JSON.stringify(declined.body))
  assert.equal((await entries(rent)).length, 0)

  const withdrawn = (await save(occurrence(rent, dueDate, 1))).payload.proposal as Json
  const cancelled = await call('nessie_tool_run_write',
    { name: 'nessie_finance_proposal_cancel', arguments: { proposalId: withdrawn.id } })
  assert.equal(cancelled.status, 'cancelled')
  assert.equal((await decide(withdrawn, 'approved')).status, 409)
  assert.equal((await entries(rent)).length, 0, 'a cancelled request records nothing')

  const denied = (await save(occurrence(rent, dueDate, 1))).payload.proposal as Json
  const deny = await createPolicyRule(prisma, { organizationId, scope: 'team', scopeId: teamId,
    resourceType: 'finance_cash', action: 'create', effect: 'deny', priority: 100, createdBy: proposal.approverId,
    bindings: [{ actorType: 'user', actorId: proposal.approverId }] })
  try {
    const noHumanGrant = await decide(denied, 'approved')
    assert.equal(noHumanGrant.status, 403, JSON.stringify(noHumanGrant.body))
    assert.equal((await entries(rent)).length, 0, 'A current human create denial prevents posting')
  } finally { await deletePolicyRule(prisma, deny.id, organizationId) }

  const revoked = (await save(occurrence(rent, dueDate, 1))).payload.proposal as Json
  await fixture.revoke('full')
  const withoutGrant = await decide(revoked, 'approved')
  assert.ok(withoutGrant.status >= 400, JSON.stringify(withoutGrant.body))
  assert.equal((await entries(rent)).length, 0, 'a revoked program grant records nothing')
})
