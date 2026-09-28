import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { normalizeGmailDeletion, normalizeGmailMessage } from '@nessie/comms-google'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchEmailArrivals } from '../src/control/comms-arrival-triggers.js'
import { loadEmailArrivalOwner } from '../src/control/comms-arrival-access.js'
import { queueWorkflowTriggerRun } from '../src/control/workflow-trigger-run.js'

const connection = {
  id: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222',
  ownerUserId: '33333333-3333-4333-8333-333333333333',
  provider: 'google',
  externalUserId: 'owner@example.test',
}

const gmail = (id: string, from = 'customer@example.test') => normalizeGmailMessage(
  connection.externalUserId,
  {
    id,
    threadId: 'thread-1',
    internalDate: '1780000000000',
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Printer question' }],
      body: { data: Buffer.from('Private customer message').toString('base64url') },
    },
  },
)

const queueRecorder = () => {
  const payloads: unknown[] = []
  const prisma = {
    $executeRaw: async (query: { values: unknown[] }) => {
      const encoded = query.values.find((value) =>
        typeof value === 'string' && value.startsWith('{'))
      assert.equal(typeof encoded, 'string')
      payloads.push(JSON.parse(encoded as string))
      return 1
    },
  } as unknown as PrismaClient
  return { prisma, payloads }
}

test('real Gmail normalized arrivals enqueue owner-attributed events without message bodies', async () => {
  const { prisma, payloads } = queueRecorder()
  const event = gmail('message-1')
  assert.equal(await dispatchEmailArrivals(prisma, connection, [event]), 1)
  const job = TriggerEventDispatchJobPayloadSchema.parse(payloads[0])
  assert.equal(job.eventType, 'comms.email.received')
  assert.equal(job.actorContext.actor.actorId, connection.ownerUserId)
  assert.equal(job.payload['connectionId'], connection.id)
  assert.equal(job.payload['messageId'], event.messageId)
  assert.equal(job.payload['subject'], 'Printer question')
  assert.equal(JSON.stringify(job).includes('Private customer message'), false)
  assert.equal(job.dedupeKey, `email-arrival:${connection.id}:${event.canonicalMessageId}`)
})

test('edits, tombstones, own sends and another provider are not mail arrivals', async () => {
  const { prisma, payloads } = queueRecorder()
  const event = gmail('message-1')
  const deletion = normalizeGmailDeletion(connection.externalUserId,
    { threadId: 'thread-1', messageId: 'deleted' }, event.occurredAt)
  const events = [
    deletion,
    { ...event, eventType: 'message.updated' },
    gmail('sent', 'OWNER@example.test'),
    { ...event, provider: 'slack' as const },
  ]
  assert.equal(await dispatchEmailArrivals(prisma, connection, events), 0)
  assert.equal(await dispatchEmailArrivals(prisma, { ...connection, provider: 'slack' }, [event]), 0)
  assert.deepEqual(payloads, [])
})

test('every new arrival in a bounded provider page is dispatched', async () => {
  const { prisma, payloads } = queueRecorder()
  const events = Array.from({ length: 40 }, (_, index) => gmail(`message-${index}`))
  assert.equal(await dispatchEmailArrivals(prisma, connection, events), 40)
  assert.equal(payloads.length, 40)
})

test('malformed personal-mail event ids are rejected before a database query', async () => {
  const forbiddenDatabase = new Proxy({}, { get: () => { throw new Error('Unexpected database query') } })
  for (const connectionId of [undefined, '', 'not-an-id', 42]) {
    assert.equal(await loadEmailArrivalOwner(forbiddenDatabase as PrismaClient, {
      connectionId, organizationId: connection.organizationId, ownerUserId: connection.ownerUserId,
    }), null)
  }
})

test('a workflow delivery retry cannot bypass the personal-mail boundary', async () => {
  const forbiddenDatabase = new Proxy({}, { get: () => { throw new Error('Unexpected database write') } })
  await queueWorkflowTriggerRun(forbiddenDatabase as PrismaClient, {
    payload: { eventType: 'comms.email.received', connectionId: connection.id },
    source: 'comms.sync',
    trigger: {
      id: '44444444-4444-4444-8444-444444444444',
      type: 'event',
      workflowInstallation: {
        active: true,
        status: 'active',
        id: '55555555-5555-4555-8555-555555555555',
        organizationId: connection.organizationId,
        channelId: null,
        projectId: null,
        teamId: null,
      },
    },
  })
})
