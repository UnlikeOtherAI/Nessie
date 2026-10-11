import assert from 'node:assert/strict'
import test from 'node:test'

import type { InfiniteData } from '@tanstack/react-query'
import type { CommsConversationListResponse, CommsConversationSummary } from '@nessie/schemas'

import { commsInboxCriteria, commsInboxListFilters, commsInboxPath } from '../src/components/features/comms/inbox-criteria.js'
import { queueDateLabel, unreadBadgeLabel } from '../src/components/features/comms/inbox-format.js'
import { LIFECYCLE_STAGE_TONES, lifecycleStageTone } from '../src/components/features/comms/lifecycle-stage.js'
import { withConversationUnread } from '../src/facades/comms/unread.js'

/** An Inbox row's time, unread count and stage (docs/plans/2026-09-28-comms/inbox.md §2). */

// Local wall-clock dates: a row's day is the reader's own, as the label reads it.
const now = new Date(2026, 9, 11, 14, 30) // Sunday 11 October 2026, 14:30
const at = (month: number, day: number, hour = 9, minute = 15, year = 2026) =>
  new Date(year, month, day, hour, minute).toISOString()

// ICU puts a narrow no-break space before AM; a person reads a space.
const plain = (value: string) => value.replace(/\s/gu, ' ')

test('a row prints its time as Respond.io does: the clock, Yesterday, the weekday, then a date', () => {
  assert.equal(plain(queueDateLabel(at(9, 11, 0, 5), 'en-US', now)), '12:05 AM', 'earlier today is the clock')
  assert.equal(queueDateLabel(at(9, 11, 9, 15), 'en-GB', now), '09:15')
  assert.equal(queueDateLabel(at(9, 10, 23, 59), 'en-US', now), 'Yesterday', 'capitalised as a label')
  assert.equal(queueDateLabel(at(9, 10), 'cs', now), 'Včera', 'in the reader’s language')
  assert.equal(queueDateLabel(at(9, 9), 'en-US', now), 'Friday', 'within the week, its weekday')
  assert.equal(queueDateLabel(at(9, 5), 'en-US', now), 'Monday', 'six days back is still the week')
  assert.equal(queueDateLabel(at(9, 4), 'en-GB', now), '4 Oct', 'a week back is a date')
  assert.equal(queueDateLabel(at(11, 30, 9, 0, 2025), 'en-GB', now), '30 Dec 2025', 'another year says so')
  assert.equal(queueDateLabel(null, 'en-GB', now), '', 'no message, no time')
  const newYear = new Date(2027, 0, 1, 8, 0)
  assert.equal(queueDateLabel(at(11, 31, 22, 0), 'en-US', newYear), 'Yesterday', 'yesterday crosses a year end')
})

test('an unread badge counts to 99 and then says 99+', () => {
  assert.equal(unreadBadgeLabel(1), '1')
  assert.equal(unreadBadgeLabel(99), '99')
  assert.equal(unreadBadgeLabel(100), '99+')
})

test('a stage keeps one tone wherever it is drawn, decided by its key alone', () => {
  assert.equal(lifecycleStageTone('customer'), 'success')
  assert.equal(lifecycleStageTone('Customer'), 'success', 'a key’s case is not another stage')
  assert.equal(lifecycleStageTone('lead'), 'info')
  assert.equal(lifecycleStageTone('other'), 'neutral')
  assert.equal(lifecycleStageTone('constructor'), lifecycleStageTone('constructor'), 'no inherited key is a stage')
  const own = ['New trial', 'Onboarding', 'opt_3f9a', 'salesqualifiedlead', 'evangelist', 'constructor']
  for (const key of own) {
    const tone = lifecycleStageTone(key)
    assert.equal(lifecycleStageTone(key), tone, `${key} is stable`)
    assert.ok(LIFECYCLE_STAGE_TONES.includes(tone))
    assert.notEqual(tone, 'neutral', 'a team’s own stage is never the grey of a finished one')
  }
  assert.ok(new Set(own.map(lifecycleStageTone)).size > 1, 'stages read apart from each other')
})

test('a stage is an Inbox criterion with its own address', () => {
  const criteria = commsInboxCriteria('view=all&stage=customer')
  assert.deepEqual(criteria, { view: 'all', stage: 'customer' })
  assert.deepEqual(commsInboxListFilters(criteria, 'newest'),
    { view: 'all', sort: 'newest', state: 'open', stage: 'customer' }, 'the open queue in that stage')
  assert.equal(commsInboxPath({ view: 'all', stage: 'customer' }), '/comms/inbox?view=all&stage=customer')
})

const row = (id: string, unreadCount: number) => ({ id, unreadCount }) as CommsConversationSummary
const list = (...pages: CommsConversationSummary[][]): InfiniteData<CommsConversationListResponse> => ({
  pageParams: pages.map(() => undefined),
  pages: pages.map((conversations) => ({ conversations })),
})

test('opening a conversation clears its row in every cached list at once', () => {
  const cached = list([row('a', 3), row('b', 1)], [row('c', 2)])
  const cleared = withConversationUnread(cached, 'c', 0)
  assert.deepEqual(cleared?.pages.map((page) => page.conversations.map((entry) => entry.unreadCount)), [[3, 1], [0]])
  assert.equal(withConversationUnread(cached, 'z', 0), cached, 'a list without the row is left as it was')
  assert.equal(withConversationUnread(cleared, 'c', 0), cleared, 'and so is one that already says it')
  assert.equal(withConversationUnread(undefined, 'c', 0), undefined)
})
