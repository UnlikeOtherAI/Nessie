import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { financeMcpDbAvailable, openFinanceMcpDocumentFixture } from './fixtures/finance-mcp-journey.js'

const name = 'nessie_finance_draft_evidence_file_get'
const scopes = ['finance_read', 'boards_read'] as const

test('paired Finance previews the exact ticket original and fences source and grants before release', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpDocumentFixture()
  const clients: Client[] = []
  t.after(async () => {
    await Promise.allSettled(clients.map(client => client.close()))
    await f.close()
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'Finance ticket evidence acceptance', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const credential = await f.mintCredential('ticket preview', scopes)
  const sibling = await f.mintCredential('sibling ticket preview', scopes, true)
  const allowed = await connect(credential.token)
  const other = await connect(sibling.token)
  const call = async (client: Client, tool: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60_000 })
    assert.ok(Array.isArray(response.content))
    assert.equal(response.content.length, 1)
    const value = response.content[0]
    assert.ok(value?.type === 'text')
    return { error: response.isError === true, data: JSON.parse(value.text) }
  }
  const read = (client: Client, arguments_: { ticketId: string; attachmentId: string }) =>
    call(client, 'nessie_tool_run_read', { name, arguments: arguments_ })
  const refuse = (response: Awaited<ReturnType<typeof call>>, field: 'code' | 'scope', reason: string) => {
    assert.equal(response.error, true)
    assert.equal(response.data[field], reason)
    assert.deepEqual(Object.keys(response.data).sort(), [field, 'error'].sort())
  }

  const tools = await allowed.listTools()
  assert.ok(tools.tools.some(tool => tool.name === 'nessie_tool_section_get'))
  assert.ok(!tools.tools.some(tool => tool.name === name))
  const section = await call(allowed, 'nessie_tool_section_get', { section: 'finance' })
  assert.equal(section.error, false)
  assert.equal(section.data.tools.find((entry: { name: string }) => entry.name === name)?.effect, 'read')
  const described = await call(allowed, 'nessie_tool_section_get', { tools: [name] })
  const tool = described.data.tools[0]
  assert.equal(tool?.effect, 'read')
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['attachmentId', 'teamId', 'ticketId'])
  assert.deepEqual([...tool.inputSchema.required].sort(), ['attachmentId', 'ticketId'])

  const original = Buffer.from('%PDF-1.4\n% synthetic ticket evidence\n%%EOF\n')
  const input = await f.storeTicketEvidence('fixture-evidence.pdf', 'application/pdf', original)
  const url = new URL(`/api/v1/finance/drafts/evidence/ticket/${input.ticketId}/files/${input.attachmentId}`, f.origin)
  const response = await fetch(url, { headers: { Authorization: `Bearer ${f.browserToken}` } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  const humanBytes = Buffer.from(await response.arrayBuffer())
  assert.deepEqual(humanBytes, original)
  const result = await read(allowed, input)
  assert.equal(result.error, false)
  assert.deepEqual(result.data, { source: { kind: 'ticket', id: input.ticketId }, attachmentId: input.attachmentId,
    filename: 'fixture-evidence.pdf', mime: 'application/pdf', byteLength: humanBytes.length,
    sha256: createHash('sha256').update(humanBytes).digest('hex'), base64: humanBytes.toString('base64') })

  const holder = await f.prisma.task.findUniqueOrThrow({ where: { id: input.ticketId }, select: { projectId: true } })
  const differentTicket = await f.prisma.task.create({ data: {
    organizationId: f.organizationId, projectId: holder.projectId, title: 'Different synthetic ticket',
  } })
  refuse(await read(allowed, { ...input, ticketId: differentTicket.id }), 'code', 'FINANCE_DRAFT_FILE_NOT_FOUND')
  refuse(await read(other, input), 'code', 'FINANCE_DRAFT_FILE_NOT_FOUND')
  refuse(await read(await connect(f.tokens.readOnly), input), 'scope', 'boards_read')
  refuse(await read(await connect(f.tokens.noFinance), input), 'scope', 'finance_read')

  // The audit append starts after bytes are acquired and before the final source/credential checks.
  const withdrawDuringRead = async (change: () => Promise<unknown>) => {
    const audit = await f.lockAudit()
    const pending = read(allowed, input)
    try {
      await audit.blocked()
      await change()
    } finally {
      await audit.release()
      await pending.catch(() => undefined)
    }
    return pending
  }
  const setScopes = (next: Array<(typeof scopes)[number]>) => f.prisma.agentAccessCredential.update({
    where: { id: credential.credential.id },
    data: { scopes: next },
  })
  const withdrawnGrant = await withdrawDuringRead(() => setScopes(['finance_read']))
  refuse(withdrawnGrant, 'code', 'FINANCE_NATIVE_AGENT_SCOPE_MISSING')
  await setScopes([...scopes])
  const removed = await withdrawDuringRead(async () => {
    assert.ok('ok' in await f.removeTicketEvidence(input.attachmentId))
  })
  refuse(removed, 'code', 'FINANCE_DRAFT_FILE_NOT_FOUND')
  refuse(await read(allowed, input), 'code', 'FINANCE_DRAFT_FILE_NOT_FOUND')
})
