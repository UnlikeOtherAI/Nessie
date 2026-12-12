import assert from 'node:assert/strict'
import test from 'node:test'
import { canShareKnowledgePageWithPerson } from '../src/access.js'

test('only the owner of My Documents may grant a new page audience', () => {
  const owner = { actorType: 'user', actorId: 'owner' }
  const personal = { userId: owner.actorId, metadata: { personal: true } }
  assert.equal(canShareKnowledgePageWithPerson(personal, owner), true)
  assert.equal(canShareKnowledgePageWithPerson(personal, { ...owner, actorId: 'administrator' }), false)
  assert.equal(canShareKnowledgePageWithPerson(personal, { ...owner, actorType: 'agent' }), false)
  assert.equal(canShareKnowledgePageWithPerson({ ...personal, metadata: null }, owner), false)
})
