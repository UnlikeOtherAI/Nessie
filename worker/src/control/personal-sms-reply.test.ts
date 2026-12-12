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
  const deliveries: string[] = []
  const tx = {
    $queryRaw: async () => [{ id: 'trigger' }],
    agentTrigger: { update: async () => undefined },
    agentTriggerDelivery: {
      create: async ({ data }: { data: { triggerId: string } }) => deliveries.push(data.triggerId),
    },
    smsOperation: { createMany: async (args: { data: Array<{ key: string }> }) => {
      const key = args.data[0]!.key
      if (keys.has(key)) return { count: 0 }
      keys.add(key)
      return { count: 1 }
    } },
  }
  const prisma = {
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient
  const input = { receiptId: 'receipt', organizationId: 'org', numberId: 'number', actorUserId: 'payer',
    allocationId: 'allocation', agentId: 'pa', threadId: 'thread', triggerId: 'trigger',
    launchRevision: 'revision', delegateRevision: 'grant' }
  const results = await Promise.allSettled([
    claimPersonalSmsInference(prisma, input),
    claimPersonalSmsInference(prisma, { ...input, agentId: 'other-agent', threadId: 'other-thread' }),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter(result => result.status === 'rejected').length, 1)
  assert.deepEqual(deliveries, ['trigger'])
  tx.$queryRaw = async () => []
  await assert.rejects(claimPersonalSmsInference(prisma, { ...input, receiptId: 'new-receipt' }),
    /trigger changed/i)
  assert.equal(keys.size, 1)
  assert.deepEqual(deliveries, ['trigger'])
})


test('unverified refusal key caps same sender and allocation to one private paid dispatch per UTC day', async () => {
  const { personalSmsRefusalKey, PERSONAL_SMS_UNVERIFIED_REPLY } = await import('./personal-sms-refusal.js')
  const first = personalSmsRefusalKey('allocation', '+447700900001', new Date('2026-10-21T00:01:00Z'))
  assert.equal(first, personalSmsRefusalKey('allocation', '+447700900001', new Date('2026-10-21T23:59:00Z')))
  assert.notEqual(first, personalSmsRefusalKey('allocation', '+447700900001', new Date('2026-10-22T00:00:00Z')))
  assert.notEqual(first, personalSmsRefusalKey('other', '+447700900001', new Date('2026-10-21T00:01:00Z')))
  assert.ok(!PERSONAL_SMS_UNVERIFIED_REPLY.includes('+447700'))
})
