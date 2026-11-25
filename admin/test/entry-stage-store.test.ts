import assert from 'node:assert/strict'
import test from 'node:test'

import { createEntryStageStore } from '../src/lib/entry-stage-store.js'

const DESIGN = { name: 'Design', imageUrl: 'https://images.example/design.png' }
const SALES = { name: 'Sales', imageUrl: null }
const newStore = () => createEntryStageStore<string>()

test('the stage is up while any wait holds it, and comes down only with the last one', () => {
  const store = newStore()
  assert.equal(store.getSnapshot().held, false)
  const host = store.hold()
  const appearance = store.hold()
  assert.equal(store.getSnapshot().held, true)
  host.release()
  assert.equal(store.getSnapshot().held, true, 'one gate handing over to the next never lowers the stage')
  appearance.release()
  assert.equal(store.getSnapshot().held, false)
  appearance.release()
  appearance.update({ identity: DESIGN })
  assert.equal(store.getSnapshot().held, false, 'a released wait cannot raise the stage again')
  assert.equal(store.getSnapshot().identity, null)
})

test('the first wait to name a team names it until the stage has come down', () => {
  const store = newStore()
  // A team picked in the switcher.
  const switcher = store.hold({ identity: SALES })
  assert.deepEqual(store.getSnapshot().identity, SALES)
  // The switched session no longer matches this address, so the address's own
  // gate waits too. It must not put the team being left on the card.
  const gate = store.hold({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, SALES)
  gate.update({ identity: DESIGN })
  switcher.release()
  assert.deepEqual(store.getSnapshot().identity, SALES, 'the name outlives the wait that supplied it')
  gate.release()
  assert.deepEqual(store.getSnapshot().identity, SALES, 'and stays through the grace')
  const fading = store.getSnapshot()
  store.settle()
  assert.equal(store.getSnapshot(), fading, 'the card fades saying what it said')
  // A wait that begins while it fades is a new one, and starts unnamed.
  const next = store.hold()
  assert.equal(store.getSnapshot().identity, null)
  next.update({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
})

test('an organisation named until its team is known gives way to the team, and to nothing else', () => {
  const ACME = { name: 'Acme', imageUrl: 'https://images.example/acme.png' }
  const store = newStore()
  // A sign-in finishing on a team's address: the address names the organisation.
  const appearance = store.hold({ identity: ACME, provisional: true })
  assert.deepEqual(store.getSnapshot().identity, ACME)
  const other = store.hold({ identity: { name: 'Globex', imageUrl: null }, provisional: true })
  assert.deepEqual(store.getSnapshot().identity, ACME, 'another provisional name does not replace the first')
  // The exchange answered: the same wait now knows the team.
  appearance.update({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  // The team's gate takes over, and a team is never replaced.
  const gate = store.hold({ identity: SALES })
  appearance.release()
  other.release()
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  gate.release()
  store.settle()
  const next = store.hold({ identity: ACME, provisional: true })
  assert.deepEqual(store.getSnapshot().identity, ACME, 'a new wait starts with nothing named')
  next.release()
})

test('a wait that learns its team after it began can still name it', () => {
  const store = newStore()
  const shell = store.hold({ identity: null })
  store.hold()
  assert.equal(store.getSnapshot().identity, null)
  shell.update({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
})

test('the status is put into words once a wait has words for it, and then stays', () => {
  const store = newStore()
  // The host lookup and the appearance boundary know nothing about the visitor.
  const lookup = store.hold({ wordless: true })
  assert.equal(store.getSnapshot().worded, false, 'a signed-out visitor is not told a team is opening')
  const gate = store.hold({ identity: DESIGN })
  assert.equal(store.getSnapshot().worded, true)
  gate.release()
  assert.equal(store.getSnapshot().worded, true, 'a wordless wait takes nothing away')
  lookup.release()
  store.settle()
  store.hold({ wordless: true })
  assert.equal(store.getSnapshot().worded, false, 'the next wait has to find its own words')
})

test('a stage that is still held, or leaving, does not settle', () => {
  const store = newStore()
  const picked = store.hold({ identity: DESIGN })
  // A grace that ran out just as the next gate took the wait up.
  store.settle()
  store.hold({ identity: SALES, wordless: true })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  assert.equal(store.getSnapshot().worded, true)

  const leaving = newStore()
  const row = leaving.hold({ identity: SALES })
  leaving.depart(() => undefined)
  row.release()
  leaving.settle()
  leaving.hold({ identity: DESIGN })
  assert.deepEqual(leaving.getSnapshot().identity, SALES, 'a departure keeps the team it is leaving for')
  picked.release()
})

test('only the newest wait that offers a way out supplies it', () => {
  const store = newStore()
  const gate = store.hold({ actions: 'sign in' })
  assert.equal(store.getSnapshot().actions, 'sign in')
  const arriving = store.hold()
  assert.equal(store.getSnapshot().actions, 'sign in')
  gate.release()
  assert.equal(store.getSnapshot().actions, null, 'a way out leaves with the wait that offered it')
  arriving.release()
})

test('a departure holds the stage and marks the document as leaving, keeping what the card says', () => {
  const store = newStore()
  const changes: boolean[] = []
  store.subscribe(() => changes.push(store.getSnapshot().departing))
  const switcher = store.hold({ identity: SALES })
  changes.length = 0
  let left = 0
  store.depart(() => { left += 1 })
  assert.equal(left, 1, 'the document is sent on its way once the stage holds')
  assert.deepEqual(store.getSnapshot(), {
    held: true, departing: true, worded: true, hasDeadline: false, actions: null, identity: SALES,
  })
  // Everything beneath lets go as the document leaves; the stage stays.
  switcher.release()
  assert.equal(store.getSnapshot().held, true)
  assert.deepEqual(store.getSnapshot().identity, SALES)
  // The browser has not gone: the way out is to leave again.
  store.retry()
  assert.equal(left, 2)
  // The browser's page cache brought the document back.
  store.arrive()
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: false, departing: false })
  assert.deepEqual(changes, [true, false])
  store.arrive()
  assert.deepEqual(changes, [true, false], 'arriving twice publishes once')
  store.retry()
  assert.equal(left, 2, 'a document that came back is not sent away again')
})

test('a departure the browser never makes is not let go on a clock', async () => {
  const store = newStore()
  // The sign-in callback: its code is spent, so this wait can never end by itself.
  store.hold()
  let left = 0
  store.depart(() => { left += 1 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: true, departing: true })
  // A second decision to leave replaces the first, and is what a retry repeats.
  let elsewhere = 0
  store.depart(() => { elsewhere += 1 })
  store.retry()
  assert.deepEqual([left, elsewhere], [1, 2])
})

test('subscribers hear only real changes, and the snapshot is stable between them', () => {
  const store = newStore()
  let notified = 0
  const unsubscribe = store.subscribe(() => { notified += 1 })
  const wait = store.hold({ identity: DESIGN })
  const before = store.getSnapshot()
  wait.update({ identity: { ...DESIGN } })
  assert.equal(store.getSnapshot(), before, 'the same team under a new object is not a change')
  assert.equal(notified, 1)
  unsubscribe()
  wait.release()
  assert.equal(notified, 1)
})
