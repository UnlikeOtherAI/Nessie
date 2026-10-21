import type { PrismaClient } from '@prisma/client'
import { claimPersonalSmsInference, personalSmsInferenceKey } from './personal-sms-inference.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { guestSmsSystemPrompt } from './personal-sms-guest-turn.js'

test('guest SMS offers only bounded availability and owner-confirmed requests', () => {
  const guest = guestSmsSystemPrompt('Assistant', new Date('2026-10-21T12:00:00Z'))
  assert.ok(guest.includes('no owner-private history'))
  assert.ok(guest.includes('never an immediate booking'))
  assert.ok(guest.includes('Never invent a timezone'))
})

test('inference admission is keyed to the original SMS independently of worker or responder', () => {
  const receipt = '12345678-1234-4234-8234-123456789abc'
  const key = personalSmsInferenceKey(receipt)
  assert.equal(key, personalSmsInferenceKey(receipt))
  assert.notEqual(key, receipt)
  assert.notEqual(key, personalSmsInferenceKey('other-receipt'))
  assert.match(key, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/)
})

test('concurrent attempts and a changed responder share one durable inference claim', async () => {
  const keys = new Set<string>()
  const prisma = { smsOperation: { createMany: async (args: { data: Array<{ key: string }> }) => {
    const key = args.data[0]!.key
    if (keys.has(key)) return { count: 0 }
    keys.add(key)
    return { count: 1 }
  } } } as unknown as PrismaClient
  const input = { receiptId: 'receipt', organizationId: 'org', numberId: 'number', actorUserId: 'payer',
    allocationId: 'allocation', agentId: 'pa', threadId: 'thread' }
  const results = await Promise.allSettled([
    claimPersonalSmsInference(prisma, input),
    claimPersonalSmsInference(prisma, { ...input, agentId: 'other-agent', threadId: 'other-thread' }),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
})
