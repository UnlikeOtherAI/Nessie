import assert from 'node:assert/strict'
import test from 'node:test'

import { buildPromptCacheKey } from '@nessie/runtime'
import { TIME_ZONE_SETTING_KEY } from '@nessie/schemas'

import { makeContext } from './prompt.fixture.js'
import { buildModelPrompt } from './prompt.js'
import { providerInputAdapterOf } from './provenanced-provider-input.js'
import {
  CLOCK_REFRESH_MS,
  createRoundClock,
  describeInstant,
  loadRunTimeZone,
  messageStamp,
  preparationClock,
} from './run-clock.js'
import type { StoredConversationMessage } from './types.js'

// The time as a run's model reads it (docs/standards/person-settings.md →
// "Time zone"): the clock in the run's zone, every message stamped in it, and
// nothing of either in the cached anchor.

const TUESDAY = new Date('2026-12-08T13:38:26.789Z')

test('the clock names the zone, its offset and the exact instant', () => {
  assert.equal(describeInstant(TUESDAY, 'Europe/Prague'),
    'Tuesday 8 December 2026, 14:38 CET (Europe/Prague, UTC+1); exactly 2026-12-08T13:38:26.789Z')
  assert.equal(describeInstant(TUESDAY, 'America/New_York'),
    'Tuesday 8 December 2026, 08:38 EST (America/New_York, UTC-5); exactly 2026-12-08T13:38:26.789Z')
  // A zone with no letter abbreviation is named by its place and offset alone.
  assert.equal(describeInstant(TUESDAY, 'Asia/Kolkata'),
    'Tuesday 8 December 2026, 19:08 (Asia/Kolkata, UTC+5:30); exactly 2026-12-08T13:38:26.789Z')
  assert.equal(describeInstant(TUESDAY, 'UTC'), 'Tuesday 8 December 2026, 13:38 UTC; exactly 2026-12-08T13:38:26.789Z')
  // The local date can be a day ahead of UTC's.
  assert.match(describeInstant(TUESDAY, 'Pacific/Kiritimati'), /^Wednesday 9 December 2026, 03:38/)
  const preparation = preparationClock(TUESDAY, 'Europe/Prague')
  assert.match(preparation, /at run preparation\. Times in this conversation are Europe\/Prague time\. /)
  assert.match(preparation, /Resolve relative and wall-clock times in Europe\/Prague unless/)
})

test('a message stamp is the message’s own time in the zone, never the clock', (t) => {
  const written = new Date('2026-12-08T13:38:59.000Z')
  assert.equal(messageStamp(written, 'Europe/Prague'), 'Tue 2026-12-08 14:38 CET')
  assert.equal(messageStamp(written, 'UTC'), 'Tue 2026-12-08 13:38 UTC')
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 5, 1) })
  assert.equal(messageStamp(written, 'Europe/Prague'), 'Tue 2026-12-08 14:38 CET')
  t.mock.timers.reset()
})

test('the zone changes the clock and the stamps but never the anchor or its cache key', () => {
  const conversation: StoredConversationMessage[] = [{ content: 'Book it for 3 pm.', role: 'user',
    threadLabel: `[#a3f9c1 ${messageStamp(TUESDAY, 'Europe/Prague')}]` }]
  const prague = buildModelPrompt(conversation, makeContext('Aria'), 'Book it for 3 pm.', null,
    { now: TUESDAY, timeZone: 'Europe/Prague' })
  const utc = buildModelPrompt(conversation, makeContext('Aria'), 'Book it for 3 pm.', null, { now: TUESDAY })
  const later = buildModelPrompt(conversation, makeContext('Aria'), 'Book it for 3 pm.', null,
    { now: new Date(TUESDAY.getTime() + 60 * 60_000), timeZone: 'Europe/Prague' })
  assert.deepEqual(prague[0], utc[0])
  assert.equal(buildPromptCacheKey('m', prague, undefined), buildPromptCacheKey('m', utc, undefined))
  assert.doesNotMatch(prague[0]?.content ?? '', /Europe\/Prague|2026-12-08/)
  const clock = prague.find((message) => message.content?.startsWith('Current date and time:'))
  assert.equal(clock?.role, 'system')
  assert.match(clock?.content ?? '', /Tuesday 8 December 2026, 14:38 CET \(Europe\/Prague, UTC\+1\)/)
  // The conversation reads byte for byte the same an hour later: only the clock moved.
  const turn = (messages: typeof prague) => messages.find((message) => message.content?.includes('Book it'))
  assert.equal(turn(later)?.content, turn(prague)?.content)
  assert.equal(turn(prague)?.content, '[#a3f9c1 Tue 2026-12-08 14:38 CET] Book it for 3 pm.')
  const clockIndex = prague.indexOf(clock!)
  assert.ok(clockIndex > prague.indexOf(turn(prague)!) || prague.at(-1) === turn(prague),
    'the clock rides behind the conversation, before the request it is about')
})

test('an appended prompt is labelled in the run zone', () => {
  const messages = buildModelPrompt([], makeContext('Aria'), 'What day is it?', null, {
    now: TUESDAY, timeZone: 'Europe/Prague',
    trigger: { id: 'c0ffee11-0000-4000-8000-000000000003', rootMessageId: null, createdAt: TUESDAY },
  })
  assert.equal(messages.at(-1)?.content, '[#c0ffee Tue 2026-12-08 14:38 CET] What day is it?')
})

test('a working run is told the time again after a gap, as a turn appended at the end', () => {
  const clock = createRoundClock('Europe/Prague', TUESDAY)
  assert.equal(clock(new Date(TUESDAY.getTime() + CLOCK_REFRESH_MS - 1)), null, 'not before the gap')
  const turn = clock(new Date(TUESDAY.getTime() + CLOCK_REFRESH_MS))
  assert.equal(turn?.role, 'system')
  assert.equal(providerInputAdapterOf(turn!), 'loop_instruction')
  assert.equal(turn?.content, 'Current date and time: Tuesday 8 December 2026, 14:43 CET (Europe/Prague, UTC+1); '
    + 'exactly 2026-12-08T13:43:26.789Z.')
  assert.equal(clock(new Date(TUESDAY.getTime() + CLOCK_REFRESH_MS + 60_000)), null, 'measured from the last one told')
  // A run resumed from its checkpoint is told at its first round.
  assert.ok(createRoundClock('UTC', null)(TUESDAY))
})

test('a run keeps its person’s zone, else its team’s default, else the organisation’s, else UTC', async () => {
  const rows: Array<{ scope: string; teamId?: string; userId?: string; value: unknown }> = []
  const prisma = { scopedSetting: { findMany: async ({ where }: { where: {
    OR: Array<{ scope: string; teamId?: string; userId?: { in: string[] } }> } }) => rows
    .filter((row) => where.OR.some((level) => level.scope === row.scope
      && (level.teamId === undefined || level.teamId === row.teamId)
      && (level.userId === undefined || level.userId.in.includes(row.userId ?? ''))))
    .map((row) => ({ scope: row.scope, userId: row.userId ?? null, value: row.value, locked: false,
      updatedAt: new Date(0), key: TIME_ZONE_SETTING_KEY })) } } as never
  const asPerson = { actor: { actorType: 'user', actorId: 'person' } } as never
  const asAgent = { actor: { actorType: 'agent', actorId: 'agent' } } as never
  const zone = (actorContext: never) => loadRunTimeZone(prisma, { actorContext, organizationId: 'org', teamId: 'team' })
  assert.equal(await zone(asPerson), 'UTC')
  rows.push({ scope: 'organization', value: { timeZone: 'Europe/London' } })
  assert.equal(await zone(asAgent), 'Europe/London')
  rows.push({ scope: 'team', teamId: 'team', value: { timeZone: 'Europe/Prague' } })
  assert.equal(await zone(asAgent), 'Europe/Prague', 'a run nobody is in keeps its team’s default')
  assert.equal(await zone(asPerson), 'Europe/Prague', 'so does a person with no zone of their own')
  rows.push({ scope: 'user', userId: 'person', value: { timeZone: 'America/New_York', followsDevice: true } })
  assert.equal(await zone(asPerson), 'America/New_York')
  assert.equal(await zone(asAgent), 'Europe/Prague')
})
