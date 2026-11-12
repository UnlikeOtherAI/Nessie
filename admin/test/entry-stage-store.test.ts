import assert from 'node:assert/strict'
import test from 'node:test'

import { createEntryStageStore } from '../src/layouts/entry/entry-stage-store.js'

const DESIGN = { name: 'Design', imageUrl: 'https://images.example/design.png' }
const SALES = { name: 'Sales', imageUrl: null }

test('the stage is up while any wait holds it, and comes down only with the last one', () => {
  const store = createEntryStageStore()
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

test('the team only ever becomes better known while the stage is up', () => {
  const store = createEntryStageStore()
  const switcher = store.hold({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  // The appearance boundary and the shell wait without knowing the team.
  const appearance = store.hold()
  const shell = store.hold({ identity: null })
  switcher.release()
  assert.deepEqual(store.getSnapshot().identity, DESIGN, 'an unnamed wait keeps the name another wait supplied')
  appearance.release()
  shell.release()
  assert.deepEqual(store.getSnapshot().identity, DESIGN, 'the name stays through the fade')
  store.settle()
  assert.equal(store.getSnapshot().identity, null, 'the next wait starts without the last one\'s name')
})

test('a wait that names a team replaces an earlier name, and a later one wins', () => {
  const store = createEntryStageStore()
  const first = store.hold({ identity: SALES })
  const second = store.hold({ identity: DESIGN })
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  first.update({ identity: SALES })
  assert.deepEqual(store.getSnapshot().identity, DESIGN, 'registration order decides, not the last update')
  second.update({ identity: null })
  assert.deepEqual(store.getSnapshot().identity, SALES, 'an older wait that still names a team is used')
})

test('the team an address opens names every wait that does not name one', () => {
  const store = createEntryStageStore()
  store.nameAddress(DESIGN)
  const session = store.hold()
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
  // A switch away from this address names the team that was picked.
  const switcher = store.hold({ identity: SALES })
  assert.deepEqual(store.getSnapshot().identity, SALES)
  switcher.release()
  session.release()
  store.settle()
  assert.deepEqual(store.getSnapshot().identity, DESIGN, 'the address outlives a wait\'s own name')
  store.nameAddress(null)
  assert.equal(store.getSnapshot().identity, null, 'signing out forgets the address\'s team')
})

test('settling a stage that is still held changes nothing', () => {
  const store = createEntryStageStore()
  store.hold({ identity: DESIGN })
  store.settle()
  assert.deepEqual(store.getSnapshot().identity, DESIGN)
})

test('only the newest wait that offers a way out supplies it', () => {
  const store = createEntryStageStore()
  const gate = store.hold({ actions: 'sign in' })
  assert.equal(store.getSnapshot().actions, 'sign in')
  const arriving = store.hold()
  assert.equal(store.getSnapshot().actions, 'sign in')
  gate.release()
  assert.equal(store.getSnapshot().actions, null, 'a way out leaves with the wait that offered it')
  arriving.release()
})

test('a departure holds the stage, names its team and marks the document as leaving', () => {
  const store = createEntryStageStore()
  const changes: boolean[] = []
  store.subscribe(() => changes.push(store.getSnapshot().departing))
  store.depart(DESIGN)
  assert.deepEqual(store.getSnapshot(), { held: true, departing: true, actions: null, identity: DESIGN })
  // Everything beneath lets go as the document leaves; the stage stays.
  store.hold().release()
  assert.equal(store.getSnapshot().held, true)
  // The browser's page cache brought the document back.
  store.arrive()
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: false, departing: false })
  assert.deepEqual(changes, [true, false])
  store.arrive()
  assert.deepEqual(changes, [true, false], 'arriving twice publishes once')
  store.dispose()
})

test('a departure without a named team keeps the name the stage already has', () => {
  const store = createEntryStageStore()
  const switcher = store.hold({ identity: SALES })
  store.depart()
  switcher.release()
  assert.deepEqual(store.getSnapshot().identity, SALES)
  store.dispose()
})

test('a departure that names its team wins over a wait that is still holding, until the page comes back', () => {
  const store = createEntryStageStore()
  store.nameAddress(DESIGN)
  store.hold({ identity: DESIGN })
  store.depart(SALES)
  assert.deepEqual(store.getSnapshot().identity, SALES, 'the card names where the document is going')
  store.arrive()
  assert.deepEqual(store.getSnapshot().identity, DESIGN, 'a page that came back is this address again')
  store.dispose()
})

test('a departure that never happens lets go by itself', async () => {
  const store = createEntryStageStore({ releaseMs: 10 })
  store.depart()
  assert.equal(store.getSnapshot().departing, true)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual({ held: store.getSnapshot().held, departing: store.getSnapshot().departing },
    { held: false, departing: false })
  store.dispose()
})

test('subscribers hear only real changes, and the snapshot is stable between them', () => {
  const store = createEntryStageStore()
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
