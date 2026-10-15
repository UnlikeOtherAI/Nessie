import assert from 'node:assert/strict'
import test from 'node:test'
import { CrmFieldDefinitionSchema } from '../comms-crm-records.js'
import { ClientProfileMappingSchema } from '../clients-profile-model.js'
import { CommsLifecycleStageSchema } from '../customer-comms.js'

test('lifecycle presentation admits only supported icons and hex colours', () => {
  assert.equal(CommsLifecycleStageSchema.parse({ key: 'trial', label: 'Trial', icon: 'star', color: '#AABBCC' }).color, '#aabbcc')
  for (const style of [{ icon: '<svg>' }, { color: 'url(https://example.com)' }, { color: '#abcd' }]) {
    assert.equal(CommsLifecycleStageSchema.safeParse({ key: 'trial', label: 'Trial', ...style }).success, false)
  }
  const field = CrmFieldDefinitionSchema.parse({ key: 'lifecycle_stage', label: 'Lifecycle stage', type: 'select',
    options: [{ value: 'trial', label: 'Trial', icon: 'signpost', color: '#abcdef' }] })
  assert.equal(field.options[0]?.icon, 'signpost')
  assert(ClientProfileMappingSchema.safeParse({ version: 1, objects: {}, relations: {}, presentations: [],
    optionStyles: [{ objectId: 'person-id', objectType: 'person', fieldKey: 'lifecycle_stage', optionKey: 'trial',
      icon: 'star', color: '#abcdef' }] }).success)
})
