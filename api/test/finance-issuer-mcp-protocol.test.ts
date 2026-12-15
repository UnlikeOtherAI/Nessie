import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceNativeIssuerProposalSchema, FinanceNativeIssuerStateSchema } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { financeMcpDbAvailable, openFinanceMcpDocumentFixture } from './fixtures/finance-mcp-journey.js'

test('paired issuer and series approval retains the exact native operation over HTTP', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpDocumentFixture()
  t.after(f.close)
  const connect = async (token: string) => {
    const client = new Client({ name: 'Issuer approval protocol', version: '1.0.0' })
    t.after(() => client.close())
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const paired = await connect(f.tokens.full)
  const sibling = await connect(f.tokens.sibling)
  const reader = await connect(f.tokens.readOnly)
  const call = async (client: Client, name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 })
    const first = result.content[0]
    assert.ok(first?.type === 'text')
    return { error: result.isError === true, value: JSON.parse(first.text) }
  }
  const run = (tool: string, args: Record<string, unknown>, client = paired, effect = 'read') =>
    call(client, 'nessie_tool_run_' + effect, { name: 'nessie_finance_' + tool, arguments: args })

  const section = await call(paired, 'nessie_tool_section_get', { section: 'finance-billing' })
  assert.equal(section.error, false)
  assert.ok(section.value.tools.some((tool: { name: string }) => tool.name === 'nessie_finance_document_propose'))
  const described = await call(paired, 'nessie_tool_section_get', { tools: ['nessie_finance_document_propose'] })
  const descriptor = described.value.tools[0]
  assert.equal(descriptor?.effect, 'write')
  const schema = JSON.stringify(descriptor?.inputSchema)
  for (const field of ['issuer.configure', 'series.create'])
    assert.ok(schema.includes(field), field)

  const original = await run('issuer_get', { ledgerId: f.ledgerId })
  assert.equal(original.error, false, JSON.stringify(original.value))
  const old = FinanceNativeIssuerStateSchema.parse(original.value.issuer)
  const configuration = { ...old.configuration,
    reference: { ...old.configuration.reference, configurationVersion: 2 },
    business: { ...old.configuration.business, legalName: 'Fixture reviewed issuer' } }
  const intent = { action: 'issuer.configure', command: { contractVersion: 1, ledgerId: f.ledgerId, key: randomUUID(),
    expectedConfigurationVersion: 1, configuration, commercialProfile: old.commercialProfile } }
  const propose = (input: { action: string; command: Record<string, unknown> }, client = paired) =>
    run('document_propose', input, client, 'write')
  assert.equal((await propose(intent, reader)).value.scope, 'finance_write')
  assert.equal((await propose(intent, sibling)).error, true)
  const opened = await propose(intent)
  assert.equal(opened.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(opened.value))
  const proposal = FinanceNativeIssuerProposalSchema.parse(opened.value.proposal)
  assert.equal(proposal.status, 'pending')
  assert.equal(new URL(opened.value.page, f.adminOrigin).searchParams.get('proposal'), proposal.id)
  assert.deepEqual((await propose(intent)).value.proposal, proposal)
  const list = await f.person('GET', '/api/v1/finance/native/issuer/proposals')
  assert.equal(list.status, 200)
  assert.deepEqual(list.body?.data, [proposal])
  const verify = (action: string, key: string) => run('operation_get', { mode: 'native', ledgerId: f.ledgerId, key, action })
  const namespace = { ...intent.command, key: randomUUID(), ledgerId: randomUUID() }
  const lostSetup = await run('issuer_get', { mode: 'reconcile', command: namespace })
  assert.equal(lostSetup.error, false, JSON.stringify(lostSetup.value))
  assert.equal(lostSetup.value.status, 'namespace_rejected')
  assert.deepEqual(lostSetup.value.canonical, { ledgerId: f.ledgerId,
    issuerId: old.configuration.reference.issuerId, configurationVersion: 1 })
  assert.equal((await run('issuer_get', { mode: 'reconcile', command: intent.command })).value.status, 'unresolved')
  const crossed = await run('issuer_get', { mode: 'reconcile', command: namespace }, sibling)
  assert.equal(crossed.error, true)
  assert.equal(crossed.value.canonical, undefined)
  const decide = (id: string, intentHash: string, decision = 'approved') =>
    f.person('POST', `/api/v1/finance/proposals/${id}/decision`, { decision, intentHash })
  assert.equal((await verify(intent.action, intent.command.key)).value.receipt, null)
  const accepted = await decide(proposal.id, proposal.intentHash)
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
  const completed = FinanceNativeIssuerProposalSchema.parse(accepted.body?.data)
  assert.equal(completed.status, 'completed')
  assert.equal(completed.receipt?.actor.agentId, null)
  assert.deepEqual((await verify(intent.action, intent.command.key)).value.receipt, completed.receipt)
  assert.deepEqual((await propose(intent)).value.proposal, completed)
  assert.deepEqual((await decide(proposal.id, proposal.intentHash)).body?.data, completed)
  assert.deepEqual((await run('issuer_get', { ledgerId: f.ledgerId })).value.issuer.configuration, configuration)

  const series = { action: 'series.create', command: { contractVersion: 1, ledgerId: f.ledgerId, key: randomUUID(),
    seriesId: randomUUID(), issuer: configuration.reference, kind: 'credit', prefix: 'TEST/', firstNumber: '42',
    numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY } }
  const seriesOpen = await propose(series)
  assert.equal(seriesOpen.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(seriesOpen.value))
  const pendingSeries = FinanceNativeIssuerProposalSchema.parse(seriesOpen.value.proposal)
  const seriesAccepted = await decide(pendingSeries.id, pendingSeries.intentHash)
  assert.equal(seriesAccepted.status, 200, JSON.stringify(seriesAccepted.body))
  const saved = FinanceNativeIssuerProposalSchema.parse(seriesAccepted.body?.data)
  assert.equal(saved.receipt?.resultId, series.command.seriesId)
  assert.deepEqual((await verify(series.action, series.command.key)).value.receipt, saved.receipt)
  const updated = await run('issuer_get', { ledgerId: f.ledgerId })
  assert.equal(updated.error, false)
  const persisted = updated.value.series.find((row: { id: string }) => row.id === series.command.seriesId)
  assert.deepEqual([persisted?.prefix, persisted?.firstNumber, persisted?.nextNumber], ['TEST/', '42', '42'])
})
