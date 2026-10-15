import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'

import { catalogText } from './support/localization-assertions.js'
import {
  STANDING_ACCESS_STATE,
  standingAccessEndCopy,
  standingAccessHolderLine,
  standingAccessStateLine,
  standingAccessTicketsLine,
} from '../src/components/features/executors/executor-standing-access-presentation.js'

const translate = (key: string, values?: Record<string, string | number>): string => {
  const count = values?.count
  const pluralKey = key === 'standing.tickets' && typeof count === 'number'
    ? `${key}_${count === 1 ? 'one' : 'other'}`
    : key
  return Object.entries(values ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
    catalogText('executors', pluralKey),
  )
}

const trigger = { id: '11111111-0000-4000-8000-000000000001', name: 'Pick up tickets' }
await initializeLocalization()

test('canonical standing-policy names stay exact and null uses neutral presentation', () => {
  for (const authorName of ['Žofie Černá 🍵', '李明', null]) {
    const author = authorName ?? 'Unknown user'
    assert.equal(standingAccessStateLine({ authorName, status: 'preparing', suspendedReason: null }, translate),
      `Nothing runs here until ${author} confirms it.`)
    assert.match(standingAccessStateLine({ authorName, status: 'suspended', suspendedReason: null }, translate)!,
      new RegExp(`${author} confirms again`))
    assert.ok(standingAccessEndCopy({ authorName, trigger }, translate).body.includes(`${author} must set up access`))
  }
})

test('standing-access status codes resolve through localized catalog labels', () => {
  assert.equal(translate(STANDING_ACCESS_STATE.live.key), 'Live')
  assert.equal(translate(STANDING_ACCESS_STATE.suspended.key), 'Suspended')
  assert.equal(translate(STANDING_ACCESS_STATE.preparing.key), 'Awaiting confirmation')
  assert.equal(translate(STANDING_ACCESS_STATE.ended.key), 'Ended')
})

test('a suspended row says why and that its author must confirm again', () => {
  assert.equal(
    standingAccessStateLine({ authorName: 'Ondrej', status: 'suspended', suspendedReason: 'trigger_changed' }, translate),
    'The trigger was edited, so it waits until Ondrej confirms again.',
  )
  assert.equal(
    standingAccessStateLine({ authorName: 'Ondrej', status: 'suspended', suspendedReason: 'descriptor_changed' }, translate),
    'The reviewed setup of one of its machines changed, so it waits until Ondrej confirms again.',
  )
  assert.equal(
    standingAccessStateLine({ authorName: 'Ondrej', status: 'suspended', suspendedReason: null }, translate),
    'Something it relies on changed, so it waits until Ondrej confirms again.',
  )
})

test('a card still out says nothing runs until it is confirmed; a live row needs no line', () => {
  assert.equal(
    standingAccessStateLine({ authorName: 'Alex', status: 'preparing', suspendedReason: null }, translate),
    'Nothing runs here until Alex confirms it.',
  )
  assert.equal(standingAccessStateLine({ authorName: 'Alex', status: 'live', suspendedReason: null }, translate), null)
})

test('the ticket count uses locale-aware plural forms', () => {
  assert.equal(standingAccessTicketsLine(0, translate), '0 tickets working here')
  assert.equal(standingAccessTicketsLine(1, translate), '1 ticket working here')
  assert.equal(standingAccessTicketsLine(2, translate), '2 tickets working here')
})

test('End says what it cancels and who has to set it up again', () => {
  const copy = standingAccessEndCopy({ authorName: 'Ondrej', trigger }, translate)
  assert.equal(copy.title, 'End standing access for “Pick up tickets”?')
  assert.equal(copy.confirmLabel, 'End standing access')
  assert.match(copy.body, /^Ending this access cancels tickets that are working or waiting/)
  assert.match(copy.body, /closes their coding sessions on these machines\./)
  assert.match(copy.body, /Ondrej must set up access for/)
  assert.equal(standingAccessEndCopy({ authorName: 'Ondrej', trigger: null }, translate).title,
    'End standing access for a deleted trigger?')
})

test('the ticket holding the machine says whether it works on it or waits for it (T5)', () => {
  const holder = {
    projectId: '11111111-0000-4000-8000-000000000002', status: 'active' as const,
    taskId: '11111111-0000-4000-8000-000000000003', title: 'NES-1 Fix it',
  }
  assert.equal(standingAccessHolderLine(holder, translate), 'holds this machine, working')
  assert.equal(standingAccessHolderLine({ ...holder, status: 'waiting_machine' }, translate),
    'holds this machine, paused until it reconnects')
  assert.equal(translate('standing.unreadableHolder'), 'A ticket you cannot open')
})
