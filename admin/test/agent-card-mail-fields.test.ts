import assert from 'node:assert/strict'
import test from 'node:test'
import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { visibleAgentCardMailFields } from '../src/components/features/channels/agent-card-mail-fields'

const blocks: PresentedAgentCardBlock[] = [
  { type: 'input', key: 'to', label: 'To', input: 'text', required: true },
  { type: 'input', key: 'cc', label: 'Cc', input: 'text' },
  { type: 'input', key: 'bcc', label: 'Bcc', input: 'text' },
]
test('mail hides missing, empty text and normalized empty recipient arrays', () => {
  const cases: Parameters<typeof visibleAgentCardMailFields>[2][] = [{}, { cc: '', bcc: ' ' }, { cc: [], bcc: [] }, { cc: [' '], bcc: [] }]
  for (const values of cases) {
    assert.deepEqual(visibleAgentCardMailFields(blocks, 'mail', values), [blocks[0]])
  }
})
test('mail retains populated recipients and generic cards retain their original fields', () => {
  for (const values of [{ cc: 'team@example.test', bcc: 'audit@example.test' },
    { cc: ['team@example.test'], bcc: ['audit@example.test'] }]) {
    assert.deepEqual(visibleAgentCardMailFields(blocks, 'mail', values), blocks)
  }
  assert.deepEqual(visibleAgentCardMailFields(blocks, 'other', { cc: [], bcc: [] }), blocks)
  assert.deepEqual(visibleAgentCardMailFields([{ ...blocks[1]!, required: true } as PresentedAgentCardBlock],
    'mail', {}), [{ ...blocks[1]!, required: true }])
})
