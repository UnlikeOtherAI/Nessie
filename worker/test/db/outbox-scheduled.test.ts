import assert from 'node:assert/strict'
import test from 'node:test'

import type { PreparedSavedActorAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareOutboxItems, scheduleOutboxItem, type CommsSmsRuntime } from '@nessie/team-admin'

import { sweepOutbox } from '../../src/control/outbox/register.js'
import { sendScheduledOutboxItem, type OutboxWorkerSenders } from '../../src/control/outbox/send-scheduled.js'
import { withOutreachAgent, type OutreachAgentFixture } from './outreach-agent-fixture.js'

/*
 * A scheduled Outbox message when its time comes
 * (docs/standards/clients-outbox.md → "Scheduling"): the scheduler's captured
 * authority is re-admitted and the message goes only while they still stand;
 * a standing nobody can read waits, a "no" returns it to review with the
 * reason, a passing fault keeps it scheduled, and a job of an older
 * scheduling act sends nothing. UOA's answer is the one seam replaced.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

type Standing = 'allowed' | 'unavailable' | 'denied'
const authority = (standing: Standing): PreparedSavedActorAuthority => ({
  actorContext: { fixture: 'actor' } as unknown as AuthorizedActionContext,
  consume: async () => ({ status: standing === 'allowed' ? 'allowed' : 'denied', interactionRequired: true }) as never,
  decision: (standing === 'allowed' ? { entitlements: { kind: 'local' }, recheckBy: null, status: 'allowed' }
    : standing === 'unavailable' ? { status: 'unavailable' } : { interactionRequired: true, status: 'denied' }) as never,
})

/** No SMS provider: a text is refused before anything is offered to anyone. */
const noProvider: OutboxWorkerSenders = ({ authorize }) => ({ authorize, email: null, sms: null })
/** A provider whose payment authority cannot be reached right now: a fault that passes. */
const paymentDown: OutboxWorkerSenders = ({ authorize }) => ({ authorize, email: null,
  sms: { prepaid: async () => null, runtime: {} as CommsSmsRuntime } })

const scheduled = async (fixture: OutreachAgentFixture, minutesAgo: number) => {
  const scope = { organizationId: fixture.organizationId, teamId: fixture.teamId, userId: fixture.managerId }
  const prepared = await fixture.prisma.$transaction((tx) => prepareOutboxItems(tx, {
    agentId: fixture.agentId, channel: 'sms', endpointId: fixture.smsEndpointId,
    messages: [{ body: 'Dobrý den, ochutnávka v úterý?', reason: 'Close by.', to: { address: '+420777123456',
      name: 'Jan Novák' } }],
    now: new Date(), organizationId: fixture.organizationId, request: { title: 'Pubs' }, requestedByUserId: null,
    runId: null, teamId: fixture.teamId, threadId: null,
  }))
  const id = prepared.created[0]!.id
  ids.push(id)
  const created = new Date(Date.now() - (minutesAgo + 1) * 60_000)
  const { scheduleId, sendAt } = await fixture.prisma.$transaction((tx) => scheduleOutboxItem(tx, scope, id, {
    actor: { fixture: 'actor' } as unknown as AuthorizedActionContext, expectedRevision: 0,
    message: { body: 'Dobrý den, ochutnávka v úterý?' }, now: created,
    sendAt: new Date(Date.now() - minutesAgo * 60_000) }, async () => ({ decision: { status: 'allowed' },
    origin: { fixture: 'origin' } }) as never))
  return { id, scheduleId, sendAt }
}

/** The jobs a test queued go with it; the organisation's removal takes its items. */
const ids: string[] = []
test.afterEach(async () => {
  if (!process.env.DATABASE_URL || ids.length === 0) return
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()
  await prisma.queueJob.deleteMany({ where: { OR: ids.splice(0).map((id) => ({
    idempotencyKey: { startsWith: `outbox-send:${id}` } })) } })
  await prisma.$disconnect()
})

const row = (fixture: OutreachAgentFixture, id: string) =>
  fixture.prisma.outboxItem.findUniqueOrThrow({ where: { id } })

databaseTest('a scheduled message waits while the scheduler’s standing cannot be read, and returns on a “no”',
  async () => {
    await withOutreachAgent(async (fixture) => {
      const job = await scheduled(fixture, 1)
      const run = (standing: Standing) => sendScheduledOutboxItem({ prepareAuthority: async () => authority(standing),
        prisma: fixture.prisma, senders: noProvider }, { itemId: job.id, scheduleId: job.scheduleId })
      assert.equal(await run('unavailable'), 'waiting')
      assert.equal((await row(fixture, job.id)).status, 'scheduled')
      assert.equal(await run('denied'), 'returned')
      const back = await row(fixture, job.id)
      assert.equal(back.status, 'to_review')
      assert.equal(back.failureCode, 'authorization')
      assert.equal(back.scheduleAuthority, null)
      assert.equal(await run('allowed'), 'not_due', 'a job of a schedule no longer standing sends nothing')
    })
  })

databaseTest('a scheduler who lost the channel is never sent as', async () => {
  await withOutreachAgent(async (fixture) => {
    const job = await scheduled(fixture, 1)
    await fixture.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: fixture.smsEndpointId,
      userId: fixture.managerId } })
    assert.equal(await sendScheduledOutboxItem({ prepareAuthority: async () => authority('allowed'),
      prisma: fixture.prisma, senders: noProvider }, { itemId: job.id, scheduleId: job.scheduleId }), 'returned')
    const back = await row(fixture, job.id)
    assert.equal(back.failureCode, 'authorization')
    assert.equal(back.sendKey, null, 'no key was left for a message nobody sent')
  })
})

databaseTest('a refusal returns the message to review; a passing fault keeps it scheduled for the sweep', async () => {
  await withOutreachAgent(async (fixture) => {
    const refused = await scheduled(fixture, 1)
    assert.equal(await sendScheduledOutboxItem({ prepareAuthority: async () => authority('allowed'),
      prisma: fixture.prisma, senders: noProvider }, { itemId: refused.id, scheduleId: refused.scheduleId }),
    'returned')
    assert.equal((await row(fixture, refused.id)).failureCode, 'sender')

    await fixture.prisma.outboxItem.deleteMany({ where: { id: refused.id } })
    const passing = await scheduled(fixture, 2)
    assert.equal(await sendScheduledOutboxItem({ prepareAuthority: async () => authority('allowed'),
      prisma: fixture.prisma, senders: paymentDown }, { itemId: passing.id, scheduleId: passing.scheduleId }),
    'waiting')
    const waiting = await row(fixture, passing.id)
    assert.equal(waiting.status, 'scheduled')
    assert.equal(waiting.scheduleId, passing.scheduleId)
    await sweepOutbox(fixture.prisma)
    const slot = await fixture.prisma.queueJob.findFirst({ where: { idempotencyKey: {
      startsWith: `outbox-send:${passing.id}:${passing.scheduleId}:sweep:` } } })
    assert.ok(slot, 'the sweep gives a due message a job for this slot')
  })
})
