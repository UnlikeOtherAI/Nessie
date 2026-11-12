import assert from 'node:assert/strict'
import test from 'node:test'

import { createEntryStageStore } from '../src/lib/entry-stage-store.js'

const DESIGN = { name: 'Design', imageUrl: 'https://images.example/design.png' }
const SALES = { name: 'Sales', imageUrl: null }
const newStore = (options?: { releaseMs?: number }) => createEntryStageStore<string>(options)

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
  assert.deepEqual(store.getSnapshot().identity, SALES, 'and stays through the fade')
  store.settle()
  assert.equal(store.getSnapshot().identity, null)
  // The next wait in the same document starts unnamed.
  store.hold({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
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
  assert.equal(store.getSnapshot().worded, false)
})

test('settling a stage that is still held changes nothing', () => {
  const store = newStore()
  store.hold({ identity: DESIGN })
  store.settle()
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  assert.equal(store.getSnapshot().worded, true)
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
  store.depart()
  assert.deepEqual(store.getSnapshot(), { held: true, departing: true, worded: true, actions: null, identity: SALES })
  // Everything beneath lets go as the document leaves; the stage stays.
  switcher.release()
  assert.equal(store.getSnapshot().held, true)
  assert.deepEqual(store.getSnapshot().identity, SALES)
  // The browser's page cache brought the document back.
  store.arrive()
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: false, departing: false })
  assert.deepEqual(changes, [true, false])
  store.arrive()
  assert.deepEqual(changes, [true, false], 'arriving twice publishes once')
  store.dispose()
})

test('a departure that never happens lets go by itself', async () => {
  const store = newStore({ releaseMs: 10 })
  store.depart()
  assert.equal(store.getSnapshot().departing, true)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: false, departing: false })
  store.dispose()
})

test('disposing stops the departure clock', async () => {
  const store = newStore({ releaseMs: 10 })
  store.depart()
  store.dispose()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(store.getSnapshot().departing, true)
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
