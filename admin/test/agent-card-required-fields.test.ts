import assert from 'node:assert/strict'
import test from 'node:test'
import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { missingAgentCardFields, refusedAgentCardFields } from '../src/components/features/channels/agent-card-field-validation'

const blocks: PresentedAgentCardBlock[] = [
  { type: 'input', key: 'hotel', label: 'Hotel name', input: 'text', required: true },
  { type: 'input', key: 'loads', label: 'Loads', input: 'number', required: true },
  { type: 'input', key: 'pickup', label: 'Pickup', input: 'checkbox', required: true },
  { type: 'input', key: 'notes', label: 'Notes', input: 'textarea' },
  { type: 'secret', key: 'token', label: 'API key', delivery: 'store', destinationLabel: 'Secrets' },
] as PresentedAgentCardBlock[]

test('a submitting card identifies each missing field in display order, preserving zero and false', () => {
  assert.deepEqual(missingAgentCardFields(blocks, {}, {}, true, false), ['hotel', 'loads', 'pickup', 'token'])
  assert.deepEqual(missingAgentCardFields(blocks, { hotel: 'Hotel', loads: 0, pickup: false }, { token: 'demo' }, true, false), [])
  assert.deepEqual(missingAgentCardFields(blocks, { hotel: 'Hotel', loads: '', pickup: false }, { token: ' ' }, true, false), ['loads', 'token'])
})

test('Cancel needs no values; a collecting doorway may accept partial input and never requires secrets', () => {
  assert.deepEqual(missingAgentCardFields(blocks, {}, {}, false, false), [])
  assert.deepEqual(missingAgentCardFields(blocks, {}, {}, false, true), [])
  assert.deepEqual(missingAgentCardFields(blocks, {}, {}, true, true), ['hotel', 'loads', 'pickup'])
})

test('structured server invalid-value refusals identify only editable fields of this card', () => {
  const error = new ApiClientError('Invalid values', 'CARD_INVALID_VALUES', 422, { fieldKeys: ['hotel', 'token', 'other', 1] })
  assert.deepEqual(refusedAgentCardFields(error, blocks), ['hotel', 'token'])
  assert.deepEqual(refusedAgentCardFields(new Error('hotel'), blocks), [])
  assert.deepEqual(refusedAgentCardFields(new ApiClientError('Denied', 'FORBIDDEN', 403), blocks), [])
})
