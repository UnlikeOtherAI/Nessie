import assert from 'node:assert/strict'
import test from 'node:test'
import { modelOptionLabel, modelOptionSearchText } from '../src/components/features/agents/designer/model-options'
import { pickerRowTitle, pickerValueLabel } from '../src/components/features/agents/designer/model-picker-rows'

const option = { provider: 'subscription/kimi', providerDisplayName: 'Kimi for Coding',
  model: 'kimi-for-coding', displayName: 'kimi-for-coding', source: 'subscription' as const,
  fundingTeamName: 'FullSend', fundingOwnerName: 'Connection Supplier' }

test('model rows and selected values attribute the supplier after the team name', () => {
  const expected = 'kimi-for-coding — FullSend (Connection Supplier)'
  assert.equal(modelOptionLabel(option), expected)
  assert.equal(pickerRowTitle({ option, tier: null }, (key) => key), expected)
  assert.equal(pickerValueLabel(option, null, (key) => key), expected)
  assert.match(modelOptionSearchText(option), /fullsend \(connection supplier\)/)
  assert.equal(modelOptionLabel({ ...option, fundingTeamName: undefined, fundingOwnerName: undefined }), 'kimi-for-coding')
})
