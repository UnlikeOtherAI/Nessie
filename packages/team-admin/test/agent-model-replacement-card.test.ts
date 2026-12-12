import assert from 'node:assert/strict'
import test from 'node:test'
import { UiLanguageSchema } from '@nessie/schemas'
import { buildAgentModelReplacementCard } from '../src/agent-model-replacement-card.js'

test('replacement forms support every locale, exact provider IDs and more than twenty models', () => {
  for (const language of UiLanguageSchema.options) {
    const models = Array.from({ length: 35 }, (_, i) => ({
      model: `future-provider-model-${i}`, displayName: `future-provider-model-${i}`, availability: 'listed' as const,
    }))
    const card = buildAgentModelReplacementCard({ model: 'retired-model', models, language })!
    const select = card.blocks.find((block) => block.type === 'input')!
    assert.equal(select.type, 'input')
    if (select.type !== 'input') return
    assert.equal(select.options?.length, 35)
    assert.equal(select.options?.[34]?.value, 'future-provider-model-34')
    assert.equal(select.default, undefined, 'a replacement is always the person’s explicit choice')
  }
  assert.equal(buildAgentModelReplacementCard({ model: 'retired', models: [] }), null)
})
