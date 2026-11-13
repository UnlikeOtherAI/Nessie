import assert from 'node:assert/strict'
import test from 'node:test'
import {
  reviveSessionComposerDraft, sessionComposerDraftIsEmpty, sessionComposerIdentity,
} from '../src/facades/executors/t3-session/composer-draft'

const id = 'b68d4500-7725-46eb-84ba-a7dd19223093'

test('session drafts distinguish computers and opaque identities without delimiter collisions', () => {
  const identities = [
    ['computer:a', 'b'], ['computer', 'a:b'], ['computer', 'mcp:vlákno/一%2F'], ['other', 'mcp:vlákno/一%2F'],
  ]
  const keys = identities.map(([computer, session]) => sessionComposerIdentity(computer!, session!))
  assert.equal(new Set(keys).size, identities.length)
  for (const [index, key] of keys.entries()) assert.deepEqual(JSON.parse(key), identities[index])
})

test('a native uncertain send retains the exact id, message and mode after storage', () => {
  for (const kind of ['managed', 'queue', 'push'] as const) {
    for (const text of ['Oprav prosím návrat zpět.', 'plz fix teh back btn', 'Corrige le retour, merci.']) {
      const draft = { text, attempt: { body: { id, kind, message: text }, received: false } }
      assert.deepEqual(reviveSessionComposerDraft(JSON.parse(JSON.stringify(draft))), draft)
      assert.deepEqual(reviveSessionComposerDraft({ ...draft, attempt: { ...draft.attempt, received: true } }),
        { ...draft, attempt: { ...draft.attempt, received: true } })
    }
  }
})

test('interrupt recovery keeps the unsent message separate from the interrupt payload', () => {
  const draft = { text: 'Still editing this', attempt: { body: { id, kind: 'interrupt' }, received: true } }
  assert.deepEqual(reviveSessionComposerDraft(draft), draft)
  assert.equal(sessionComposerDraftIsEmpty({ text: '', attempt: { body: { id, kind: 'interrupt' }, received: false } }), false)
})

test('request answers and malformed persisted operations never become composer retries', () => {
  for (const body of [
    { id, kind: 'answer', answer: { requestId: 'approval', decision: 'decline' } },
    { id, kind: 'answer', answer: { requestId: 'secret', secret: 'synthetic private value' } },
    { id, kind: 'managed', message: 'Hello', extra: 'unclassified' },
    { id: 'mcp:original-t3-command', kind: 'managed', message: 'Hello' },
    { id, kind: 'queue', message: '' },
  ]) assert.equal(reviveSessionComposerDraft({ text: '', attempt: { body, received: false } }), null)
  assert.equal(reviveSessionComposerDraft({ text: 'x'.repeat(32_001) }), null)
  assert.equal(reviveSessionComposerDraft({ text: '', attempt: { body: { id, kind: 'interrupt' }, received: 'yes' } }), null)
})

test('empty drafts do not keep storage rows', () => {
  assert.equal(reviveSessionComposerDraft({ text: '' }), null)
  assert.equal(sessionComposerDraftIsEmpty({ text: '' }), true)
})
