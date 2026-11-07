import assert from 'node:assert/strict'
import test from 'node:test'
import { UserPreferencesSchema, UpdatePreferencesSchema } from '../identity.js'
import { UpdateNavigationSectionsSchema } from '../navigation-preferences.js'

const teamId = '12345678-1234-4234-8234-123456789012'
test('navigation is a bounded per-team product preference with a separate write contract', () => {
  const navigationSections = { [teamId]: ['channels', `project:${teamId}`, 'finance'] }
  assert.deepEqual(UserPreferencesSchema.parse({ navigationSections }).navigationSections, navigationSections)
  assert.deepEqual(UpdatePreferencesSchema.parse({ navigationSections }), {})
  for (const order of [['channels', 'channels'], ['unknown'], ['project:../admin'], Array(81).fill('channels')]) {
    assert.equal(UpdateNavigationSectionsSchema.safeParse({ teamId, order }).success, false)
  }
  assert.equal(UpdateNavigationSectionsSchema.safeParse({ teamId, order: ['admin', 'channels'] }).success, true)
  assert.equal(UpdateNavigationSectionsSchema.safeParse({ teamId: 'other', order: [] }).success, false)
})
