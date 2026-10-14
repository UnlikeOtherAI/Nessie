import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsMessage } from '@nessie/schemas'

import {
  commsInboxCriteria,
  commsInboxListFilters,
  commsInboxPath,
  readInboxState,
} from '../src/components/features/comms/inbox-criteria.js'
import { formatWaitShort } from '../src/components/features/comms/inbox-format.js'
import {
  COMMS_INBOX_SORT_KEY,
  loadInboxSort,
  readInboxSort,
  storeInboxSort,
} from '../src/components/features/comms/inbox-sort.js'
import {
  activeSlashToken,
  replaceSlashToken,
  slashTokenAt,
} from '../src/components/features/comms/slash-token.js'
import {
  buildTimeline,
  timelineDay,
  timelineDayLabel,
} from '../src/components/features/comms/timeline-groups.js'

/** A Map-backed `localStorage` for the length of one test; the suite shares one process. */
const withStorage = (run: (store: Map<string, string>) => void) => {
  const store = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    },
  })
  try {
    run(store)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

test('the Inbox order is remembered in this browser and a first visit waits longest', () => {
  withStorage((store) => {
    assert.equal(loadInboxSort(), 'waiting', 'nothing stored is Waiting longest')
    storeInboxSort('newest')
    assert.equal(store.get(COMMS_INBOX_SORT_KEY), '"newest"', 'stored as JSON under its one key')
    assert.equal(loadInboxSort(), 'newest', 'the choice becomes the default')
    store.set(COMMS_INBOX_SORT_KEY, '"loudest"')
    assert.equal(loadInboxSort(), 'waiting', 'an unknown value falls back')
    store.set(COMMS_INBOX_SORT_KEY, '{not json')
    assert.equal(loadInboxSort(), 'waiting', 'an unreadable value falls back')
  })
  assert.equal(readInboxSort(undefined), 'waiting')
  assert.equal(readInboxSort('oldest'), 'oldest')
  assert.equal(loadInboxSort(), 'waiting', 'a browser that cannot store still has an order')
})

test('no state is the open queue, and every state is the explicit choice', () => {
  assert.equal(readInboxState(undefined), 'open')
  assert.equal(readInboxState('resolved'), 'resolved')
  assert.equal(readInboxState('all'), 'all')
  assert.equal(readInboxState('nonsense'), 'open')
  assert.deepEqual(commsInboxListFilters(commsInboxCriteria('view=mine'), 'waiting'),
    { view: 'mine', sort: 'waiting', state: 'open' }, 'the list the menu count counted')
  assert.deepEqual(commsInboxListFilters(commsInboxCriteria('state=all&endpoint=e1&team=t1'), 'newest'),
    { view: 'all', sort: 'newest', endpointId: 'e1', teamId: 't1' }, 'all states sends none')
  assert.deepEqual(commsInboxListFilters(commsInboxCriteria('view=bogus&state=snoozed&assignee=u1&search=x'), 'oldest'),
    { view: 'all', sort: 'oldest', state: 'snoozed', assignee: 'u1', search: 'x' })
  assert.deepEqual(commsInboxCriteria('view=all&state=open'), { view: 'all' }, 'open is spelled by its absence')
  assert.equal(commsInboxPath({ view: 'assigned', state: 'open', team: 't1' }), '/comms/inbox?view=assigned&team=t1')
  assert.equal(commsInboxPath({ view: 'all', state: 'all' }), '/comms/inbox?view=all&state=all')
})

test('a wait reads in its largest whole unit', () => {
  const now = Date.parse('2026-09-28T12:00:00Z')
  assert.equal(formatWaitShort('2026-09-26T09:00:00Z', now, 'en-GB'), '2d')
  assert.equal(formatWaitShort('2026-09-28T06:30:00Z', now, 'en-GB'), '5h')
  assert.equal(formatWaitShort('2026-09-28T11:48:00Z', now, 'en-GB'), '12m')
  assert.equal(formatWaitShort('2026-09-28T12:05:00Z', now, 'en-GB'), '0m', 'a clock ahead never goes negative')
})

test('only unreplied adds a positive filter without replacing the chosen state or view', () => {
  for (const state of ['all', 'open', 'waiting_on_customer']) {
    const criteria = commsInboxCriteria(`view=mine&state=${state}&endpoint=e1&unreplied=true`)
    const filters = commsInboxListFilters(criteria, 'waiting')
    assert.equal(filters.onlyUnreplied, 'true')
    assert.equal(filters.state, state === 'all' ? undefined : state)
    assert.equal(filters.view, 'mine')
    assert.equal(filters.endpointId, 'e1')
    assert.equal(commsInboxCriteria(commsInboxPath(criteria).split('?')[1]!).unreplied, 'true')
    for (const unreplied of [undefined, 'false']) {
      assert.deepEqual(commsInboxListFilters({ ...criteria, unreplied }, 'waiting'),
        Object.fromEntries(Object.entries(filters).filter(([key]) => key !== 'onlyUnreplied')),
        'off removes the restriction instead of selecting replied conversations')
    }
  }
})

const message = (id: string, occurredAt: string, patch: Partial<CommsMessage> = {}): CommsMessage => ({
  id, streamId: 's1', kind: 'inbound', body: id, occurredAt, authorLabel: 'Casey',
  authorUserId: null, deliveryState: null, replyDisposition: 'needs_reply', ...patch,
})

test('the timeline groups one author\'s run and separates days', () => {
  const staff = { kind: 'outbound' as const, authorUserId: 'u1', authorLabel: 'Sofia', deliveryState: 'sent' as const,
    replyDisposition: null }
  const items = buildTimeline([
    message('a', '2026-09-27T21:50:00Z'),
    message('b', '2026-09-27T21:53:00Z'),
    message('c', '2026-09-27T22:10:00Z'),
    message('d', '2026-09-28T08:00:00Z', staff),
    message('e', '2026-09-28T08:04:59Z', staff),
    message('f', '2026-09-28T08:06:00Z', { ...staff, authorUserId: 'u2', authorLabel: 'Jakub' }),
    message('g', '2026-09-28T08:07:00Z', { ...staff, kind: 'note', authorUserId: 'u2', authorLabel: 'Jakub' }),
    message('h', '2026-09-28T08:08:00Z', { streamId: 's2', authorLabel: 'Casey (WhatsApp)' }),
  ], 'UTC')
  assert.deepEqual(items.map((item) => item.kind === 'day'
    ? item.day : item.messages.map((entry) => entry.id).join('')), [
    '2026-09-27', 'ab', 'c',
    '2026-09-28', 'de', 'f', 'g', 'h',
  ], 'a gap of five minutes, another author, another kind or another stream starts a new group')
  const prague = buildTimeline([message('a', '2026-09-27T21:50:00Z'), message('b', '2026-09-27T22:10:00Z')],
    'Europe/Prague')
  assert.deepEqual(prague.filter((item) => item.kind === 'day').map((item) => item.kind === 'day' && item.day),
    ['2026-09-27', '2026-09-28'], 'midnight in the reader\'s zone splits the day, not UTC\'s')
  assert.equal(timelineDay('2026-09-27T22:10:00Z', 'Europe/Prague'), '2026-09-28')
})

test('a day separator says Today, Yesterday or the date', () => {
  const input = { now: new Date('2026-09-28T10:00:00Z'), locale: 'en-GB', timeZone: 'UTC',
    today: 'Today', yesterday: 'Yesterday' }
  assert.equal(timelineDayLabel('2026-09-28', input), 'Today')
  assert.equal(timelineDayLabel('2026-09-27', input), 'Yesterday')
  assert.equal(timelineDayLabel('2026-09-01', input), '1 Sept')
  assert.equal(timelineDayLabel('2025-12-31', input), '31 Dec 2025')
  assert.equal(timelineDayLabel('2026-02-28', { ...input, now: new Date('2026-03-01T10:00:00Z') }), 'Yesterday',
    'yesterday crosses a month end')
})

test('a slash opens saved replies at the start or after a space, never inside a word', () => {
  assert.deepEqual(slashTokenAt('/lau', 4), { start: 0, end: 4, query: 'lau' }, 'at the start')
  assert.deepEqual(slashTokenAt('Hi Casey,\n/', 11), { start: 10, end: 11, query: '' }, 'after a line break')
  assert.deepEqual(slashTokenAt('Thanks /ship', 12), { start: 7, end: 12, query: 'ship' }, 'after a space')
  assert.deepEqual(slashTokenAt('Thanks /shipping today', 11), { start: 7, end: 16, query: 'shi' },
    'the token runs to the end of its word')
  assert.equal(slashTokenAt('and/or', 6), null, 'mid-word')
  assert.equal(slashTokenAt('see https://example.com/a', 25), null, 'inside a link')
  assert.equal(slashTokenAt('/launch update', 14), null, 'a space ends the token')
  assert.equal(slashTokenAt('no slash', 8), null)
  assert.equal(activeSlashToken('/lau', 4, 0), null, 'Escape dismisses this slash and leaves it in the text')
  assert.equal(activeSlashToken('/laun', 5, 0), null, 'typing on keeps it dismissed')
  assert.deepEqual(activeSlashToken('/lau /x', 7, 0), { start: 5, end: 7, query: 'x' }, 'a new slash opens again')
  assert.deepEqual(replaceSlashToken('Hi /lau there', { start: 3, end: 7, query: 'lau' }, 'We ship Monday.'),
    { text: 'Hi We ship Monday. there', caret: 18 })
})
