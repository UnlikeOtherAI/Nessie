import assert from 'node:assert/strict'
import test from 'node:test'
import { PushInbox } from './push-inbox'

test('a hosted Compose draft withholds notification navigation until dismissal', () => {
  const inbox = new PushInbox()
  inbox.hold(true)
  assert.equal(inbox.receive('/threads'), null)
  assert.equal(inbox.receive('/alerts'), null)
  assert.equal(inbox.replay(), null)
  assert.equal(inbox.acknowledge('/alerts'), false)
  assert.equal(inbox.hold(false), '/alerts')
  assert.equal(inbox.hold(false), null)
  assert.equal(inbox.acknowledge('/threads'), false)
  assert.equal(inbox.replay(), '/alerts')
  assert.equal(inbox.acknowledge('/alerts'), true)
  assert.equal(inbox.replay(), null)
})

test('a delayed acknowledgement cannot clear a newer tap, even on the same route', () => {
  const inbox = new PushInbox()
  assert.equal(inbox.receive('/alerts'), '/alerts')
  inbox.hold(true)
  assert.equal(inbox.replay(), null)
  assert.equal(inbox.receive('/alerts'), null)
  assert.equal(inbox.acknowledge('/alerts'), false)
  assert.equal(inbox.hold(false), '/alerts')
})
