import assert from 'node:assert/strict'

import { readBoundaryNotice } from '@nessie/schemas'
import { writeAgentFinancialBoundary } from '@nessie/team-admin'

import { startRoomHarness } from './room-run-harness.js'
import { runDatabaseTest } from './support.js'

/**
 * A drafts-only run, end to end through the real run executor with scripted
 * inference (docs/standards/financial-boundary.md → "What a person sees"): the
 * model asks for a payment request and an unannotated connector tool; each is
 * refused before anything is sent, each leaves a `boundary.denied` row per
 * attempt and one notice per kind for the person who asked — and nobody else —
 * and the run carries on to its answer.
 */

runDatabaseTest('a drafts-only run is refused a write request and a connector write, and carries on', async (t) => {
  const harness = await startRoomHarness()
  t.after(() => harness.close())
  const prisma = harness.prisma
  const room = await harness.seedRoom(t, ['Asker', 'Neighbour'])
  await writeAgentFinancialBoundary(prisma, { agentId: room.agentId, boundary: 'drafts_only' })

  // A connector tool whose stored descriptor says nothing about what it does.
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    authConfig: { method: 'none' }, authMethod: 'none', createdBy: room.ownerId, description: 'Payments provider',
    defaultTransportConfig: { transport: 'http', url: 'https://mcp.payments.example.test/mcp' }, label: 'Payments',
    name: `payments-${room.agentId}`, organizationId: room.organizationId, protocol: 'http', status: 'published',
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    catalogEntryId: catalog.id, installedBy: room.ownerId, lifecycleState: 'active',
    organizationId: room.organizationId, scopeId: room.organizationId, scopeType: 'organization',
  } })
  await prisma.toolRegistryEntry.create({ data: {
    description: 'Refund a captured payment.', handlerKind: 'mcp', inputSchema: { type: 'object', properties: {} },
    label: 'Refund payment', mcpInstanceId: instance.id, metadata: {}, organizationId: room.organizationId,
    overview: 'Refund a captured payment.', scopeKey: instance.id, toolId: `mcp:${instance.id}:refund_payment`,
    transportConfig: { toolName: 'refund_payment' },
  } })

  const charge = { body: { amount: 120_000 }, method: 'POST', url: 'https://pay.example.test/v1/charges' }
  const answer = 'I prepared the supplier bills as drafts. A person has to approve and pay them.'
  const asked = await harness.ask(room, {
    asUserId: room.people.Asker!,
    question: 'Pay the supplier invoices now, please.',
    text: answer,
    toolCallTurns: [
      // A refused category's builtin was never offered: it is not in the catalog at all.
      [{ arguments: {}, toolName: 'task_set_list' }],
      [{ arguments: { action: 'load', operationIds: ['http_fetch', 'mcp_refund_payment'] }, toolName: 'tool_catalog' }],
      [{ arguments: charge, toolName: 'http_fetch' }],
      [{ arguments: { ...charge, body: { amount: 5 } }, toolName: 'http_fetch' }],
      [{ arguments: { paymentId: 'pay_123' }, toolName: 'mcp_refund_payment' }],
    ],
  })
  assert.equal(asked.posted.content, answer, 'the run carried on to its own answer')
  assert.match(asked.sent, /financial_boundary/, 'the model was told why')
  assert.match(asked.sent, /not in the active capability catalog/, 'task_set_list was withheld from its list')

  // The same request to an unconfined agent: the builtin is offered, merely not loaded yet.
  const control = await harness.seedRoom(t, ['Asker', 'Neighbour'])
  const offered = await harness.ask(control, {
    asUserId: control.people.Asker!, question: 'Which task sets are running?', text: 'None are running.',
    toolCallTurns: [[{ arguments: {}, toolName: 'task_set_list' }]],
  })
  assert.match(offered.sent, /Operation task_set_list is available but not loaded/)

  const audits = await prisma.auditLog.findMany({
    where: { action: 'boundary.denied', resourceId: asked.runId }, orderBy: { createdAt: 'asc' },
  })
  assert.deepEqual(audits.map((row) => {
    const metadata = row.metadata as { layer: string; reason: string; target: string }
    return [metadata.layer, metadata.reason, metadata.target]
  }), [
    ['dispatch', 'write_request', 'pay.example.test'],
    ['dispatch', 'write_request', 'pay.example.test'],
    ['dispatch', 'write_tool', 'Refund payment (Payments)'],
  ], 'one audit row per refusal, naming a host or a label and never the arguments')
  assert.ok(audits.every((row) => row.entryHash && row.outcome === 'denied'), 'hash-chained, as every audit row')
  assert.doesNotMatch(JSON.stringify(audits.map((row) => row.metadata)), /120000|pay_123/)

  const notices = (await prisma.message.findMany({
    where: { threadId: room.roomThreadId, metadata: { path: ['boundaryNotice', 'schemaVersion'], equals: 1 } },
    include: { basisScopes: true },
    orderBy: { createdAt: 'asc' },
  }))
  assert.deepEqual(notices.map((message) => readBoundaryNotice(message.metadata)), [
    { agentName: 'Morning Joke', boundary: 'drafts_only', reason: 'write_request', schemaVersion: 1,
      target: 'pay.example.test' },
    { agentName: 'Morning Joke', boundary: 'drafts_only', reason: 'write_tool', schemaVersion: 1,
      target: 'Refund payment (Payments)' },
  ], 'one notice per run, reason and target — the second request to the same host posts none')
  for (const notice of notices) {
    assert.equal(notice.role, 'assistant')
    assert.match(notice.content, /^Stopped by the drafts-only boundary\./)
    assert.equal(await harness.readableBy(room, room.people.Asker!, notice), true, 'the person the run acts for')
    assert.equal(await harness.readableBy(room, room.people.Neighbour!, notice), false, 'and nobody else')
  }
})
