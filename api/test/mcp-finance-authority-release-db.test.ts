import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const databaseTest = financeMcpDbAvailable ? test : test.skip

databaseTest('the sibling Finance answer renews its original receipt after waiting for audit', async t => {
  const fixture = await openFinanceMcpFixture({ cashOnly: true })
  t.after(fixture.close)
  const sdk = new Client({ name: 'finance-held-answer', version: '1.0.0' })
  t.after(() => sdk.close())
  await sdk.connect(new StreamableHTTPClientTransport(new URL(fixture.mcpUrl),
    { requestInit: { headers: { authorization: 'Bearer ' + fixture.tokens.sibling } } }))
  const hold = await fixture.lockAudit()
  const answer = sdk.callTool({ name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_finance_overview', arguments: {} } })
  try {
    await hold.blocked()
    fixture.setSiblingAuthorityClock(Date.now() + 61_000)
  } finally {
    await hold.release()
  }
  try {
    const result = await answer as { isError?: boolean; content: Array<{ text: string }> }
    const body = JSON.parse(result.content[0]!.text)
    assert.equal(result.isError, false, JSON.stringify(body))
    assert.equal(body.teamId, fixture.siblingTeamId)
    assert.deepEqual(body.cash.balances, [])
  } finally {
    fixture.setSiblingAuthorityClock(null)
  }
})
