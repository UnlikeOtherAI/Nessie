import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { personalSmsOwnerRunReply, PERSONAL_SMS_OWNER_PURPOSE } from './personal-sms-owner-run.js'
import { personalSmsRunAuthorized } from './personal-sms-run-authority.js'

const input = { receiptId: 'receipt', receivedAt: new Date(), organizationId: 'org', teamId: 'team',
  triggerId: 'trigger', launchRevision: 'original-revision',
  numberId: 'number', allocationId: 'allocation', agentId: 'agent', channelId: 'channel', threadId: 'thread',
  ownerSubject: 'subject', ownerTokenVersion: 2, messageId: 'message', ownerUserId: '11111111-1111-4111-8111-111111111111', grantorUserId: 'payer', projectId: null, delegateRevision: 'revision', delegateId: 'delegate', endpointId: 'endpoint' }
const fake = (saved: Record<string, unknown>, status = 'running', consumedByRunId: string | null = null) => {
  let starts = 0
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: 'external-org' }) },
    team: { findFirst: async () => ({ externalOrgId: 'external-org', externalTeamId: 'external-team' }) },
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: 'subject', uoaTokenVersion: 2 }) },
    smsOperation: { findUnique: async () => saved.runId ? { input: saved } : null },
    smsAllocation: { findFirst: async () => ({ id: input.allocationId }) },
    commsEndpointAgentAccess: { findFirst: async () => ({
      personalSmsTrigger: { id: 'trigger', enabled: false, status: 'paused' },
    }) },
    run: { findUniqueOrThrow: async () => ({ status, checkpoint: { consumedByRunId },
      triggerDelivery: { triggerId: input.triggerId, launchRevision: input.launchRevision } }),
    create: async () => { starts++; throw new Error('unexpected') } },
    $executeRaw: async () => 1,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  }
  return { prisma: db as unknown as PrismaClient, starts: () => starts }
}

test('owner SMS retry waits on its original run and never starts another paid run', async () => {
  const db = fake({ ...input, runId: 'original-run' })
  await assert.rejects(personalSmsOwnerRunReply(db.prisma, input), { name: 'QueueRetryAfterError' })
  assert.equal(db.starts(), 0)
})

test('changing the responder or grant revision cannot adopt the original owner run', async () => {
  for (const changed of [{ agentId: 'other-agent' }, { delegateRevision: 'new-revision' }]) {
    const db = fake({ ...input, ...changed, runId: 'original-run' })
    await assert.rejects(personalSmsOwnerRunReply(db.prisma, input), { code: 'PERSONAL_SMS_BINDING_CHANGED' })
    assert.equal(db.starts(), 0)
  }
})

test('a fresh account link must still name the owner and epoch admitted on the SMS receipt', async () => {
  for (const changed of [{ ownerSubject: 'prior-owner' }, { ownerTokenVersion: 1 }]) {
    const db = fake({})
    await assert.rejects(personalSmsOwnerRunReply(db.prisma, { ...input, ...changed }),
      { code: 'PERSONAL_SMS_OWNER_AUTHORITY_UNAVAILABLE' })
    assert.equal(db.starts(), 0)
  }
})

test('a completed owner reply cannot dispatch after replacement or renewal of its Trigger', async () => {
  for (const changed of [{ triggerId: 'replacement' }, { launchRevision: 'renewed' }]) {
    const db = fake({ ...input, runId: 'original-run' }, 'completed')
    await assert.rejects(personalSmsOwnerRunReply(db.prisma, { ...input, ...changed }),
      { code: 'PERSONAL_SMS_BINDING_CHANGED' })
    assert.equal(db.starts(), 0)
  }
})

test('a paused owner SMS trigger cannot launch a fresh paid run', async () => {
  const db = fake({})
  await assert.rejects(personalSmsOwnerRunReply(db.prisma, { ...input, delegateRevision: new Date().toISOString() }),
    { code: 'PERSONAL_SMS_BINDING_CHANGED' })
  assert.equal(db.starts(), 0)
})

test('expired owner SMS cannot restart inference or dispatch a delayed private reply', async () => {
  await assert.rejects(personalSmsOwnerRunReply({} as PrismaClient,
    { ...input, receivedAt: new Date(Date.now() - 25 * 60 * 60_000) }), { code: 'PERSONAL_SMS_REPLY_EXPIRED' })
})

test('SMS run authority never accepts a purpose stamp without its durable original receipt binding', async () => {
  const actorContext = { tenant: { organizationId: 'org' },
    actionContext: { purpose: PERSONAL_SMS_OWNER_PURPOSE } } as AuthorizedActionContext
  const db = { smsOperation: { findFirst: async () => null } } as unknown as PrismaClient
  assert.equal(await personalSmsRunAuthorized(db, { actorContext, runId: 'run', agentId: 'agent', threadId: 'thread' }),
    false)
})


test('a resumed owner run never dispatches the parked run reply', async () => {
  const db = fake({ ...input, runId: 'parked-run' }, 'completed', 'continuation-run')
  await assert.rejects(personalSmsOwnerRunReply(db.prisma, input), { name: 'QueueRetryAfterError' })
  assert.equal(db.starts(), 0)
})
