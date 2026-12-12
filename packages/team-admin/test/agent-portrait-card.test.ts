import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentCardSpecSchema, CardPostToolInputSchema } from '@nessie/schemas'

import { avatarPromptMessages } from '../src/agent-avatar-prompt.js'
import { validateAgentCardSubmission } from '../src/agent-card-values.js'
import { offeredPortraitStyles, portraitCardDrawing } from '../src/agent-portrait-card-target.js'

const spec = AgentCardSpecSchema.parse({
  schemaVersion: 1,
  title: 'What would you like me to look like?',
  blocks: [{ type: 'portrait', locked: false, styles: offeredPortraitStyles() }],
  actions: [
    { key: 'generate', label: 'Generate avatar', style: 'primary', submits: true },
    { key: 'default', label: 'Use default', style: 'secondary', submits: false },
  ],
})

const submit = (values: Record<string, unknown>, actionKey = 'generate') =>
  validateAgentCardSubmission({ spec, values, actionKey, secrets: {} })

test('only the server-authored tool can add a portrait form', () => {
  assert.equal(CardPostToolInputSchema.safeParse({ card: spec }).success, false)
})

test('each style accepts only its own fields and Use default ignores a draft', () => {
  assert.deepEqual(offeredPortraitStyles(), ['photo', 'illustrated', 'character', 'abstract'])
  for (const portraitStyle of ['photo', 'illustrated']) {
    const values = { portraitStyle, gender: 'woman', hairColour: 'auburn', skinColour: 'deep', details: 'Green jumper' }
    assert.deepEqual(submit(values).values, values)
    assert.deepEqual(submit({ portraitStyle }).values, { portraitStyle })
  }
  assert.deepEqual(submit({ portraitStyle: 'character', character: 'Loch monster' }).values,
    { portraitStyle: 'character', character: 'Loch monster' })
  assert.deepEqual(submit({ portraitStyle: 'abstract' }).values, { portraitStyle: 'abstract' })
  assert.throws(() => submit({ portraitStyle: 'abstract', gender: 'woman' }))
  assert.throws(() => submit({ portraitStyle: 'photo', targetAgentId: 'forged' }))
  assert.throws(() => submit({ portraitStyle: 'illustrated', hairColour: 'not offered' }))
  assert.deepEqual(submit({ portraitStyle: 'photo', hairColour: 'white' }, 'default').values, {})
})

test('the locked style narrows both the offer and its submission', () => {
  const lock = { preset: 'photo-professionals' } as const
  const locked = { ...spec, blocks: [{ type: 'portrait' as const, locked: true, styles: offeredPortraitStyles(lock) }] }
  assert.deepEqual(locked.blocks[0].styles, ['photo'])
  assert.throws(() => validateAgentCardSubmission({
    spec: locked, actionKey: 'generate', values: { portraitStyle: 'illustrated' }, secrets: {},
  }))
  assert.deepEqual(portraitCardDrawing({ portraitStyle: 'photo' }, lock).style, lock)
})

test('explicit human choices override random appearance in either human style', () => {
  for (const portraitStyle of ['photo', 'illustrated'] as const) {
    const context = portraitCardDrawing({
      portraitStyle, gender: 'woman', hairColour: 'noHair', skinColour: 'deep', details: 'Round glasses',
    })
    const messages = avatarPromptMessages({
      ...context, backgroundColor: '#ffffff', agent: { name: 'Assistant', role: 'assistant' },
      pick: (values) => values[0]!,
    })
    const { humanAppearance, agentPurpose } = JSON.parse(String(messages[1]?.content))
    assert.equal(humanAppearance.gender, 'woman')
    assert.equal(humanAppearance.hairColour, 'none')
    assert.equal(humanAppearance.hairstyle, 'a bald head')
    assert.equal(humanAppearance.skinTone, 'deep brown')
    assert.match(agentPurpose, /Round glasses/)
    assert.doesNotMatch(String(messages[0]?.content), /predominantly male audience/)
  }
})
