import assert from 'node:assert/strict'
import test from 'node:test'

import { toSpreadsheetActor } from '../src/spreadsheet/deps.js'

test('spreadsheet actor projection leaves an unavailable human name null', () => {
  const actor = toSpreadsheetActor({
    type: 'user',
    id: 'uoa-subject:human-1',
    displayName: null,
  })
  assert.equal(actor.type, 'user')
  assert.equal(actor.id, 'uoa-subject:human-1')
  assert.equal(actor.displayName, null)
})

test('spreadsheet actor metadata keeps product-owned agent names', () => {
  const actor = toSpreadsheetActor({
    type: 'agent',
    id: 'agent-1',
    displayName: 'Research Agent',
  })
  assert.equal(actor.type, 'agent')
  assert.equal(actor.id, 'agent-1')
  assert.equal(actor.displayName, 'Research Agent')
})
