import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  FinanceBooksOwnershipMapSchema, FinanceBooksOwnershipProposalSchema, FinanceBooksPreparationSchema,
} from '@nessie/schemas'
import { openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const database = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL)
const available = Boolean(database && database.hostname === '127.0.0.1'
  && database.pathname.startsWith('/clients_finance_journey_mcp') && !process.env.CI)

test('signed Books requests disclose the map, require the person’s provider proof and retain each decision', {
  skip: !available && 'Use an exclusive loopback clients_finance_journey_mcp database',
}, async t => {
  const f = await openFinanceMcpFixture({ withBooks: true })
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) }
    finally { await f.close() }
  })
  const books = f.books!
  const connectionId = books.connection.id
  const path = '/api/v1/finance/books/connections/' + connectionId
  const connect = async (token: string) => {
    const client = new Client({ name: 'Books ownership protocol', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }))
    return client
  }
  const run = async (client: Client, effect: 'read' | 'write', name: string, input: Record<string, unknown>) => {
    const result = await client.callTool({ name: 'nessie_tool_run_' + effect, arguments: { name, arguments: input } },
      undefined, { timeout: 60_000 })
    const response = result.content[0]
    assert.ok(response?.type === 'text')
    return { error: Boolean(result.isError), data: JSON.parse(response.text) }
  }
  const program = await connect(f.tokens.full)
  const reader = await connect(f.tokens.readOnly)
  const sibling = await connect(f.tokens.sibling)
  const map = async () => {
    const answer = await run(program, 'read', 'nessie_finance_books_get', { connectionId })
    assert.equal(answer.error, false, JSON.stringify(answer.data))
    return FinanceBooksOwnershipMapSchema.parse(answer.data)
  }
  const propose = async (operation: 'declare' | 'retire', state: Awaited<ReturnType<typeof map>>, key = randomUUID()) => {
    const { connectionVersion, generationId } = state
    const answer = await run(program, 'write', 'nessie_finance_books_propose', {
      key, operation, mapping: { connectionId, connectionVersion, generationId },
    })
    assert.equal(answer.error, false, JSON.stringify(answer.data))
    assert.match(answer.data.page, /\/admin\/apps\/xero\?tab=about&proposal=/)
    return FinanceBooksOwnershipProposalSchema.parse(answer.data.proposal)
  }
  const check = async (client: Client, id: string) => {
    const answer = await run(client, 'read', 'nessie_finance_proposal_get', { proposalId: id })
    assert.equal(answer.error, false, JSON.stringify(answer.data))
    return FinanceBooksOwnershipProposalSchema.parse(answer.data)
  }
  const prepare = async () => {
    const answer = await f.person('POST', path + '/prepare', {})
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    return FinanceBooksPreparationSchema.parse(answer.body?.data)
  }
  const decide = (id: string, body: object) => f.person('POST', path + '/proposals/' + id + '/decision', body)
  const initial = await map()
  assert.equal(initial.state, 'unconfigured')
  assert.equal(initial.financialReadEnabled, false)
  assert.equal(initial.teamId, f.teamId)
  assert.equal((await run(sibling, 'read', 'nessie_finance_books_get', { connectionId })).error, true)
  const key = randomUUID()
  const { connectionVersion, generationId } = initial
  const input = { key, operation: 'declare', mapping: { connectionId, connectionVersion, generationId } }
  assert.equal((await run(reader, 'write', 'nessie_finance_books_propose', input)).error, true)
  assert.equal((await run(program, 'write', 'nessie_finance_books_propose', {
    ...input, mapping: { ...input.mapping, connectionVersion: randomUUID() },
  })).error, true)
  const pending = await propose('declare', initial, key)
  assert.equal((await propose('declare', initial, key)).id, pending.id)
  assert.equal(books.state.reads, 0, 'A paired map and proposal must perform no provider request')
  assert.ok(!JSON.stringify(pending).includes(books.booksId))
  assert.equal((await map()).state, 'unconfigured')
  assert.equal((await run(reader, 'read', 'nessie_finance_proposal_get', { proposalId: pending.id })).error, true)
  const visible = await f.person('GET', path + '/proposals')
  assert.equal(visible.status, 200)
  assert.equal(FinanceBooksOwnershipProposalSchema.array().parse(visible.body?.data)[0]?.id, pending.id)
  const generic = '/api/v1/finance/proposals/' + pending.id
  assert.equal((await f.person('GET', generic)).status, 200)
  for (const decision of ['approved', 'declined']) {
    const bypass = await f.person('POST', generic + '/decision', { decision, intentHash: pending.intentHash })
    assert.equal(bypass.status, 403, 'A Books decision belongs in its owning app')
  }
  assert.equal((await map()).state, 'unconfigured')
  const first = await prepare()
  assert.equal(first.setup.books.id, books.booksId)
  assert.equal(first.setup.books.name, 'Actual synthetic books')
  const approval = { decision: 'approved', intentHash: pending.intentHash,
    preparationId: first.preparationId, exclusiveSalesOwnership: true }
  assert.equal((await decide(pending.id, { decision: 'approved', intentHash: pending.intentHash })).status, 400)
  books.state.providerConnectionId = randomUUID()
  assert.equal((await decide(pending.id, approval)).status, 409)
  const current = await prepare()
  const completed = await decide(pending.id, { ...approval, preparationId: current.preparationId })
  assert.equal(completed.status, 200, JSON.stringify(completed.body))
  const recorded = FinanceBooksOwnershipProposalSchema.parse(completed.body?.data)
  assert.equal(recorded.status, 'completed')
  assert.equal(recorded.receipt?.connectionId, connectionId)
  assert.equal(recorded.receipt?.financialReadEnabled, false)
  assert.ok(!JSON.stringify(recorded).includes(books.booksId))
  const restarted = await connect(f.tokens.full)
  assert.deepEqual(await check(restarted, pending.id), recorded)
  assert.deepEqual(await propose('declare', initial, key), recorded)
  const active = await map()
  assert.equal(active.generationId, recorded.receipt?.generationId)
  assert.equal(active.state, 'active')
  const declined = await propose('retire', active)
  assert.equal((await decide(declined.id, { decision: 'declined', intentHash: declined.intentHash })).status, 200)
  assert.equal((await check(restarted, declined.id)).status, 'declined')
  assert.equal((await map()).state, 'active')

  const retirement = await propose('retire', active)
  const source = await prepare()
  const decision = await decide(retirement.id, { decision: 'approved', intentHash: retirement.intentHash,
    preparationId: source.preparationId })
  assert.equal(decision.status, 200, JSON.stringify(decision.body))
  const retired = await check(restarted, retirement.id)
  assert.equal(retired.status, 'completed')
  assert.ok(retired.receipt?.retiredAt)
  assert.equal(retired.receipt?.generationId, active.generationId)
  assert.equal((await map()).state, 'retired')
})
