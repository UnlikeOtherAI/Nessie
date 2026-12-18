import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'
import type { NormalizedEvent } from '@nessie/comms-connect'
import { ArrivalWatchSchema, TriggerEventDispatchJobPayloadSchema, type ArrivalWatch } from '@nessie/schemas'

import { emailSenderKeys, watchSendersMatchAddress } from '../src/control/arrival-watch-keys.js'
import { arrivalWatchNeedsSenderFacts, arrivalWatchReceipts, claimArrivalWatch, openArrivalWatch }
  from '../src/control/arrival-watch-gate.js'
import { arrivalWatchEndNotice } from '../src/control/arrival-watch-expiry.js'
import { arrivalKickoff } from '../src/control/comms-arrival-prompt.js'
import { isArrivalWatchWake } from '../src/run/execute/mail-automation-outcome.js'
import { personNoticeLanguage } from '../src/control/notice-language.js'
import { dispatchSlackArrivals } from '../src/control/slack-arrival-triggers.js'

/**
 * Arrival watches (docs/standards/arrival-watches.md): everything decided
 * before a model is asked — which arrivals wake a watch, that a one-shot wakes
 * once, that Slack queues nothing without a watch, and the line a watch that
 * ran out writes.
 */

const keyRing = () => ({ activeVersion: 'test', keys: { test: 'arrival-watch-test-root-material' } })
const now = new Date('2027-01-10T00:00:00.000Z')
const until = '2027-01-16T10:00:00.000Z'
const email = (fields: Partial<ArrivalWatch> = {}): ArrivalWatch =>
  ArrivalWatchSchema.parse({ version: 1, source: 'email', label: 'Montage DDR5 replies', until, ...fields })
const slack = (fields: Partial<ArrivalWatch> = {}): ArrivalWatch => email({ source: 'slack', ...fields })

type SqlQuery = { strings: readonly string[]; values: unknown[] }
/** A database whose watch has had the given wakes (`readArrivalWatchWakes`). */
const wakes = (facts: { inFlight?: boolean; acted?: boolean } = {}) => {
  const asked: SqlQuery[] = []
  return { asked, db: { $queryRaw: async (query: SqlQuery) => {
    asked.push(query)
    return [{ inFlight: facts.inFlight ?? false, acted: facts.acted ?? false }]
  } } as unknown as Pick<PrismaClient, '$queryRaw'> }
}

test('only a trigger with a watch is gated, and a watch that ended, ran out or broke is closed', async () => {
  const { db } = wakes()
  const trigger = (config: unknown) => ({ id: 'trigger', config })
  assert.equal(await openArrivalWatch(db, trigger({ events: ['comms.email.received'] }), now), null)
  assert.equal(await openArrivalWatch(db, trigger({ watch: { version: 9 } }), now), 'closed')
  assert.equal(await openArrivalWatch(db, trigger({ watch: email({ endedAt: until }) }), now), 'closed')
  assert.equal(await openArrivalWatch(db, trigger({ watch: email() }), new Date(until)), 'closed')
  assert.deepEqual(await openArrivalWatch(db, trigger({ watch: email() }), now), { watch: email() })
})

test('a one-shot watch closes while a wake runs or after one acted, and stays open after quiet wakes', async () => {
  const watchOf = (fields: Partial<ArrivalWatch> = {}) => ({ id: 'trigger', config: { watch: email(fields) } })
  const quiet = wakes()
  assert.deepEqual(await openArrivalWatch(quiet.db, watchOf(), now), { watch: email() },
    'a wake that completed without a word found it was not the awaited one')
  const sql = quiet.asked[0]!.strings.join('?')
  assert.match(sql, /'run-reply:' \|\| r\.id::text/, 'an answer is the run\'s own reply')
  assert.match(sql, /agent_cards/, 'or a card it posted')
  assert.match(sql, /drained_trigger_delivery_ids @> ARRAY\[d\.id\]/, 'a wake drained into a busy run counts')
  assert.match(sql, /run_thread_pending_messages/, 'a wake waiting behind another turn counts as in flight')
  assert.equal(quiet.asked[0]!.values.every((value) => value === 'trigger'), true)
  assert.equal(await openArrivalWatch(wakes({ inFlight: true }).db, watchOf(), now), 'closed')
  assert.equal(await openArrivalWatch(wakes({ acted: true }).db, watchOf(), now), 'closed')
  const repeating = wakes({ inFlight: true, acted: true })
  assert.deepEqual(await openArrivalWatch(repeating.db, watchOf({ repeat: true }), now), { watch: email({ repeat: true }) })
  assert.equal(repeating.asked.length, 0, 'a repeating watch does not look at its wakes')
})

test('senders match by keyed digest for Gmail and Outlook, by address or domain', () => {
  const payload = { connectionId: 'mail', ...emailSenderKeys('Wei.Zhang@Montage-Tech.cn', keyRing) }
  assert.deepEqual(arrivalWatchReceipts(email({ from: ['wei.zhang@montage-tech.cn'] }), payload, null, keyRing), [payload])
  assert.deepEqual(arrivalWatchReceipts(email({ from: ['@montage-tech.cn'] }), payload, null, keyRing), [payload])
  assert.deepEqual(arrivalWatchReceipts(email({ from: ['@montage.cn', 'li@montage-tech.cn'] }), payload, null, keyRing), [])
  assert.deepEqual(arrivalWatchReceipts(email({ from: ['@montage-tech.cn'] }), { connectionId: 'mail' }, null, keyRing), [],
    'an arrival without a sender never matches a sender watch')
  assert.deepEqual(arrivalWatchReceipts(email(), payload, null, keyRing), [payload],
    'a thread watch without senders is decided by its filter alone')
  assert.equal(JSON.stringify(payload).includes('montage'), false, 'the payload carries no address')
})

test('an IMAP receipt is split to the messages whose live From matches', () => {
  const payload = { source: 'mailbox', connectionId: 'box', uidFrom: 10, uidUntil: 13 }
  const watch = email({ from: ['@montage-tech.cn'] })
  assert.equal(arrivalWatchNeedsSenderFacts(watch, payload), true)
  assert.equal(arrivalWatchNeedsSenderFacts(email(), payload), false)
  assert.deepEqual(arrivalWatchReceipts(watch, payload, null), [], 'without readable headers nothing wakes')
  assert.deepEqual(arrivalWatchReceipts(watch, payload, [
    { uid: 10, from: 'news@example.com', normal: true },
    { uid: 11, from: 'Wei.Zhang@montage-tech.cn', normal: true },
    { uid: 12, from: null, normal: true },
  ]), [{ ...payload, uidFrom: 11, uidUntil: 12 }])
  assert.equal(watchSendersMatchAddress(['wei.zhang@montage-tech.cn'], ' WEI.ZHANG@montage-tech.cn '), true)
  assert.equal(watchSendersMatchAddress(['@montage-tech.cn'], 'someone@sub.montage-tech.cn'), false,
    'a domain is that domain, not its subdomains')
})

test('Slack senders are compared by member ID', () => {
  const payload = { connectionId: 'slack', senderExternalId: 'U012AB3CD' }
  assert.deepEqual(arrivalWatchReceipts(slack({ from: ['U012AB3CD'] }), payload, null), [payload])
  assert.deepEqual(arrivalWatchReceipts(slack({ from: ['U999'] }), payload, null), [])
  assert.deepEqual(arrivalWatchReceipts(slack(), payload, null), [payload])
})

test('the one-shot claim locks the trigger and refuses while a wake runs or after one acted', async () => {
  const run = async (facts: { inFlight?: boolean; acted?: boolean }) => {
    const asked: string[] = []
    const tx = {
      $queryRaw: async (query: SqlQuery) => {
        asked.push(`${query.strings.join('?')}|${String(query.values[0])}`)
        return asked.length === 1 ? [] : [{ inFlight: facts.inFlight ?? false, acted: facts.acted ?? false }]
      },
    } as unknown as Prisma.TransactionClient
    return { claimed: await claimArrivalWatch(tx, 'trigger'), asked }
  }
  const free = await run({})
  assert.equal(free.claimed, true)
  assert.match(free.asked[0]!, /FOR NO KEY UPDATE\|trigger$/, 'the row is locked before the wakes are read')
  assert.equal((await run({ inFlight: true })).claimed, false)
  assert.equal((await run({ acted: true })).claimed, false)
})

const slackConnection = { id: 'b1a1a1a1-1111-4111-8111-111111111111', organizationId: 'c2a2a2a2-2222-4222-8222-222222222222',
  ownerUserId: 'd3a3a3a3-3333-4333-8333-333333333333', teamId: 'e4a4a4a4-4444-4444-8444-444444444444',
  externalUserId: 'UOWNER' }
const slackEvent = (id: string, fields: Partial<NormalizedEvent> = {}): NormalizedEvent => ({
  provider: 'slack', eventType: 'message.created', isDeleted: false, conversationId: 'C0LAUNCH',
  messageId: id, canonicalMessageId: `slack:${id}`, senderExternalId: 'U012AB3CD', occurredAt: '2027-01-10T09:00:00.000Z',
  contentText: 'The DDR5 samples ship Friday', ...fields,
} as NormalizedEvent)

const slackClient = (hasWatch: boolean) => {
  const payloads: unknown[] = []
  let watchLookups = 0
  const client = {
    agentTrigger: { findFirst: async () => {
      watchLookups += 1
      return hasWatch ? { id: 'watch' } : null
    } },
    $executeRaw: async (query: { values: unknown[] }) => {
      const encoded = query.values.find((value) => typeof value === 'string' && value.startsWith('{'))
      payloads.push(JSON.parse(encoded as string))
      return 1
    },
  }
  return { client: client as unknown as Parameters<typeof dispatchSlackArrivals>[0], payloads,
    lookups: () => watchLookups }
}

test('Slack queues nothing unless its owner has a live Slack watch on the connection', async () => {
  const none = slackClient(false)
  assert.equal(await dispatchSlackArrivals(none.client, slackConnection, [slackEvent('1')]), 0)
  assert.deepEqual(none.payloads, [])
  const own = slackClient(true)
  assert.equal(await dispatchSlackArrivals(own.client, slackConnection, [
    slackEvent('2', { senderExternalId: 'UOWNER' }),
    slackEvent('3', { isDeleted: true }),
    slackEvent('4', { eventType: 'message.updated' } as Partial<NormalizedEvent>),
  ]), 0)
  assert.equal(own.lookups(), 0, 'the person’s own, deleted and edited messages never ask for a watch')
})

test('a Slack arrival is queued as references and the sender’s member ID, never its text', async () => {
  const watched = slackClient(true)
  assert.equal(await dispatchSlackArrivals(watched.client, slackConnection,
    [slackEvent('5', { threadId: '1736500000.000100' })]), 1)
  const job = TriggerEventDispatchJobPayloadSchema.parse(watched.payloads[0])
  assert.equal(job.eventType, 'comms.slack.message')
  assert.equal(job.source, 'comms.slack')
  assert.equal(job.actorContext.actor.actorId, slackConnection.ownerUserId)
  assert.equal(job.actorContext.tenant.teamId, slackConnection.teamId)
  assert.equal(job.dedupeKey, `slack-arrival:${slackConnection.id}:slack:5`)
  assert.deepEqual({ ...job.payload, observedAt: undefined }, {
    connectionId: slackConnection.id, provider: 'slack', conversationId: 'C0LAUNCH', threadId: '1736500000.000100',
    messageId: '5', senderExternalId: 'U012AB3CD', receivedAt: '2027-01-10T09:00:00.000Z', observedAt: undefined,
  })
  assert.equal(JSON.stringify(job).includes('DDR5'), false)
})

test('a watch that ran out says so in the person’s language, with their label as plain text', () => {
  const watch = email({ label: 'Montage *DDR5* [replies](x)' })
  const english = arrivalWatchEndNotice('en-GB', watch, false)
  assert.match(english, /^Nothing arrived for “Montage \\\*DDR5\\\* \\\[replies\\\]\(x\)” by 16 January 2027/)
  assert.match(arrivalWatchEndNotice('en-GB', watch, true), /ran until 16 January 2027/)
  assert.match(arrivalWatchEndNotice('cs', email(), false), /^Do 16\. ledna 2027 nic nepřišlo pro „Montage DDR5 replies“/)
})

test('a notice takes a local person’s chosen language and never a UOA profile’s', async () => {
  type Reader = Parameters<typeof personNoticeLanguage>[0]
  const reader = (row: unknown) => ({ user: { findUnique: async () => row } }) as unknown as Reader
  assert.equal(await personNoticeLanguage(reader({ uoaSub: null, preferences: { language: 'de' } }), 'u'), 'de')
  assert.equal(await personNoticeLanguage(reader({ uoaSub: 'sub', preferences: { language: 'de' } }), 'u'), 'en-GB')
  assert.equal(await personNoticeLanguage(reader({ uoaSub: null, preferences: { language: 'klingon' } }), 'u'), 'en-GB')
  assert.equal(await personNoticeLanguage(reader(null), 'u'), 'en-GB')
})

test('a woken watch is told that saying nothing keeps it watching, before the read references', () => {
  const slackArrival = { eventType: 'comms.slack.message', connectionId: 'c', conversationId: 'C0LAUNCH', messageId: '5' }
  const once = arrivalKickoff('Summarise it in English.', { watch: slack() }, slackArrival)
  assert.match(once, /^Summarise it in English\.\n\nThis arrival woke you for the person's watch "Montage DDR5 replies"\./)
  assert.match(once, /not what they are waiting for, nothing needs to reach them and the watch keeps watching/)
  assert.ok(once.indexOf('keeps watching') < once.indexOf('Slack arrival references'))
  assert.match(arrivalKickoff('x', { watch: slack({ repeat: true }) }, slackArrival), /wakes on every match/)
  const mail = arrivalKickoff('Tell me.', { events: ['comms.email.received'] },
    { eventType: 'comms.email.received', connectionId: 'c', messageId: 'm' })
  assert.match(mail, /^Tell me\.\n\nMail arrival references/, 'an ordinary email trigger gets no watch terms')
})

test('a watch wake is recognised from its own trigger, so the mail outcome judge leaves it alone', async () => {
  const asked: unknown[] = []
  const deps = (config: unknown) => ({ prisma: { agentTrigger: { findFirst: async (args: unknown) => {
    asked.push(args)
    return config === undefined ? null : { config }
  } } } }) as unknown as Parameters<typeof isArrivalWatchWake>[0]
  const context = (triggerId: string | null) =>
    ({ agent: { id: 'agent' }, run: { triggerId } }) as unknown as Parameters<typeof isArrivalWatchWake>[1]
  assert.equal(await isArrivalWatchWake(deps({ watch: email() }), context('trigger')), true)
  assert.deepEqual(asked[0], { where: { id: 'trigger', agentId: 'agent' }, select: { config: true } })
  assert.equal(await isArrivalWatchWake(deps({ events: ['comms.email.received'] }), context('trigger')), false)
  assert.equal(await isArrivalWatchWake(deps(undefined), context('trigger')), false)
  assert.equal(await isArrivalWatchWake(deps({ watch: email() }), context(null)), false)
})
