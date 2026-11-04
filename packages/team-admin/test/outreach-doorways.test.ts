import assert from 'node:assert/strict'
import test from 'node:test'

import { outreachBatchDoorwayWhere } from '../src/outreach/doorways.js'

const CONVERSATION = '9a000000-0000-4000-8000-000000000001'

test('a doorway narrows the batch list to one conversation or one CRM record, never wider', () => {
  assert.deepEqual(outreachBatchDoorwayWhere({ conversationId: CONVERSATION }),
    { recipients: { some: { conversationId: CONVERSATION } } })
  assert.deepEqual(outreachBatchDoorwayWhere({ recordId: 'hubspot-501' }),
    { recipients: { some: { providerRecordId: 'hubspot-501' } } })
  assert.deepEqual(outreachBatchDoorwayWhere({}), {}, 'the home asks for every batch of the team')
})
