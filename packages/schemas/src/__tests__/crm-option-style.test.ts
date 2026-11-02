import assert from 'node:assert/strict'
import test from 'node:test'
import { CrmFieldDefinitionSchema } from '../comms-crm-records.js'
import { ClientProfileMappingSchema } from '../clients-profile-model.js'
import { CommsLifecycleStageSchema } from '../customer-comms.js'
import { CommsOverviewStagesSchema } from '../comms-overview.js'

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

test('stage metadata has an explicit count-free contract and unavailable state', () => {
  const ready = { state: 'ready', teamId: '00000000-0000-4000-8000-000000000001', provider: 'hubspot',
    stages: [{ key: 'lead', label: 'Lead', icon: 'star', color: '#123456' }] }
  assert.deepEqual(CommsOverviewStagesSchema.parse(ready), ready)
  assert.equal(CommsOverviewStagesSchema.safeParse({ ...ready, total: 0 }).success, false)
  assert.equal(CommsOverviewStagesSchema.safeParse({ ...ready, stages: [{ key: 'lead', label: 'Lead', count: 0 }] }).success, false)
  assert.deepEqual(CommsOverviewStagesSchema.parse({ state: 'unavailable', provider: 'deepcrm' }),
    { state: 'unavailable', provider: 'deepcrm' })
})
