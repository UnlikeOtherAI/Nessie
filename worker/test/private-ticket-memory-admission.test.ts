import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { RunContext } from '../src/run/execute/types.js'
import { assertPrivateAgentExecutionPlacement } from '../src/run/execute/private-agent-placement.js'
import { PRIVATE_TICKET_HISTORY_TOOL_IDS, resolveWithheldRunToolIds } from '../src/run/execute/run-tool-admission.js'

test('private ticket work withholds explicit conversation and memory reads before a machine is bound', () => {
  const ordinary = { clientsChannels: true, isHandoffTurn: false, todosEnabled: true, ticketWork: true }
  const confined = resolveWithheldRunToolIds({ ...ordinary, privateTicketWork: true })
  for (const name of PRIVATE_TICKET_HISTORY_TOOL_IDS) {
    assert.ok(confined.has(name), name)
    assert.ok(!resolveWithheldRunToolIds(ordinary).has(name), `ordinary shared work retains ${name}`)
  }
  assert.ok(!confined.has('web_search'))
  assert.ok(!confined.has('kb_page_read'))
})

test('durable private work cannot be replayed as an ordinary owner turn or another work', async () => {
  const prisma = { run: { findUnique: async () => ({ ticketWorkId: 'work' }) } } as unknown as PrismaClient
  const context = { agent: { id: 'agent', visibility: 'private' }, run: { id: 'run' } } as unknown as RunContext
  const base = { actor: { actorId: 'agent', actorType: 'agent' },
    actionContext: { purpose: 'ticket.work', ticketWorkId: 'work' } }
  for (const actorContext of [
    { ...base, actionContext: { ...base.actionContext, purpose: 'conversation' } },
    { ...base, actionContext: { ...base.actionContext, ticketWorkId: 'another-work' } },
    { ...base, actor: { actorId: 'owner', actorType: 'user' } },
    { ...base, actionContext: { ...base.actionContext, effectiveUserId: 'owner' } },
  ]) {
    await assert.rejects(assertPrivateAgentExecutionPlacement(prisma, context,
      { actorContext } as unknown as RunExecuteJobPayload), /Private agents/)
  }
})
