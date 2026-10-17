import assert from 'node:assert/strict'
import test from 'node:test'

import { SmsDirectorySchema } from '../sms.js'

test('SMS directory keeps an authorized team when its current UOA label is unavailable', () => {
  const directory = SmsDirectorySchema.parse({ businesses: [], numbers: [], applications: [],
    teams: [{ id: 'team-1', name: null }] })
  assert.deepEqual(directory.teams, [{ id: 'team-1', name: null }])
})
