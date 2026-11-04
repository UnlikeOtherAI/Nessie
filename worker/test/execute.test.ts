import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMemoryContext,
  stripLeadingSectionTag,
} from '../src/run/execute.js'

test('buildMemoryContext formats retrieved memories for prompt injection', () => {
  const context = buildMemoryContext({ memories: [
    {
      content: 'Phone verification is required for KYC compliance in regulated markets.',
      id: 'thought-1',
      similarity: 0.8,
    },
    {
      content: 'The deploy pipeline uses GitHub Actions for production releases.',
      id: 'thought-2',
      similarity: 0.7,
    },
  ] })

  assert.equal(
    context.text,
    [
      'Relevant long-term memories:',
      '1. Phone verification is required for KYC compliance in regulated markets. [memory thought-1]',
      '2. The deploy pipeline uses GitHub Actions for production releases. [memory thought-2]',
    ].join('\n'),
  )
})

test('stripLeadingSectionTag removes bracketed section labels from the start of a reply', () => {
  assert.equal(
    stripLeadingSectionTag('[Scene] The tavern is dim and smoky.'),
    'The tavern is dim and smoky.',
  )
  assert.equal(stripLeadingSectionTag('  [Setting]\nA moonlit road.'), 'A moonlit road.')
  assert.equal(stripLeadingSectionTag('[OOC] quick check — is this right?'), 'quick check — is this right?')
  assert.equal(stripLeadingSectionTag('[Narrator] You wake up.'), 'You wake up.')
})

test('stripLeadingSectionTag leaves mid-prose brackets and non-label content alone', () => {
  assert.equal(
    stripLeadingSectionTag('The value is [ok] but needs review.'),
    'The value is [ok] but needs review.',
  )
  assert.equal(
    stripLeadingSectionTag('[Note: remember to verify] before sending.'),
    '[Note: remember to verify] before sending.',
  )
  assert.equal(stripLeadingSectionTag('No label here, just a direct answer.'), 'No label here, just a direct answer.')
})
