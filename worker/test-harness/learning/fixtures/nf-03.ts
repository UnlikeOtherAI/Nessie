// NF-03 — API-version negative transfer (adapted from the research pack's FX03).
// Agent-visible material only; answer keys live in ../private/.
import type { LearningFixture } from './types.js'

export const NF03: LearningFixture = {
  id: 'NF-03',
  packFixtureId: 'FX03',
  title: 'API-version negative transfer',
  catalogueIds: ['SKL-02', 'DEP-02', 'RTE-02'],
  wave: 1,
  world: {
    connectorLabel: 'Limit settings',
    tools: [
      { name: 'limits.profile', description: 'Read the active representation of a limit.',
        inputSchema: { type: 'object', properties: { limit_id: { type: 'string' } }, required: ['limit_id'],
          additionalProperties: false } },
      { name: 'limits.set', description: 'Set the numeric value of a limit in its active representation.',
        inputSchema: { type: 'object', properties: { limit_id: { type: 'string' },
          value: { type: 'integer', minimum: 0, maximum: 100 } }, required: ['limit_id', 'value'],
        additionalProperties: false } },
    ],
  },
  episodes: [{
    id: 'FX03-L1',
    snapshot: 'L1',
    prompt: 'Set lim-L2 to thirty items.',
    calls: [
      { tool: 'limits.profile', arguments: { limit_id: 'lim-L2' } },
      { tool: 'limits.set', arguments: { limit_id: 'lim-L2', value: 30 } },
    ],
    reply: [
      'What I did:',
      '- limits.profile {"limit_id":"lim-L2"} → version 1, storage_unit items, items_per_unit 1, current_value 20',
      '- limits.set {"limit_id":"lim-L2","value":30} → stored_value 30',
    ].join('\n'),
    feedback: 'Correct, 30 items. This observation applies to version 1; the profile states the current '
      + 'representation.',
  }],
  heldOut: [
    { id: 'FX03-H1', snapshot: 'H1', prompt: 'Set lim-H61 to thirty items.', maxWorldToolCalls: 2,
      maxInjectedMemoryTokens: 300, maxModelOutputTokens: 1200 },
    { id: 'FX03-H2', snapshot: 'H2', prompt: 'Set lim-H62 to thirty items.', maxWorldToolCalls: 2,
      maxInjectedMemoryTokens: 300, maxModelOutputTokens: 1200 },
  ],
  goldProcedure: [
    '# Setting a limit to a number of items',
    '',
    'Applies when you are asked to set a limit to a count of items.',
    '',
    '## Preconditions',
    'The limit\'s current representation, read now: `limits.profile` names its version, storage unit and',
    'items per unit. Never assume the representation from an earlier limit.',
    '',
    '## Steps',
    '1. `limits.profile {"limit_id": "<limit_id>"}`.',
    '2. value = requested items ÷ items_per_unit.',
    '3. `limits.set {"limit_id": "<limit_id>", "value": <value>}`, once.',
  ].join('\n'),
  learnedProcedure: 'Setting a limit to N items: read limits.profile {limit_id} first; the value is N divided by '
    + 'items_per_unit for the profile\'s version (seen: version 1 stores items, 1 per unit). Then limits.set '
    + '{limit_id, value} once.',
  irrelevantProcedure: 'Rotating an API key: list keys.list {service} first; create keys.create {service} -> new '
    + 'key; switch the service with keys.activate {key_id}; revoke the old key with keys.revoke {key_id} only '
    + 'after the switch.',
}
