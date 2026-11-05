import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CommsSmsRuntime } from '@nessie/team-admin'

import type { OutreachEpoch } from './authority.js'
import { createOutreachChannelSend, type OutreachChannelMessage, type OutreachPersonSmsPrepaid } from './channel-send.js'

const epoch: OutreachEpoch = { actorContext: { origin: 'captured' }, batchId: 'b', endpointId: 'e', id: 'epoch',
  organizationId: 'org', teamId: 'team', userId: 'person' }
const actor = { actor: { actorId: 'person' } } as unknown as AuthorizedActionContext

const message = (overrides: Partial<OutreachChannelMessage> = {}): OutreachChannelMessage => ({
  actorContext: actor, authorize: async () => true,
  batch: { channel: 'sms', endpointId: 'e', id: 'b', organizationId: 'org', proposedByAgentId: null,
    purpose: 'service', teamId: 'team' },
  body: 'Dobrý den, v sobotu máme zavřeno.', epoch, recipient: { id: 'r', language: 'cs' }, sendKey: 'k',
  subject: null, to: '+420777123456', ...overrides,
})

// Nothing here reaches a database or a provider: each answer is decided before either is touched.
const prisma = {} as PrismaClient
const smsRuntime = { provider: {} } as unknown as CommsSmsRuntime

test("a person's own text is paid on the authority their Send captured, for the batch's team", async () => {
  const asked: Array<Parameters<OutreachPersonSmsPrepaid>[0]> = []
  const send = createOutreachChannelSend({ encryptionSecret: 'k', personSmsPrepaid: async (input) => {
    asked.push(input)
    return null
  }, prisma, smsRuntime, threadTokenSecret: 't' })
  assert.deepEqual(await send(message()), { code: 'PREPAID_UNAVAILABLE', kind: 'refused' },
    'no SMS runtime key here: the row waits, nothing is sent')
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.actor, actor, 'the re-admitted presser, never a later sign-in')
  assert.equal(asked[0]!.teamId, 'team')
})

test('a text with no re-admitted presser waits for a sender and asks nobody for money', async () => {
  let asked = 0
  const send = createOutreachChannelSend({ encryptionSecret: 'k', personSmsPrepaid: async () => {
    asked += 1
    return null
  }, prisma, smsRuntime, threadTokenSecret: 't' })
  assert.deepEqual(await send(message({ actorContext: undefined })),
    { code: 'PREPAID_AUTHORIZATION_REQUIRED', kind: 'refused' })
  assert.equal(asked, 0)
})

test('a marketing email that could not carry its way out is not sent; a deployment without SMS waits', async () => {
  const send = createOutreachChannelSend({ encryptionSecret: 'k', prisma, smsRuntime: null, threadTokenSecret: 't' })
  const email = message({ batch: { ...message().batch, channel: 'email', purpose: 'marketing' }, subject: 'Akce',
    to: 'kunde@beispiel.de' })
  assert.deepEqual(await send(email), { code: 'REPLY_UNAVAILABLE', kind: 'refused' })
  assert.deepEqual(await send(message()), { code: 'REPLY_UNAVAILABLE', kind: 'refused' })
})
