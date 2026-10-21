import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { transferPersonalSmsRunBinding } from '../src/run-resume-core.js'

const input = { organizationId: 'org', purpose: 'personal_sms.booking_request',
  agentId: 'agent', threadId: 'thread', runId: 'parked', continuationId: 'resumed' }
const binding = { agentId: 'agent', threadId: 'thread', runId: 'parked', receiptId: 'receipt',
  booking: { title: 'Requested appointment', start: 'start', end: 'end' } }

test('SMS continuation retains immutable receipt and booking and records its original root', async () => {
  let saved: unknown
  const tx = { smsOperation: {
    findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { organizationId: 'org', kind: 'personal_booking',
        input: { path: ['runId'], equals: 'parked' } } })
      return { id: 'operation', input: binding }
    },
    update: async (query: unknown) => { saved = query },
  } } as unknown as Prisma.TransactionClient
  await transferPersonalSmsRunBinding(tx, input)
  assert.deepEqual(saved, { where: { id: 'operation' }, data: {
    input: { ...binding, rootRunId: 'parked', runId: 'resumed' } } })
})

test('SMS continuation refuses missing or cross-thread/responder bindings without writing', async () => {
  for (const changed of [null, { ...binding, threadId: 'other' }, { ...binding, agentId: 'other' }]) {
    const tx = { smsOperation: { findFirst: async () => changed && ({ id: 'operation', input: changed }),
      update: async () => { assert.fail('must not transfer authority') } } } as unknown as Prisma.TransactionClient
    await assert.rejects(transferPersonalSmsRunBinding(tx, input), { reason: 'invalid_resume_state' })
  }
})

test('ordinary continuations do not query SMS operations', async () => {
  await transferPersonalSmsRunBinding({} as Prisma.TransactionClient, { ...input, purpose: 'ordinary' })
})
